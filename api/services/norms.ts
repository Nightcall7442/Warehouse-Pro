/**
 * Норма человека на месяц — одно правило на все экраны.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Норму читали пять мест, каждое по-своему: агент у себя (myQuota) — любую
 * строку этого месяца, прогноз — последнюю, KPI — любую из последнего месяца,
 * сводка — все сразу. Пока строка одна, ответы совпадали. Но правка с телефона
 * (upsert без id) каждый раз заводила вторую: агент видел прежние 50 млн,
 * прогноз считал от новых 30, а сводка складывала 80 и продажи агента — дважды.
 *
 * ── Правило ─────────────────────────────────────────────────────────────────
 *
 * Последняя месячная норма, начавшаяся не позже конца месяца (так же у оклада,
 * KPI и прогноза): не завели на декабрь — действует ноябрьская. Из нескольких
 * за один месяц — заведённая последней: накопленные дубли ничего не портят и
 * могут лежать. Нормы на отдельный магазин или территорию — не норма человека.
 *
 * Пустая норма (всё по нулям) значит «сняли»: прошлая после неё не действует.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { salesTargets, users } from "@db/schema";
import { onDate, untilDate } from "../lib/date-range";
import { dateColumnDay } from "../lib/period";

type Db = ReturnType<typeof import("../queries/connection").getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface Norm {
  id: number;
  userId: number;
  /** С какого дня действует; раньше показанного месяца — перенесена с прошлого. */
  since: string;
  /** Выручка; 0 — по деньгам не задана. */
  amount: number;
  /** Заказов; null — не задано. */
  orders: number | null;
  /** Доля визитов, %; null — не задана. */
  visitPct: number | null;
}

interface NormColumns { targetAmount: string; orderCountTarget: number | null; visitTarget: string | null }
export const isEmptyNorm = (r: NormColumns) => !(Number(r.targetAmount) > 0) && !(Number(r.orderCountTarget) > 0) && !(Number(r.visitTarget) > 0);

/** Действующие нормы на месяц, который кончается `monthEnd`, — по человеку одна. */
export async function normsOf(db: Db, tenantId: number, monthEnd: string, userId?: number): Promise<Map<number, Norm>> {
  const rows = await db.select({
    id: salesTargets.id, userId: salesTargets.userId, periodStart: salesTargets.periodStart,
    targetAmount: salesTargets.targetAmount, orderCountTarget: salesTargets.orderCountTarget, visitTarget: salesTargets.visitTarget,
  }).from(salesTargets)
    .where(and(
      eq(salesTargets.tenantId, tenantId),
      eq(salesTargets.periodType, "monthly"),
      isNull(salesTargets.shopId),
      isNull(salesTargets.territoryId),
      untilDate(salesTargets.periodStart, monthEnd),
      ...(userId != null ? [eq(salesTargets.userId, userId)] : []),
    ))
    .orderBy(desc(salesTargets.periodStart), desc(salesTargets.id));

  const seen = new Set<number>();
  const out = new Map<number, Norm>();
  for (const r of rows) {
    const who = Number(r.userId);
    if (seen.has(who)) continue;
    seen.add(who);
    if (isEmptyNorm(r)) continue;
    out.set(who, {
      id: Number(r.id), userId: who, since: dateColumnDay(r.periodStart as Date | string),
      amount: Number(r.targetAmount) || 0, orders: Number(r.orderCountTarget) || null, visitPct: Number(r.visitTarget) || null,
    });
  }
  return out;
}

export interface NormInput {
  userId: number;
  periodType: "daily" | "weekly" | "monthly";
  periodStart: string;
  periodEnd: string;
  shopId?: number;
  territoryId?: number;
  /** Не прислано — не трогаем; null — снять. */
  targetAmount?: number | null;
  orderCountTarget?: number | null;
  visitTarget?: number | null;
  notes?: string;
}

const columns = (n: NormInput) => ({
  ...(n.targetAmount !== undefined ? { targetAmount: (n.targetAmount ?? 0).toFixed(2) } : {}),
  ...(n.orderCountTarget !== undefined ? { orderCountTarget: n.orderCountTarget } : {}),
  ...(n.visitTarget !== undefined ? { visitTarget: n.visitTarget == null ? null : String(n.visitTarget) } : {}),
  ...(n.notes !== undefined ? { notes: n.notes } : {}),
});

/** Норма за этот период уже есть — исправить её, а не завести вторую. */
export async function saveNorm(tx: Tx, tenantId: number, n: NormInput): Promise<{ id: number; created: boolean }> {
  /*
    Норму ставят только своему сотруднику: user_id приходит из входа как есть,
    и чужой заводил норму-призрак — в своде она считалась, а имя было пустым.
    Строка сотрудника заодно и замок: двойное «Сохранить» иначе оба раза не
    находит нормы и оба раза её заводит.
  */
  const [who] = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.id, n.userId), eq(users.tenantId, tenantId))).limit(1).for("update");
  if (!who) throw new TRPCError({ code: "NOT_FOUND", message: "Сотрудник не найден в вашей организации" });

  const [existing] = await tx.select({ id: salesTargets.id }).from(salesTargets)
    .where(and(
      eq(salesTargets.tenantId, tenantId),
      eq(salesTargets.userId, n.userId),
      eq(salesTargets.periodType, n.periodType),
      onDate(salesTargets.periodStart, n.periodStart),
      n.shopId != null ? eq(salesTargets.shopId, n.shopId) : isNull(salesTargets.shopId),
      n.territoryId != null ? eq(salesTargets.territoryId, n.territoryId) : isNull(salesTargets.territoryId),
    ))
    .orderBy(desc(salesTargets.id)).limit(1);

  const values = columns(n);
  if (existing) {
    if (Object.keys(values).length > 0) await tx.update(salesTargets).set(values).where(eq(salesTargets.id, existing.id));
    return { id: Number(existing.id), created: false };
  }
  const [result] = await tx.insert(salesTargets).values({
    targetAmount: "0.00", ...values,
    tenantId, userId: n.userId, shopId: n.shopId ?? null, territoryId: n.territoryId ?? null, periodType: n.periodType,
    // Строкой, а не Date: Date драйвер печатает в поясе сервера и может сдвинуть день.
    periodStart: sql`${n.periodStart}`, periodEnd: sql`${n.periodEnd}`,
  });
  return { id: Number(result.insertId), created: true };
}
