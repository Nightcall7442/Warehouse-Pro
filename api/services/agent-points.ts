import { z } from "zod";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { agentLocations, users } from "@db/schema";
import { ONLINE_MINUTES } from "@contracts/online";
import { latitude, longitude } from "../lib/coords";
import { momentUtc } from "../lib/date-range";
import { dayPoints } from "./visit-geo";
import { cleanTrack } from "./visit-stay";

/* ═══════════════════════════════════════════════════════════════════════════
   Точки GPS: как их принимаем и как отдаём карте.

   Жило в agent-router и ошибалось в обе стороны: повтор после потерянного
   ответа ложился второй строкой, сбитые часы телефона делали агента «час
   назад» на весь день, а карта ставила метку по последней ЗАПИСАННОЙ точке —
   после дороги без связи это место, где человек был утром.
   ═══════════════════════════════════════════════════════════════════════════ */

type Db = ReturnType<typeof import("../queries/connection").getDb>;

/** Одна точка от телефона или браузера. */
export const pointInput = z.object({
  lat: latitude,
  lng: longitude,
  accuracy: z.string().optional(),
  batteryLevel: z.number().optional(),
  /** Когда точка снята устройством: точки копятся, пока нет связи. */
  recordedAt: z.string().datetime().optional(),
  /** Система телефона пометила координаты как подменённые (Android). */
  mocked: z.boolean().optional(),
});
export type PointInput = z.infer<typeof pointInput>;

/** Который час на телефоне в момент отправки — по нему видно, что часы сбиты. */
export const sentAtInput = z.string().datetime().optional();

/** Больше точек за раз не принимаем: телефон шлёт накопленное частями. */
export const MAX_POINTS = 200;

const MINUTE = 60_000;
/** Точка «из будущего» в этих пределах — расхождение часов, оно бывает у всех. */
const CLOCK_SLACK_MS = 5 * MINUTE;
/** Дольше буфер телефона точку не держит: такое время — сбитые часы. */
const MAX_BUFFER_AGE_MS = 7 * 24 * 60 * MINUTE;

/**
 * На сколько отстают часы телефона, мс.
 *
 * Меньше двух минут — дорога запроса и обычное расхождение, не трогаем.
 * Поправка целыми минутами: повтор той же точки едет до нас другое время, и
 * поправка до секунды сделала бы из неё новую.
 */
function clockLag(sentAt: string | undefined, now: number): number {
  const lag = sentAt ? now - Date.parse(sentAt) : 0;
  return Math.abs(lag) < 2 * MINUTE ? 0 : Math.round(lag / MINUTE) * MINUTE;
}

/**
 * Когда снята точка — или null, если времени верить нельзя.
 *
 * Время приходит от клиента, и проверить его нечем: часы на телефоне ставит
 * его владелец. Поэтому вопрос не «верить или нет», а «осмысленно ли это».
 * Негодное время НЕ отменяет точку: координата — факт, и created_at у неё
 * останется. Само created_at отсюда не ставится никогда — на нём стоит
 * проверка визита (services/anti-fraud), и задним числом «оказаться» у
 * магазина не должно выходить.
 *
 * Секунды отбрасываются до целых, как их и хранит колонка: иначе повтор той
 * же точки не нашёл бы свою запись.
 */
export function takenAt(value: string | undefined, now: number, lag = 0): Date | null {
  const at = value ? Date.parse(value) + lag : NaN;
  if (Number.isNaN(at) || at > now + CLOCK_SLACK_MS || at < now - MAX_BUFFER_AGE_MS) return null;
  return new Date(Math.floor(Math.min(at, now) / 1000) * 1000);
}

/** Записать точки. Повтор уже принятой и «нулевое» место пропускаются молча. */
export async function savePoints(db: Db, who: { tenantId: number; agentId: number }, points: readonly PointInput[], sentAt?: string): Promise<void> {
  const now = Date.now();
  const lag = clockLag(sentAt, now);
  const rows = points
    // 0,0 — не место, а незаполненное поле: так отвечает приёмник, который
    // себя ещё не нашёл. Отказать нельзя — телефон слал бы её вечно.
    .filter(p => Number(p.lat) !== 0 || Number(p.lng) !== 0)
    .map(p => ({
      ...who,
      lat: p.lat,
      lng: p.lng,
      accuracy: p.accuracy,
      batteryLevel: p.batteryLevel,
      recordedAt: takenAt(p.recordedAt, now, lag),
      mocked: p.mocked === true,
    }));

  /*
    Повтор — точка того же человека, снятая в ту же секунду. Ответ теряется в
    дороге часто: телефон шлёт её снова, и след рисовался дважды. Раньше
    съёмки точку не получить, поэтому хватает короткого отрезка индекса.
  */
  const stamps = rows.flatMap(r => (r.recordedAt ? [r.recordedAt] : []));
  const seen = new Set<number>();
  if (stamps.length > 0) {
    const oldest = Math.min(...stamps.map(d => d.getTime()));
    const known = await db.select({ at: agentLocations.recordedAt }).from(agentLocations).where(and(
      eq(agentLocations.tenantId, who.tenantId),
      eq(agentLocations.agentId, who.agentId),
      gte(agentLocations.createdAt, new Date(oldest - CLOCK_SLACK_MS)),
      inArray(agentLocations.recordedAt, stamps),
    ));
    for (const k of known) if (k.at) seen.add(k.at.getTime());
  }
  const fresh = rows.filter(r => {
    const at = r.recordedAt?.getTime();
    if (at === undefined) return true;
    if (seen.has(at)) return false;
    seen.add(at);
    return true;
  });
  if (fresh.length > 0) await db.insert(agentLocations).values(fresh);
}

