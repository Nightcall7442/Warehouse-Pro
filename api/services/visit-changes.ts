/**
 * Назначенный визит: кому, перенести, снять — и сказать об этом сотруднику.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Ошибся районом — и агент получил сорок чужих точек, а убрать их можно было
 * одним способом: стереть незакрытые визиты за весь месяц и сразу у всех, вместе
 * с прошедшими пропусками. Сотрудник о назначенном не узнавал ничего. Визиты в
 * убранный в архив магазин оставались в плане: агент ехал к закрытой двери и
 * получал пропуск. Мерчендайзера не было ни в одном списке «кому назначить».
 *
 * ── Правило ─────────────────────────────────────────────────────────────────
 *
 * Меняется только запланированное с сегодняшнего дня. Отмеченное и прошедшее —
 * история: из неё считают выполнение и балл.
 */
import { TRPCError } from "@trpc/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { businessToday } from "@contracts/business-time";
import { dailyPlans, shops, users } from "@db/schema";
import { affectedRows } from "../lib/db-rows";
import { badRequest } from "../lib/errors";
import { inBackground } from "../lib/graceful-shutdown";
import { NotificationService } from "./NotificationService";
import { plural } from "./org-health";
import type { Assigned } from "./visit-planning";

type Db = ReturnType<typeof import("../queries/connection").getDb>;

/** Кто ходит по магазинам: им и назначают визиты. */
export const VISITOR_ROLES = ["agent", "merchandiser"] as const;

export async function visitorsOf(db: Db, tenantId: number) {
  return db.select({ id: users.id, name: users.name, role: users.role }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.role, [...VISITOR_ROLES]), eq(users.status, "active")))
    .orderBy(users.name)
    .limit(500);
}

/** Сотрудник свой и работает. */
export async function requireVisitor(db: Db, tenantId: number, userId: number) {
  const [person] = await db.select({ id: users.id, name: users.name, status: users.status }).from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId))).limit(1);
  if (!person) throw new TRPCError({ code: "NOT_FOUND", message: "Сотрудник не найден в вашей организации" });
  if (person.status !== "active") throw badRequest("Сотрудник отключён — визиты ему не назначить");
  return person;
}

const planDay = sql<string>`DATE_FORMAT(${dailyPlans.planDate}, '%Y-%m-%d')`;
const openFrom = (tenantId: number, today: string) => [
  eq(dailyPlans.tenantId, tenantId),
  eq(dailyPlans.status, "planned"),
  sql`${dailyPlans.planDate} >= ${today}`,
];

export interface MoveInput {
  tenantId: number;
  planIds?: number[];
  /** Вместо списка — всё, что впереди у этого сотрудника; в отпуске или болен до пятницы — за эти дни. */
  fromAgentId?: number;
  from?: string;
  to?: string;
  agentId?: number;
  planDate?: string;
  now?: Date;
}

/** Сколько визитов сдвинулось у каждого — для журнала действий: спорят о «кто снял мой визит». */
export type PerPerson = Array<{ agentId: number; count: number }>;
const perPerson = (plans: Array<{ agentId: number }>): PerPerson =>
  [...new Set(plans.map(p => p.agentId))].map(agentId => ({ agentId, count: plans.filter(p => p.agentId === agentId).length }));

/** Перенести на другой день и/или отдать другому. Уже стоящий там визит не удваивается. */
export async function movePlans(db: Db, input: MoveInput): Promise<{ moved: number; skipped: number; people: PerPerson }> {
  const { tenantId, planIds, fromAgentId, agentId, planDate } = input;
  const today = businessToday(input.now);
  if (!agentId && !planDate) throw badRequest("Выберите новый день или другого сотрудника");
  if (planDate && planDate < today) throw badRequest("Перенести визит можно на сегодня или на будущий день");
  if (agentId) await requireVisitor(db, tenantId, agentId);

  const { moved, skipped } = await db.transaction(async tx => {
    const plans = await tx.select({ id: dailyPlans.id, agentId: dailyPlans.agentId, shopId: dailyPlans.shopId, day: planDay })
      .from(dailyPlans)
      .where(and(
        ...openFrom(tenantId, input.from && input.from > today ? input.from : today),
        planIds ? inArray(dailyPlans.id, planIds) : eq(dailyPlans.agentId, fromAgentId!),
        ...(input.to ? [sql`${dailyPlans.planDate} <= ${input.to}`] : []),
      ))
      .for("update");
    if (plans.length === 0) throw badRequest("Эти визиты уже отмечены, сняты или прошли");

    const target = plans.map(p => ({ ...p, toAgent: agentId ?? p.agentId, toDay: planDate ?? p.day }))
      .filter(p => p.toAgent !== p.agentId || p.toDay !== p.day);
    const days = target.map(p => p.toDay).sort();
    const there = target.length === 0 ? [] : await tx.select({ agentId: dailyPlans.agentId, shopId: dailyPlans.shopId, day: planDay })
      .from(dailyPlans)
      .where(and(
        eq(dailyPlans.tenantId, tenantId),
        inArray(dailyPlans.agentId, [...new Set(target.map(p => p.toAgent))]),
        inArray(dailyPlans.shopId, [...new Set(target.map(p => p.shopId))]),
        sql`${dailyPlans.planDate} BETWEEN ${days[0]} AND ${days[days.length - 1]}`,
      ));
    const taken = new Set(there.map(p => `${p.agentId}|${p.shopId}|${p.day}`));
    // Два переносимых визита в один магазин на один день — тоже один визит.
    const moved = target.filter(p => {
      const key = `${p.toAgent}|${p.shopId}|${p.toDay}`;
      return taken.has(key) ? false : !!taken.add(key);
    });
    if (moved.length > 0) {
      await tx.update(dailyPlans)
        .set({ ...(agentId ? { agentId } : {}), ...(planDate ? { planDate: new Date(`${planDate}T00:00:00Z`) } : {}) })
        .where(and(eq(dailyPlans.tenantId, tenantId), inArray(dailyPlans.id, moved.map(p => p.id))));
    }
    return { moved, skipped: plans.length - moved.length };
  });

  const given: Assigned = new Map(), taken = new Map<number, number[]>(), shifted = new Map<number, number[]>();
  for (const p of moved) {
    if (p.toAgent === p.agentId) { shifted.set(p.agentId, [...(shifted.get(p.agentId) ?? []), p.shopId]); continue; }
    taken.set(p.agentId, [...(taken.get(p.agentId) ?? []), p.shopId]);
    const seen = given.get(p.toAgent);
    given.set(p.toAgent, { count: (seen?.count ?? 0) + 1, first: seen && seen.first < p.toDay ? seen.first : p.toDay, last: seen && seen.last > p.toDay ? seen.last : p.toDay });
  }
  await tellAssigned(db, tenantId, given, input.now);
  for (const [person, shopIds] of taken) await tellAboutShops(db, tenantId, person, shopIds, { ru: "Визиты переданы другому сотруднику", uz: "Tashriflar boshqa xodimga berildi" });
  for (const [person, shopIds] of shifted) await tellAboutShops(db, tenantId, person, shopIds, { ru: `Визиты перенесены на ${dayMonth(planDate!)}`, uz: `Tashriflar ${dayMonth(planDate!)} ga ko'chirildi` });
  return { moved: moved.length, skipped, people: perPerson(moved) };
}

