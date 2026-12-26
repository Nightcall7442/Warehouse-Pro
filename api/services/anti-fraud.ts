import { sql, eq, and, or, gte, lte, inArray } from "drizzle-orm";
import { agentLocations, dailyPlans, shops } from "@db/schema";
import { businessDayStart } from "@contracts/business-time";
import { haversineKm } from "@contracts/geo";
import { onDate } from "../lib/date-range";
import { dateColumnDay } from "../lib/period";
import { cleanTrack, isAccurate, silentAt, staysNear, visitStay } from "./visit-stay";

type DrizzleInstance = ReturnType<typeof import("../queries/connection").getDb>;

export interface FraudCheckResult {
  isSuspicious: boolean;
  fraudScore: number;
  reasons: string[];
  details: {
    gpsVerified: boolean;
    /**
     * Проверить нечем — это не подозрение: за день нет точек, все они
     * приблизительные или телефон молчал в час визита.
     */
    gpsMissing: boolean;
    /** Есть точки с подменёнными координатами (эмулятор GPS). */
    gpsMocked: boolean;
    distanceToShop: number;
    visitDuration: number;
    duplicateVisit: boolean;
    photoTimingValid: boolean; // NOTE: actually checks if photo EXISTS, not timing
  };
}

/*
  Что считается «рядом с магазином» и «слишком быстро».

  Экспортируются, потому что разбор дня (services/visit-geo.ts) отвечает на те
  же два вопроса — где был и сколько пробыл — и обязан отвечать теми же
  числами. Своя копия пятисот метров в соседнем файле означала бы, что визит,
  признанный подозрительным здесь, на экране «как прошёл день» выглядит
  безупречным.
*/
export const GEOFENCE_RADIUS = 500;
export const MIN_VISIT_DURATION = 5;
const MAX_SAME_SHOP_VISITS = 2;

interface GpsPing {
  lat: string;
  lng: string;
  /** Когда точку получил сервер: по нему решается, чей это день. */
  createdAt: Date;
  /** Когда её снял телефон. Только для длительности — см. verifyVisit. */
  recordedAt?: Date | null;
  accuracy?: string | null;
  mocked?: boolean;
}

/** Колонки точки, без которых проверка ошибается: собраны здесь, чтобы ни одна выборка не забыла. */
const PING = {
  lat: agentLocations.lat,
  lng: agentLocations.lng,
  createdAt: agentLocations.createdAt,
  recordedAt: agentLocations.recordedAt,
  accuracy: agentLocations.accuracy,
  mocked: agentLocations.mocked,
};

/** И колонки визита — по той же причине. */
const PLAN = {
  id: dailyPlans.id,
  shopId: dailyPlans.shopId,
  planDate: dailyPlans.planDate,
  agentId: dailyPlans.agentId,
  status: dailyPlans.status,
  photoUrl: dailyPlans.photoUrl,
  visitedAt: dailyPlans.visitedAt,
};

/** План визита в том виде, в каком его читает verifyVisit. */
export interface VisitPlanRow {
  id: number;
  shopId: number | null;
  planDate: Date;
  agentId: number | null;
  status: string;
  photoUrl: string | null;
  /** Когда отмечен. Нет — час визита неизвестен, смотрим весь день. */
  visitedAt?: Date | null;
}

/** Координаты магазина в том виде, в каком их читает verifyVisit. */
export interface VisitShopRow {
  gpsLat: string | null;
  gpsLng: string | null;
  name: string;
}

/**
 * Всё, что verifyVisit иначе прочитал бы из базы сам.
 *
 * Понадобилось для пакетного расчёта: calculateFraudMetrics и так держит в
 * памяти и планы, и магазины, и счётчики повторных визитов, а каждый вызов
 * verifyVisit всё равно ходил за ними заново — по три ДОПОЛНИТЕЛЬНЫХ
 * последовательных запроса на визит.
 */
