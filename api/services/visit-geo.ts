import { and, eq, gte, lte, sql } from "drizzle-orm";
import { agentLocations, dailyPlans, shops, users, visitReports } from "@db/schema";
import { haversineKm, pathLengthKm } from "@contracts/geo";
import { GEOFENCE_RADIUS, MIN_VISIT_DURATION } from "./anti-fraud";
import { isAccurate, minutesBetween, minutesTogether, silentAt, staysNear, visitStay, type Stay, type TimedPoint } from "./visit-stay";
import { dayEndUtc, dayStartUtc, onDate } from "../lib/date-range";
import { businessDayEnd, businessDayStart } from "@contracts/business-time";

type Db = ReturnType<typeof import("../queries/connection").getDb>;

/* ═══════════════════════════════════════════════════════════════════════════
   Как прошёл день: шаги визита и геоаналитика.

   ── Что было ────────────────────────────────────────────────────────────────

   Координаты агента пишутся в agent_locations с самого начала — точка раз в
   пару минут, за год у клиента с тридцатью агентами это миллионы строк. И
   читались они РОВНО в одном месте: «где все сейчас» на карте слежения, по
   последней точке на человека. Весь остальной день — где ездил, сколько
   простоял в каждой точке, сколько намотал — лежал в базе и не отвечал ни на
   один вопрос.

   Визит при этом остаётся одной кнопкой: status = visited, visitedAt = сейчас.
   Ни времени прихода, ни времени ухода, ни координат в момент отметки.

   ── Почему шаги ВОССТАНАВЛИВАЮТСЯ, а не записываются ────────────────────────

   Честный check-in/check-out — это кнопки в мобильном приложении, а оно живёт
   в другом репозитории и выкладывается отдельно. Заведи мы сейчас ручку
   «отметить приход», её бы никто не вызвал: в этом продукте уже полдюжины
   таких ручек, написанных и мёртвых, и заводить седьмую — значит сделать вид,
   что работа сделана.

   Поэтому шаги собираются из того, что УЖЕ пишется:

       приехал   — первый пинг ближе GEOFENCE_RADIUS к магазину
       отметил   — daily_plans.visited_at
       сдал отчёт — visit_reports.created_at
       уехал     — последний пинг в той же зоне

   Это не хуже записанных кнопок, а по одному признаку лучше: агент не может
   нажать «пришёл», сидя дома. Пинги врут труднее.
   ═══════════════════════════════════════════════════════════════════════════ */

/**
 * Быстрее этого между двумя точками человек не ездит.
 *
 * Одиночный выброс GPS уводит точку на десятки километров и возвращает
 * обратно. В пробеге это даёт лишние полсотни километров на ровном месте, и
 * именно так дневной пробег превращается в число, которому никто не верит.
 * 150 км/ч — с запасом на трассу; всё, что выше, — прыжок приёмника.
 */
const MAX_SPEED_KMH = 150;

/** Сколько следующих точек решают, кто соврал: прежняя точка или новая. */
const WITNESSES = 10;

/**
 * Больше точек за день не читаем. iPhone пишет точку каждые полсотни метров —
 * за день езды их больше двух тысяч, и прежний предел в две тысячи срезал
 * вечер: «закончил в 17:10», хотя человек ехал до семи.
 */
const DAY_POINTS = 20_000;

export type GeoPing = TimedPoint;

export interface VisitStep {
  planId: number;
  shopId: number;
  shopName: string;
  status: string;
  /** Приехал — первый пинг захода в зону магазина. */
  arrivedAt: string | null;
  /** Уехал — последний пинг того же захода. */
  leftAt: string | null;
  /**
   * Сколько пробыл, минуты: не меньше этого. null — не измерить: в зоне одна
   * точка, а стоящий телефон новых не шлёт. Это не «ноль минут».
   */
  minutes: number | null;
  /** Когда отметил визит в приложении. */
  visitedAt: string | null;
  /** Когда сдал отчёт мерчандайзера. */
  reportedAt: string | null;
  hasPhoto: boolean;
  /** Метры до магазина в ближайшей точке дня. null — координат магазина нет. */
  closestM: number | null;
  /** Чем день не сходится. Пусто — всё в порядке. */
  flags: string[];
  /** То же по-узбекски, в том же порядке. */
  flagsUz: string[];
}