/** Снять визиты, поставленные по ошибке. Отмеченные и прошедшие остаются. */
export async function removePlans(db: Db, input: { tenantId: number; planIds: number[]; now?: Date }): Promise<{ removed: number; kept: number; people: PerPerson }> {
  const { tenantId, planIds } = input;
  const open = and(...openFrom(tenantId, businessToday(input.now)), inArray(dailyPlans.id, planIds));
  const plans = await db.select({ id: dailyPlans.id, agentId: dailyPlans.agentId, shopId: dailyPlans.shopId }).from(dailyPlans).where(open);
  if (plans.length === 0) throw badRequest("Эти визиты уже отмечены, сняты или прошли");
  // Условие повторено: между чтением и удалением агент мог успеть отметить визит.
  const removed = affectedRows(await db.delete(dailyPlans).where(open)) ?? plans.length;
  const byPerson = new Map<number, number[]>();
  for (const p of plans) byPerson.set(p.agentId, [...(byPerson.get(p.agentId) ?? []), p.shopId]);
  for (const [person, shopIds] of byPerson) await tellAboutShops(db, tenantId, person, shopIds, { ru: "Визиты сняты", uz: "Tashriflar olib tashlandi" });
  return { removed, kept: planIds.length - removed, people: perPerson(plans) };
}

/** Магазин закрыли или сотрудника отключили: ехать туда или некому ехать. Прошедшее остаётся. */
export async function dropOpenPlans(db: Db, tenantId: number, of: { shopIds: number[] } | { agentId: number }, now?: Date): Promise<number> {
  if ("shopIds" in of && of.shopIds.length === 0) return 0;
  const whose = "shopIds" in of ? inArray(dailyPlans.shopId, of.shopIds) : eq(dailyPlans.agentId, of.agentId);
  return affectedRows(await db.delete(dailyPlans).where(and(...openFrom(tenantId, businessToday(now)), whose))) ?? 0;
}

/* ── Уведомления ─────────────────────────────────────────────────────────── */

const dayMonth = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
/** Русский и узбекский — всегда парой: уведомление показывают на языке экрана. */
type Pair = { ru: string; uz: string };

/** Одно сообщение на расстановку, сколько бы в ней ни было магазинов и дней. */
export async function tellAssigned(db: Db, tenantId: number, assigned: Assigned, now?: Date): Promise<void> {
  const today = businessToday(now);
  for (const [userId, { count, first, last }] of assigned) {
    if (count === 0 || last < today) continue;
    const when = first === last ? dayMonth(first) : `${dayMonth(first)} – ${dayMonth(last)}`;
    const title = { ru: "Вам назначены визиты", uz: "Sizga tashriflar belgilandi" };
    const message = { ru: `${plural(count, ["визит", "визита", "визитов"])} на ${when}`, uz: `${when}: ${count} ta tashrif` };
    await tell(db, tenantId, userId, title, message);
  }
}

const NAMES = 3;
async function tellAboutShops(db: Db, tenantId: number, userId: number, shopIds: number[], title: Pair): Promise<void> {
  const names = (await db.select({ name: shops.name }).from(shops)
    .where(and(eq(shops.tenantId, tenantId), inArray(shops.id, shopIds.slice(0, NAMES))))).map(s => s.name);
  const rest = shopIds.length - names.length;
  const message = { ru: names.join(", ") + (rest > 0 ? ` и ещё ${rest}` : ""), uz: names.join(", ") + (rest > 0 ? ` va yana ${rest} ta` : "") };
  await tell(db, tenantId, userId, title, message);
}

async function tell(db: Db, tenantId: number, userId: number, title: Pair, message: Pair): Promise<void> {
  await NotificationService.create(db, { tenantId, userId, type: "system", link: "/agent/plans", title, message });
  inBackground(import("./push-service")
    .then(({ sendPushToUser }) => sendPushToUser(userId, { title: title.ru, body: message.ru, data: { type: "plan" } }))
    .catch(() => { /* push — не единственный путь */ }));
}
