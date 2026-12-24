/**
 * Агент на фоне остальных: неделя, серия дней, лучший за месяц.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Выручка недели умножалась на число визитов: заказы и визиты соединялись
 *     одним запросом, и у агента с сорока визитами миллион становился сорока.
 *   · «Серия» почти всегда показывала 0: считались дни с ДОСТАВЛЕННЫМ заказом,
 *     а привозят его обычно на следующий день — и пока сегодня пусто, счёт
 *     обрывался, не начавшись. Воскресенье рвало серию тоже.
 *   · «Лучший агент месяца» был лучшим за тридцать суток, без вычета возвратов
 *     и вместе с уволенными.
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 *
 * Выручка — общим правилом: доставленные заказы минус возвраты, проведённые в
 * том же периоде (services/revenue-returns.ts). Неделя — сегодня и шесть дней
 * до него, месяц — календарный, оба по Ташкенту. Серия — рабочие дни подряд, в
 * которые агент взял хотя бы один заказ; сегодня ещё не кончилось и её не
 * рвёт, выходной — тоже.
 */
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { orders, users } from "@db/schema";
import { businessDaysAgo, businessToday } from "@contracts/business-time";
import { isDayOff } from "@contracts/plan-forecast";
import { bizClock, dayStartUtc, sinceDay } from "../lib/date-range";
import { revenueOrderConditions } from "../lib/order-status";
import { returnsInPeriod } from "./revenue-returns";

type Db = ReturnType<typeof import("../queries/connection").getDb>;

/** Дальше этого назад серия не считается: длиннее — уже не «подряд», а отчёт. */
const STREAK_LOOKBACK = 120;
const PLACES = 10;

const ACHIEVEMENTS: { id: string; title: string; titleUz: string; reached: (total: number, streak: number) => boolean }[] = [
  { id: "first_order", title: "Первый заказ", titleUz: "Birinchi buyurtma", reached: total => total >= 1 },
  { id: "orders_10", title: "10 заказов", titleUz: "10 buyurtma", reached: total => total >= 10 },
  { id: "orders_50", title: "50 заказов", titleUz: "50 buyurtma", reached: total => total >= 50 },
  { id: "orders_100", title: "100 заказов", titleUz: "100 buyurtma", reached: total => total >= 100 },
  { id: "streak_3", title: "3 дня подряд", titleUz: "3 kun ketma-ket", reached: (_, streak) => streak >= 3 },
  { id: "streak_7", title: "Неделя без перерыва", titleUz: "Hafta uzluksiz", reached: (_, streak) => streak >= 7 },
];

/** Сколько рабочих дней подряд агент берёт заказы. */
export function streakOf(days: Set<string>, now: Date): number {
  let streak = 0;
  for (let i = 0; i < STREAK_LOOKBACK; i++) {
    const day = businessDaysAgo(i, now);
    if (days.has(day)) streak++;
    else if (i > 0 && !isDayOff(day)) break;
  }
  return streak;
}

export async function teamStanding(db: Db, tenantId: number, userId: number, now = new Date()) {
  const today = businessToday(now);
  const week = businessDaysAgo(6, now);
  const month = `${today.slice(0, 7)}-01`;
  const from = week < month ? week : month;
  const since = (day: string) => sql`${orders.createdAt} >= ${dayStartUtc(day)}`;
  const orderDay = sql<string>`DATE_FORMAT(${bizClock(orders.createdAt)}, '%Y-%m-%d')`;

  const [agents, sold, back, days, [all]] = await Promise.all([
    db.select({ id: users.id, name: users.name }).from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, "agent"), eq(users.status, "active"))),
    db.select({
      agentId: orders.agentId,
      weekOrders: sql<number>`SUM(CASE WHEN ${since(week)} THEN 1 ELSE 0 END)`,
      weekSum: sql<string>`SUM(CASE WHEN ${since(week)} THEN ${orders.total} ELSE 0 END)`,
      monthSum: sql<string>`SUM(CASE WHEN ${since(month)} THEN ${orders.total} ELSE 0 END)`,
    }).from(orders).where(and(...revenueOrderConditions(tenantId), sinceDay(orders.createdAt, from))).groupBy(orders.agentId),
    returnsInPeriod(db, tenantId, from, today),
    db.select({ day: orderDay }).from(orders).where(and(
      eq(orders.tenantId, tenantId), eq(orders.agentId, userId), isNull(orders.deletedAt),
      notInArray(orders.status, ["cancelled", "returned"]), sinceDay(orders.createdAt, businessDaysAgo(STREAK_LOOKBACK, now)),
    )).groupBy(orderDay),
    db.select({ count: sql<number>`COUNT(*)` }).from(orders).where(and(...revenueOrderConditions(tenantId), eq(orders.agentId, userId))),
  ]);

  const of = (id: number) => {
    const s = sold.find(r => r.agentId === id);
    const returnedSince = (day: string) => back.reduce((sum, r) => sum + (r.agentId === id && r.day >= day ? r.amount : 0), 0);
    const net = (sum: string | undefined, day: string) => Math.max(0, Math.round((Number(sum ?? 0) - returnedSince(day)) * 100) / 100);
    return { orders: Number(s?.weekOrders ?? 0), week: net(s?.weekSum, week), month: net(s?.monthSum, month) };
  };

  const team = agents.map(a => ({ ...a, ...of(a.id) }));
  const best = [...team].sort((a, b) => b.month - a.month)[0];
  const mine = of(userId);
  const streak = streakOf(new Set(days.map(d => d.day)), now);

  return {
    leaderboard: team
      .sort((a, b) => b.orders - a.orders || b.week - a.week || a.name.localeCompare(b.name, "ru"))
      .slice(0, PLACES)
      .map((a, i) => ({ rank: i + 1, agentId: a.id, agentName: a.name, orderCount: a.orders, revenue: a.week })),
    myStats: { weeklyOrders: mine.orders, weeklyRevenue: mine.week, streak },
    achievements: ACHIEVEMENTS.filter(a => a.reached(Number(all?.count ?? 0), streak)).map(({ id, title, titleUz }) => ({ id, title, titleUz })),
    // Первого числа с утра продаж ещё нет ни у кого — и лучшего тоже.
    topAgent: best && best.month > 0 ? { name: best.name, revenue: best.month } : null,
  };
}
