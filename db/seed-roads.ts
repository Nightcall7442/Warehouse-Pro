/**
 * Дороги агентов: где они были сегодня и в прошлый рабочий день.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * «Нажали на агента: линия — его маршрут за день… выше — пробег и заряд», —
 * говорит справка, а у образцового агента на день приходилась одна точка: ни
 * линии, ни километров, ни заряда. Точка к тому же падала куда попало вокруг
 * центра города, и «Подозрительная активность» на снимке KPI появлялась как
 * повезёт (27.12.2026).
 *
 * ── Что здесь ───────────────────────────────────────────────────────────────
 *
 * Сегодня агент обходит магазины своего плана: точка — раз в две минуты, как
 * шлёт телефон, у магазина он стоит и отмечается, сейчас идёт к следующему.
 * В прошлый рабочий день первый агент отметил весь обход от одного магазина —
 * это и есть подозрительные визиты.
 */
import { and, asc, desc, eq, gte, isNotNull, lt } from "drizzle-orm";
import * as schema from "./schema";
import { onDate } from "../api/lib/date-range";
import { businessDayStart, businessToday } from "../contracts/business-time";
import type { SeedContext } from "./seed-today";

type Db = ReturnType<typeof import("../api/queries/connection").getDb>;

const MINUTE = 60_000;
const EVERY = 2 * MINUTE;
/** Обход начался три часа назад — но не вчера. */
const MORNING = 180 * MINUTE;
/** Доля отрезка на дорогу, дальше — у магазина. */
const WALK = 0.6;

export interface Place { lat: number; lng: number }

/** Метров десять в сторону: спутники не ставят человека дважды в одно место. */
const about = (p: Place): Place => ({ lat: p.lat + (Math.random() - 0.5) * 0.0002, lng: p.lng + (Math.random() - 0.5) * 0.0002 });

/** Дорогой, а не по линейке: середина пути отходит в сторону. */
function between(a: Place, b: Place, part: number): Place {
  const aside = Math.sin(part * Math.PI) * 0.15;
  const lat = b.lat - a.lat, lng = b.lng - a.lng;
  return { lat: a.lat + lat * part + lng * aside, lng: a.lng + lng * part - lat * aside };
}

/**
 * Дорога через stops: во всех, кроме последнего, агент постоял и отметился, к
 * последнему ещё идёт. marks — часы отметок, по одной на пройденный магазин.
 */
export function roadOf(stops: readonly Place[], start: number, end: number): { points: Array<Place & { at: Date }>; marks: Date[] } {
  const leg = (end - start) / stops.length;
  const home = { lat: stops[0].lat - 0.008, lng: stops[0].lng + 0.01 };
  const points: Array<Place & { at: Date }> = [];
  for (let t = end; t >= start; t -= EVERY) {
    const i = Math.min(stops.length - 1, Math.floor((t - start) / leg));
    const part = (t - start) / leg - i;
    const last = i === stops.length - 1;
    points.unshift({ ...about(between(stops[i - 1] ?? home, stops[i], last ? part * 0.8 : Math.min(1, part / WALK))), at: new Date(t) });
  }
  return { points, marks: stops.slice(0, -1).map((_, i) => new Date(start + leg * (i + 0.9))) };
}

export async function roads(db: Db, c: SeedContext) {
  const { agentLocations, dailyPlans, shops } = schema;
  const today = businessToday();
  const midnight = businessDayStart(today).getTime();
  const stop = { id: dailyPlans.id, agentId: dailyPlans.agentId, status: dailyPlans.status, day: dailyPlans.planDate, at: dailyPlans.visitedAt, lat: shops.gpsLat, lng: shops.gpsLng };
  const place = <T extends { lat: string | null; lng: string | null }>(s: T) => ({ ...s, lat: Number(s.lat), lng: Number(s.lng) });
  const save = (agentId: number, points: Array<Place & { at: Date }>, battery: number) => db.insert(agentLocations).values(points.map((p, i) => ({
    tenantId: c.tenantId, agentId, lat: p.lat.toFixed(8), lng: p.lng.toFixed(8), accuracy: String(4 + (i * 7) % 15),
    batteryLevel: Math.round(battery - i / 4), recordedAt: p.at, createdAt: p.at,
  })));

  const plans = await db.select(stop).from(dailyPlans).innerJoin(shops, eq(dailyPlans.shopId, shops.id))
    .where(and(eq(dailyPlans.tenantId, c.tenantId), onDate(dailyPlans.planDate, today), isNotNull(shops.gpsLat))).orderBy(asc(dailyPlans.id));
  for (const [n, agentId] of c.agentIds.entries()) {
    const mine = plans.filter(p => p.agentId === agentId).map(place);
    const visited = mine.filter(p => p.status === "visited"), next = mine.find(p => p.status === "planned");
    // Последний сигнал у каждого свой: первым в списке на карте — первый агент.
    const end = Date.now() - (1 + 2 * n) * MINUTE;
    const start = Math.max(midnight, end - MORNING);
    if (visited.length === 0 || !next || end - start < 2 * EVERY) continue;
    const { points, marks } = roadOf([...visited, next], start, end);
    await db.delete(agentLocations).where(and(eq(agentLocations.tenantId, c.tenantId), eq(agentLocations.agentId, agentId), gte(agentLocations.createdAt, new Date(midnight))));
    await save(agentId, points, 86 - 9 * n);
    for (const [i, v] of visited.entries()) await db.update(dailyPlans).set({ visitedAt: marks[i], updatedAt: marks[i] }).where(eq(dailyPlans.id, v.id));
  }

  const [recent] = await db.select(stop).from(dailyPlans).innerJoin(shops, eq(dailyPlans.shopId, shops.id))
    .where(and(eq(dailyPlans.tenantId, c.tenantId), eq(dailyPlans.agentId, c.agentIds[0]), eq(dailyPlans.status, "visited"), lt(dailyPlans.visitedAt, new Date(midnight)), isNotNull(shops.gpsLat)))
    .orderBy(desc(dailyPlans.visitedAt)).limit(1);
  if (!recent?.at) return;
  // Стоял у этого магазина, а отметил и остальные.
  const spot = place(recent), mark = recent.at.getTime();
  await save(c.agentIds[0], Array.from({ length: 31 }, (_, i) => ({ ...about(spot), at: new Date(mark + (i - 15) * EVERY) })), 74);
}