export interface GeoDay {
  agentId: number;
  agentName: string;
  day: string;
  /** Первый и последний пинг — когда вышел на маршрут и когда закончил. */
  firstPingAt: string | null;
  lastPingAt: string | null;
  pings: number;
  /** Пробег по очищенным точкам. null — точек меньше двух, и это не ноль. */
  distanceKm: number | null;
  minutesInShops: number;
  minutesOnRoad: number | null;
  steps: VisitStep[];
  /** Сколько точек за день телефон пометил как подменённые. */
  mockedPings: number;
  /** Сколько визитов с замечаниями. */
  problems: number;
}

/**
 * Очистка следа.
 *
 * Два шага и оба нужны: сначала выбрасываем заведомо неточные точки, потом —
 * прыжки, до которых доехать было невозможно. Порядок важен: неточная точка
 * часто и есть прыжок, и убрав её первой, мы не оборвём нормальный след.
 */
export function cleanTrack<T extends GeoPing & { accuracy?: number | null }>(raw: readonly T[]): T[] {
  const byTime = [...raw].sort((a, b) => a.at.getTime() - b.at.getTime());
  const accurate = byTime.filter(p => isAccurate(p.accuracy));

  const out: T[] = [];
  for (let i = 0; i < accurate.length; i++) {
    const p = accurate[i];
    const prev = out[out.length - 1];
    if (!prev || reachable(prev, p)) { out.push(p); continue; }
    /*
      Прыжок. Раньше виноватой всегда считалась новая точка — и если кривой
      была ПЕРВАЯ (телефон проснулся с последним местом из другого города), за
      ней выбрасывался весь день: одна точка из сотни. Кто соврал, говорят
      следующие точки: с кем из двух они сходятся.
    */
    const next = accurate.slice(i + 1, i + 1 + WITNESSES);
    if (next.filter(q => reachable(p, q)).length <= next.filter(q => reachable(prev, q)).length) continue;
    // Прежних — одна-две, и дальше след идёт не от них: это они кривые. Больше
    // — дорога (поезд быстрее 150 км/ч), её начало остаётся.
    if (out.length <= 2) out.length = 0;
    out.push(p);
  }
  return out;
}

/** Мог ли человек доехать от одной точки до другой. Две точки одной секундой — частая запись, а не прыжок. */
function reachable(a: GeoPing, b: GeoPing): boolean {
  const hours = (b.at.getTime() - a.at.getTime()) / 3_600_000;
  return hours <= 0 || haversineKm(a.lat, a.lng, b.lat, b.lng) / hours <= MAX_SPEED_KMH;
}

/**
 * Точки дня — по времени съёмки, как есть.
 *
 * Отбирали по времени получения: вчерашний вечер без связи, доехавший утром,
 * попадал в сегодняшний день, а сегодняшний — в завтрашний. Первые два условия
 * — для индекса: раньше съёмки точку не получить, позже недели — тоже.
 */
export async function dayPoints(db: Db, tenantId: number, agentId: number, day: string) {
  const taken = sql`COALESCE(${agentLocations.recordedAt}, ${agentLocations.createdAt})`;
  return db.select({
    id: agentLocations.id,
    lat: agentLocations.lat,
    lng: agentLocations.lng,
    accuracy: agentLocations.accuracy,
    mocked: agentLocations.mocked,
    createdAt: agentLocations.createdAt,
    recordedAt: agentLocations.recordedAt,
  }).from(agentLocations)
    .where(and(
      eq(agentLocations.tenantId, tenantId),
      eq(agentLocations.agentId, agentId),
      sql`${agentLocations.createdAt} >= DATE_SUB(${dayStartUtc(day)}, INTERVAL 5 MINUTE)`,
      sql`${agentLocations.createdAt} <= DATE_ADD(${dayEndUtc(day)}, INTERVAL 7 DAY)`,
      sql`${taken} >= ${dayStartUtc(day)}`,
      sql`${taken} < ${dayEndUtc(day)}`,
    ))
    .orderBy(taken)
    .limit(DAY_POINTS);
}

/**
 * Собрать день агента.
 *
 * Один запрос за пингами, один за планами, один за отчётами — независимо от
 * числа точек: на дне у активного агента их до пятисот, и ходить за каждой
 * отдельно значит не отдать экран вовсе.
 */