export interface PrefetchedVisitContext {
  plan: VisitPlanRow;
  shop: VisitShopRow | undefined;
  /** Визиты агента в этот магазин за тот же день. */
  duplicateCount: number;
}

export async function verifyVisit(
  db: DrizzleInstance,
  planId: number,
  tenantId: number,
  gpsPings?: GpsPing[],
  providedPhotoUrl?: string,
  prefetched?: PrefetchedVisitContext,
): Promise<FraudCheckResult> {
  const reasons: string[] = [];
  let fraudScore = 0;

  // Одиночная проверка (агент отметился в приложении) читает всё сама — это
  // один визит и три запроса. Пакетный расчёт KPI передаёт уже прочитанное.
  const plan: VisitPlanRow | undefined = prefetched?.plan ?? (await db.select(PLAN).from(dailyPlans)
    .where(and(eq(dailyPlans.id, planId), eq(dailyPlans.tenantId, tenantId)))
    .limit(1))[0];

  if (!plan) {
    return { isSuspicious: false, fraudScore: 0, reasons: [], details: { gpsVerified: false, gpsMissing: true, gpsMocked: false, distanceToShop: 0, visitDuration: 0, duplicateVisit: false, photoTimingValid: false } };
  }

  const shop: VisitShopRow | undefined = prefetched
    ? prefetched.shop
    : (await db.select({
      gpsLat: shops.gpsLat,
      gpsLng: shops.gpsLng,
      name: shops.name,
    }).from(shops)
      // Фильтр по арендатору обязателен на КАЖДОМ чтении. Здесь его не было, и
      // запрос держался только на том, что shopId пришёл из плана своего
      // тенанта — то есть на честности вызывающего, а не на самом запросе.
      .where(and(eq(shops.id, plan.shopId!), eq(shops.tenantId, tenantId)))
      .limit(1))[0];

  if (!gpsPings) {
    // Точки GPS — отметки времени: сутки дня плана считаются по Ташкенту.
    const dayStart = businessDayStart(dateColumnDay(plan.planDate));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    gpsPings = await db.select(PING).from(agentLocations)
      .where(and(
        eq(agentLocations.tenantId, tenantId),
        eq(agentLocations.agentId, plan.agentId!),
        gte(agentLocations.createdAt, dayStart),
        lte(agentLocations.createdAt, dayEnd),
      ))
      .orderBy(agentLocations.createdAt);
  }

  let gpsVerified = false;
  let distanceToShop = 0;
  let visitDuration = 0;

  /*
    Нет GPS ≠ фрод. Пустой день (телефон без разрешения, разряженный, старая
    сборка) давал minDistance = Infinity → «агент был в Infinityм от
    магазина», +40 и подозрение, а из подозрения — вычет из зарплаты. Данных
    нет — проверить нечем; это отдельный признак, не обвинение.
    Подмена координат — наоборот, единственный признак, который не бывает
    случайным.

    Тем же «нечем» считаются ещё два случая, раньше бывшие обвинением: все
    точки дня приблизительные (Android 12+ сдвигает место до двух километров,
    если человек выбрал «Приблизительно») и телефон, молчавший в час визита
    (прошивка погасила слежение, магазин в подвале).
  */
  const gpsMocked = gpsPings.some(p => p.mocked === true);
  if (gpsMocked) {
    reasons.push("Подменённые GPS-координаты (эмулятор местоположения)");
    fraudScore += 50;
  }

  /*
    Расстояние — по точкам, ПОЛУЧЕННЫМ в день визита: времени телефона тут
    верить нельзя, задним числом «оказаться» у магазина не выйдет.

    Длительность — по времени съёмки. Точки, накопленные без связи, приезжают
    пачкой: час в магазине по времени получения был «2 мин», +30 и подозрение
    честному агенту. Соврать часами телефона здесь можно только в одну сторону
    — снять с себя «слишком быстро»; место этим не подделать.
  */
  const track = gpsPings.filter(p => isAccurate(p.accuracy))
    .map(p => ({ lat: Number(p.lat), lng: Number(p.lng), at: new Date(p.recordedAt ?? p.createdAt) }))
    .sort((x, y) => x.at.getTime() - y.at.getTime());
  let gpsMissing = track.length === 0;

  if (gpsPings.length === 0) {
    reasons.push("Нет GPS-данных за день — визит не проверен");
  } else if (gpsMissing) {
    reasons.push("Нет GPS точнее 200 м за день — визит не проверен");
  } else if (shop?.gpsLat && shop?.gpsLng) {
    const at = { lat: Number(shop.gpsLat), lng: Number(shop.gpsLng) };
    const minDistance = track.reduce((min, p) => Math.min(min, haversineKm(at.lat, at.lng, p.lat, p.lng) * 1000), Infinity);
    gpsVerified = minDistance <= GEOFENCE_RADIUS;

    if (gpsVerified) {
      distanceToShop = Math.round(minDistance);
      // Без скачков, как в разборе дня: точка за тридцать километров через две
      // минуты — не уход, и визит, чистый там, здесь обманом не выглядит.
      const stay = visitStay(staysNear(cleanTrack(track), at, GEOFENCE_RADIUS), plan.visitedAt);
      visitDuration = stay?.minutes ?? 0;
      // «Слишком быстро» — только если дольше пробыть не мог: см. visit-stay.
      if (stay?.atMost != null && stay.atMost < MIN_VISIT_DURATION) {
        reasons.push(`Визит длился не дольше ${stay.atMost} мин (мин. ${MIN_VISIT_DURATION} мин)`);
        fraudScore += 30;
      }
    } else if (silentAt(track, plan.visitedAt)) {
      gpsMissing = true;
      reasons.push("Нет GPS в час визита — визит не проверен");
    } else {
      distanceToShop = Math.round(minDistance);
      reasons.push(`Агент был в ${distanceToShop}м от магазина (макс. ${GEOFENCE_RADIUS}м)`);
      fraudScore += 40;
    }
  } else {
    // Координаты магазина заполняет офис — в вину агенту это не ставим.
    reasons.push("Нет GPS координат у магазина");
  }

  let duplicateVisit = false;
  const duplicates = prefetched
    ? prefetched.duplicateCount
    : Number((await db.select({
      count: sql<number>`count(*)`,
    }).from(dailyPlans)
      .where(and(
        eq(dailyPlans.tenantId, tenantId),
        eq(dailyPlans.agentId, plan.agentId!),
        eq(dailyPlans.shopId, plan.shopId!),
        eq(dailyPlans.status, "visited"),
        onDate(dailyPlans.planDate, dateColumnDay(plan.planDate)),
      )))[0]?.count ?? 0);

  if (duplicates > MAX_SAME_SHOP_VISITS) {
    duplicateVisit = true;
    reasons.push(`${duplicates} визитов в один магазин за день (макс. ${MAX_SAME_SHOP_VISITS})`);
    fraudScore += 25;
  }

  const photoTimingValid = providedPhotoUrl != null || plan.photoUrl != null;

  const isSuspicious = fraudScore >= 30;

  return {
    isSuspicious,
    fraudScore: Math.min(100, fraudScore),
    reasons,
    details: {
      gpsVerified,
      gpsMissing,
      gpsMocked,
      distanceToShop,
      visitDuration,
      duplicateVisit,
      photoTimingValid,
    },
  };
}