const TAKEN = sql<Date>`COALESCE(${agentLocations.recordedAt}, ${agentLocations.createdAt})`;

/**
 * Кто на связи — тем же окном, что на карте (contracts/online), и по времени
 * съёмки: утренние точки, доехавшие только что, — не «на связи».
 *
 * Дашборд, отчёты и KPI считали это каждый по-своему — кто 10 минут, кто 15,
 * кто по времени получения.
 */
export async function onlineAgents(db: Db, tenantId: number, now = new Date()): Promise<Set<number>> {
  const since = new Date(now.getTime() - ONLINE_MINUTES * MINUTE);
  const rows = await db.select({ agentId: agentLocations.agentId }).from(agentLocations)
    .where(and(eq(agentLocations.tenantId, tenantId), gte(agentLocations.createdAt, since), sql`${TAKEN} >= ${momentUtc(since)}`))
    .groupBy(agentLocations.agentId);
  return new Set(rows.map(r => Number(r.agentId)));
}

/**
 * Последняя точка каждого сотрудника за сутки.
 *
 * Последняя — по времени съёмки. Брали max(id), то есть последнюю ЗАПИСАННУЮ:
 * после дороги без связи накопленное доезжает следом за живой точкой, и метка
 * прыгала туда, где человек был утром.
 *
 * Сутки, а не час: агент мог не выходить на связь с вечера, и вчерашняя точка
 * на карте «где все сейчас» ещё что-то значит. Старше — уже нет, зато условие
 * по created_at ложится на idx_locations_tenant_created: экран опрашивает эту
 * ручку раз в пятнадцать-тридцать секунд, и без него каждый опрос читал бы
 * след организации за всё время.
 */
export async function latestPoints(db: Db, tenantId: number) {
  const since = new Date(Date.now() - 24 * 60 * MINUTE);
  const ranked = db.select({
    id: agentLocations.id,
    rank: sql<number>`ROW_NUMBER() OVER (PARTITION BY ${agentLocations.agentId} ORDER BY ${TAKEN} DESC, ${agentLocations.id} DESC)`.as("rn"),
  })
    .from(agentLocations)
    .where(and(eq(agentLocations.tenantId, tenantId), gte(agentLocations.createdAt, since)))
    .as("ranked");

  return db.select({
    id: agentLocations.id, agentId: agentLocations.agentId,
    lat: agentLocations.lat, lng: agentLocations.lng,
    accuracy: agentLocations.accuracy, batteryLevel: agentLocations.batteryLevel,
    createdAt: agentLocations.createdAt,
    recordedAt: agentLocations.recordedAt,
    /*
      Когда агент был в точке, а не когда телефон дозвонился. mapWith — потому
      что выражение приходит из базы строкой без пояса: браузер читал её как
      своё местное время, и точка минутной давности была «5 ч назад» — на
      карте не было на связи никого и никогда.
    */
    at: TAKEN.mapWith(agentLocations.createdAt),
    // Без этого супервайзер видел «на связи» там, куда человека поставило
    // приложение-подделка.
    mocked: agentLocations.mocked,
    agentName: users.name,
  })
    .from(ranked)
    .innerJoin(agentLocations, eq(agentLocations.id, ranked.id))
    .leftJoin(users, and(eq(agentLocations.agentId, users.id), eq(users.tenantId, tenantId)))
    .where(eq(ranked.rank, 1))
    .orderBy(desc(TAKEN));
}

/**
 * Линия дня для карты — те же точки и та же очистка, что в «Как прошёл день».
 *
 * Карта рисовала след как есть: с точками в пару километров точности и
 * прыжками через город, — и километры на ней не сходились с разбором дня.
 */
export async function trailOf(db: Db, tenantId: number, agentId: number, day: string) {
  const rows = await dayPoints(db, tenantId, agentId, day);
  return cleanTrack(rows.map(row => ({
    row,
    lat: Number(row.lat),
    lng: Number(row.lng),
    at: row.recordedAt ?? row.createdAt,
    accuracy: row.accuracy == null ? null : Number(row.accuracy),
  }))).map(({ row, at }) => ({ ...row, at }));
}