export async function buildGeoDay(
  db: Db,
  tenantId: number,
  agentId: number,
  day: string,
): Promise<GeoDay> {
  // Сутки агента — ташкентские, на любом поясе сервера.
  const from = businessDayStart(day);
  const to = businessDayEnd(day);

  const [agent] = await db.select({ name: users.name }).from(users)
    .where(and(eq(users.id, agentId), eq(users.tenantId, tenantId))).limit(1);

  const [rawPings, plans, reports] = await Promise.all([
    dayPoints(db, tenantId, agentId, day),

    db.select({
      id: dailyPlans.id,
      shopId: dailyPlans.shopId,
      status: dailyPlans.status,
      visitedAt: dailyPlans.visitedAt,
      hasPhoto: dailyPlans.photoUrl,
      shopName: shops.name,
      gpsLat: shops.gpsLat,
      gpsLng: shops.gpsLng,
    }).from(dailyPlans)
      .leftJoin(shops, and(eq(dailyPlans.shopId, shops.id), eq(shops.tenantId, tenantId)))
      .where(and(
        eq(dailyPlans.tenantId, tenantId),
        eq(dailyPlans.agentId, agentId),
        // plan_date — сам день, а не момент. Сравнивали с ташкентской полуночью
        // (19:00 накануне по UTC): не совпадало никогда, и экран всем писал
        // «на этот день планов визитов не было».
        onDate(dailyPlans.planDate, day),
      )),

    db.select({ planId: visitReports.planId, createdAt: visitReports.createdAt })
      .from(visitReports)
      .where(and(
        eq(visitReports.tenantId, tenantId),
        eq(visitReports.userId, agentId),
        gte(visitReports.createdAt, from),
        lte(visitReports.createdAt, to),
      )),
  ]);

  /*
    Время точки — когда её сняло УСТРОЙСТВО, если оно это сказало.

    Точки, пролежавшие в буфере без связи, приезжают пачкой и с одним и тем же
    created_at. Считай мы по нему, весь бессвязный участок маршрута схлопнулся
    бы в одну минуту, а пробег за него — в мгновенный прыжок через полгорода.
  */
  const track = cleanTrack(rawPings.map(p => ({
    lat: Number(p.lat),
    lng: Number(p.lng),
    accuracy: p.accuracy == null ? null : Number(p.accuracy),
    at: p.recordedAt ?? p.createdAt,
  })));

  const reportByPlan = new Map(reports.map(r => [r.planId, r.createdAt]));
  // Хоть одна подменённая точка за день — след не доказательство, а
  // подделка; чистить его по точности и скорости бессмысленно.
  const mockedPings = rawPings.filter(p => p.mocked).length;

  const steps: VisitStep[] = [];
  const allStays: Stay[] = [];

  for (const plan of plans) {
    const flags: VisitFlag[] = [];
    const lat = plan.gpsLat == null ? null : Number(plan.gpsLat);
    const lng = plan.gpsLng == null ? null : Number(plan.gpsLng);

    let stay: Stay | null = null;
    let closestM: number | null = null;

    if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
      const closestKm = track.reduce((min, p) => Math.min(min, haversineKm(lat, lng, p.lat, p.lng)), Infinity);
      closestM = closestKm === Infinity ? null : Math.round(closestKm * 1000);
      const stays = staysNear(track, { lat, lng }, GEOFENCE_RADIUS);
      allStays.push(...stays);
      stay = visitStay(stays, plan.visitedAt);
    } else {
      // Без координат магазина проверить нечего, и молчать об этом нельзя:
      // «замечаний нет» тогда означало бы «мы не смотрели».
      flags.push({
        ru: "У магазина не заполнены координаты — визит проверить нечем",
        uz: "Do'kon koordinatalari kiritilmagan — tashrifni tekshirib bo'lmaydi",
      });
    }

    flags.push(...visitFlags({
      visited: plan.status === "visited",
      closestM, arrived: stay != null, atMost: stay?.atMost ?? null,
      silent: silentAt(track, plan.visitedAt),
      trackLength: track.length, mockedPings,
    }));

    steps.push({
      planId: plan.id,
      shopId: plan.shopId,
      shopName: plan.shopName ?? "—",
      status: plan.status,
      arrivedAt: stay?.from.toISOString() ?? null,
      leftAt: stay?.to.toISOString() ?? null,
      minutes: stay && stay.to > stay.from ? stay.minutes : null,
      visitedAt: plan.visitedAt?.toISOString() ?? null,
      reportedAt: reportByPlan.get(plan.id)?.toISOString() ?? null,
      hasPhoto: !!plan.hasPhoto,
      closestM,
      flags: flags.map(f => f.ru),
      flagsUz: flags.map(f => f.uz),
    });
  }
  // Два магазина через дорогу — одно и то же время, считается один раз.
  const minutesInShops = minutesTogether(allStays);

  // Порядок — как ехал: сначала те, где был, по времени приезда; следом те,
  // куда не доехал. Список по id не сказал бы ничего о дне.
  steps.sort((a, b) => {
    if (a.arrivedAt && b.arrivedAt) return a.arrivedAt.localeCompare(b.arrivedAt);
    if (a.arrivedAt) return -1;
    if (b.arrivedAt) return 1;
    return a.shopName.localeCompare(b.shopName);
  });

  const first = track[0]?.at ?? null;
  const last = track[track.length - 1]?.at ?? null;
  const onRoad = first && last ? Math.max(0, minutesBetween(first, last) - minutesInShops) : null;

  return {
    agentId,
    agentName: agent?.name ?? "—",
    day,
    firstPingAt: first?.toISOString() ?? null,
    lastPingAt: last?.toISOString() ?? null,
    pings: track.length,
    distanceKm: pathLengthKm(track.map(p => [p.lat, p.lng] as const)),
    minutesInShops,
    minutesOnRoad: onRoad,
    steps,
    mockedPings,
    problems: steps.filter(s => s.flags.length > 0).length,
  };
}