/** Итог проверки визитов агента за период — то, что видят KPI и зарплата. */
export interface FraudMetrics {
  totalVisits: number;
  suspiciousVisits: number;
  fraudRate: number;
  avgVisitDuration: number;
  avgDistanceToShop: number;
}

const NO_VISITS: FraudMetrics = { totalVisits: 0, suspiciousVisits: 0, fraudRate: 0, avgVisitDuration: 0, avgDistanceToShop: 0 };
const DAY_MS = 24 * 60 * 60 * 1000;

/** Один агент — частный случай пакетного расчёта ниже, с теми же числами. */
export async function calculateFraudMetrics(
  db: DrizzleInstance,
  agentId: number,
  tenantId: number,
  periodStart: Date,
  periodEnd: Date,
): Promise<FraudMetrics> {
  const byAgent = await calculateFraudMetricsForAgents(db, [agentId], tenantId, periodStart, periodEnd);
  return byAgent.get(agentId) ?? { ...NO_VISITS };
}

/**
 * Проверка визитов за период — сразу по всем агентам, одним набором запросов.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Точки GPS читались отдельным запросом на КАЖДЫЙ день с визитами КАЖДОГО
 * агента, а ведомость зарплаты и «KPI агентов» звали расчёт на всех агентов
 * разом (Promise.all). 30 агентов за месяц — около 660 запросов к
 * agent_locations одновременно: пул соединений занят целиком, и любой другой
 * экран организации в это время ждёт в очереди.
 *
 * ── Что теперь ──────────────────────────────────────────────────────────────
 *
 * Три запроса на весь период при любом числе агентов и дней: визиты, точки
 * GPS, магазины. Точки берутся ровно по тем окнам,
 * что и раньше (сутки дня визита, границы включительно), только одним
 * запросом: окна соседних дней одного агента склеиваются в один отрезок, и в
 * запрос уходит OR отрезков по индексу (tenant, agent, created_at). Дни без
 * визитов, как и раньше, не читаются. Раскладка по дням — в памяти.
 *
 * Числа обязаны совпадать со старым расчётом до визита: по ним уже разбирали
 * агентов и удерживали из зарплаты. Это сверяет на настоящей базе
 * api/__tests__/real-db/fraud-metrics-one-query.test.ts — старый расчёт
 * перенесён туда дословно.
 */
export async function calculateFraudMetricsForAgents(
  db: DrizzleInstance,
  agentIds: readonly number[],
  tenantId: number,
  periodStart: Date,
  periodEnd: Date,
): Promise<Map<number, FraudMetrics>> {
  const ids = [...new Set(agentIds)];
  const result = new Map<number, FraudMetrics>(ids.map(id => [id, { ...NO_VISITS }]));
  if (ids.length === 0) return result;

  const plans = await db.select(PLAN).from(dailyPlans)
    .where(and(
      eq(dailyPlans.tenantId, tenantId),
      inArray(dailyPlans.agentId, ids),
      eq(dailyPlans.status, "visited"),
      gte(dailyPlans.planDate, periodStart),
      lte(dailyPlans.planDate, periodEnd),
    ));
  if (plans.length === 0) return result;

  /*
    День визита — дата плана (колонка DATE), окно — сутки этого дня по
    Ташкенту: от ташкентской полуночи плюс сутки. По часам сервера (UTC) окно
    начиналось в 05:00, и утренние точки агента уходили в чужой день — так же
    считает и проверка визита в agent-router.
  */
  const visitDayOf = (planDate: Date) => dateColumnDay(planDate);
  const plansByAgent = new Map<number, typeof plans>();
  for (const plan of plans) {
    const list = plansByAgent.get(plan.agentId!) ?? [];
    list.push(plan);
    plansByAgent.set(plan.agentId!, list);
  }

  // Окна суток по агентам; соседние склеиваются, чтобы запрос был коротким.
  const ranges: Array<{ agentId: number; start: Date; end: Date }> = [];
  for (const [agentId, list] of plansByAgent) {
    const days = [...new Set(list.map(p => visitDayOf(p.planDate)))].sort();
    let cur: { agentId: number; start: Date; end: Date } | null = null;
    for (const day of days) {
      const start = businessDayStart(day);
      const end = new Date(start.getTime() + DAY_MS);
      if (cur && start.getTime() <= cur.end.getTime()) {
        if (end.getTime() > cur.end.getTime()) cur.end = end;
      } else {
        cur = { agentId, start, end };
        ranges.push(cur);
      }
    }
  }

  const shopIds = [...new Set(plans.map(p => p.shopId).filter((id): id is number => id != null))];

  const [pingRows, shopRows] = await Promise.all([
    db.select({ agentId: agentLocations.agentId, ...PING }).from(agentLocations)
      .where(and(
        eq(agentLocations.tenantId, tenantId),
        or(...ranges.map(r => and(
          eq(agentLocations.agentId, r.agentId),
          gte(agentLocations.createdAt, r.start),
          lte(agentLocations.createdAt, r.end),
        ))),
      ))
      .orderBy(agentLocations.agentId, agentLocations.createdAt),

    // Магазины — одним запросом на всех, как и было на одного.
    shopIds.length > 0
      ? db.select({
        id: shops.id,
        gpsLat: shops.gpsLat,
        gpsLng: shops.gpsLng,
        name: shops.name,
      }).from(shops)
        .where(and(eq(shops.tenantId, tenantId), inArray(shops.id, shopIds)))
      : Promise.resolve([] as Array<{ id: number } & VisitShopRow>),
  ]);

  const pingsByAgent = new Map<number, Array<GpsPing & { t: number }>>();
  for (const row of pingRows) {
    const list = pingsByAgent.get(row.agentId) ?? [];
    list.push({ ...row, t: new Date(row.createdAt).getTime() });
    pingsByAgent.set(row.agentId, list);
  }

  const shopById = new Map<number, VisitShopRow>();
  for (const row of shopRows) shopById.set(row.id, { gpsLat: row.gpsLat, gpsLng: row.gpsLng, name: row.name });

  // Повторы — по самим визитам: период режется целыми днями, и все визиты дня
  // уже здесь. Раньше считали отдельным запросом и вместе с ЗАВТРАШНИМ днём:
  // два раза сегодня и раз завтра давали «3 визита за день».
  const visitsByShopDay = new Map<string, number>();
  const shopDay = (p: { agentId: number | null; shopId: number | null; planDate: Date }) => `${p.agentId}:${p.shopId}:${visitDayOf(p.planDate)}`;
  for (const plan of plans) visitsByShopDay.set(shopDay(plan), (visitsByShopDay.get(shopDay(plan)) ?? 0) + 1);

  for (const [agentId, agentPlans] of plansByAgent) {
    // Точки дня — из общей выборки агента по тем же границам, что стояли в
    // запросе на день: created_at от полуночи до полуночи, обе включительно.
    const all = pingsByAgent.get(agentId) ?? [];
    const pingsOfDay = new Map<string, GpsPing[]>();
    const dayPings = (day: string): GpsPing[] => {
      const known = pingsOfDay.get(day);
      if (known) return known;
      const from = businessDayStart(day).getTime();
      const to = from + DAY_MS;
      const picked = all.filter(p => p.t >= from && p.t <= to);
      pingsOfDay.set(day, picked);
      return picked;
    };

    let suspiciousVisits = 0;
    let totalDuration = 0;
    let totalDistance = 0;
    let validChecks = 0;

    for (const plan of agentPlans) {
      const check = await verifyVisit(db, plan.id, tenantId, dayPings(visitDayOf(plan.planDate)), undefined, {
        plan,
        shop: plan.shopId != null ? shopById.get(plan.shopId) : undefined,
        duplicateCount: visitsByShopDay.get(shopDay(plan)) ?? 0,
      });
      if (check.isSuspicious) suspiciousVisits++;
      if (check.details.visitDuration > 0) {
        totalDuration += check.details.visitDuration;
        validChecks++;
      }
      if (check.details.distanceToShop > 0) {
        totalDistance += check.details.distanceToShop;
      }
    }

    const totalVisits = agentPlans.length;
    result.set(agentId, {
      totalVisits,
      suspiciousVisits,
      fraudRate: totalVisits > 0 ? Math.round((suspiciousVisits / totalVisits) * 100) : 0,
      avgVisitDuration: validChecks > 0 ? Math.round(totalDuration / validChecks) : 0,
      avgDistanceToShop: validChecks > 0 ? Math.round(totalDistance / validChecks) : 0,
    });
  }

  return result;
}