export interface VisitFlag { ru: string; uz: string }

/**
 * Чем визит не сходится. Вынесено из цикла, чтобы проверяться без базы.
 *
 * Те же вопросы и те же ответы, что у проверки визита (services/anti-fraud):
 * визит, чистый там, не должен выглядеть обманом здесь.
 */
export function visitFlags(v: {
  visited: boolean;
  closestM: number | null;
  arrived: boolean;
  /** Не дольше этого, минуты; null — верхней границы нет. */
  atMost: number | null;
  /** Телефон молчал в час визита. */
  silent: boolean;
  trackLength: number;
  mockedPings: number;
}): VisitFlag[] {
  const flags: VisitFlag[] = [];
  if (!v.visited) return flags;
  if (v.closestM != null && !v.arrived) {
    flags.push(v.silent ? {
      ru: "В час визита от телефона не пришло ни одной точки GPS — проверить нечем",
      uz: "Tashrif vaqtida telefondan bironta GPS nuqtasi kelmadi — tekshirib bo'lmaydi",
    } : {
      ru: `Отмечен как посещённый, но ближе ${GEOFENCE_RADIUS} м к магазину агент за день не подходил (минимум ${v.closestM} м)`,
      uz: `Tashrif belgilangan, lekin agent kun davomida do'konga ${GEOFENCE_RADIUS} m dan yaqin kelmagan (eng yaqini ${v.closestM} m)`,
    });
  }
  if (v.atMost != null && v.atMost < MIN_VISIT_DURATION) {
    flags.push({
      ru: `У магазина не дольше ${v.atMost} мин — меньше ${MIN_VISIT_DURATION}`,
      uz: `Do'kon yonida ko'pi bilan ${v.atMost} daqiqa — ${MIN_VISIT_DURATION} dan kam`,
    });
  }
  if (v.trackLength === 0) {
    flags.push({
      ru: "За день нет ни одной точки GPS — подтвердить визит нечем",
      uz: "Kun davomida bironta GPS nuqtasi yo'q — tashrifni tasdiqlab bo'lmaydi",
    });
  }
  // Подмена бьёт по всему дню: с фиктивной геолокацией «был в зоне» ничего
  // не доказывает, поэтому строка стоит у каждого отмеченного визита.
  if (v.mockedPings > 0) {
    flags.push({
      ru: "Координаты подменены — на телефоне включена фиктивная геолокация",
      uz: "Koordinatalar almashtirilgan — telefonda soxta joylashuv yoqilgan",
    });
  }
  return flags;
}
