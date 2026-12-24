import { and, eq, inArray } from "drizzle-orm";
import { orders } from "@db/schema";
import { logger } from "../lib/logger";
import { refusalText } from "../lib/refusal";
import type { UiLang } from "@contracts/error-messages";
import type { Db } from "./order-shared";

/** Заказ, который пачка не взяла: номер, под которым он стоит в списке, и причина словами. */
export type OrderFailure = { orderId: number; orderNumber: string | null; error: string };

/**
 * Отказы одной пачки.
 *
 * На экран уходило «#4821 — …»: это строка базы, в списке заказов такого
 * числа нет, и найти непрошедший заказ оператор не мог. Номер читается один
 * раз после прохода; не прочёлся — причина важнее номера, ответ о сделанном
 * из-за этого не пропадает.
 */
export function failureList(lang: UiLang) {
  const rows: Array<{ orderId: number; error: string }> = [];
  return {
    add(orderId: number, e: unknown, what: string) {
      logger.warn(what, { orderId, error: e instanceof Error ? e.message : String(e) });
      rows.push({ orderId, error: refusalText(e, lang) });
    },
    async named(db: Db, tenantId: number): Promise<OrderFailure[]> {
      if (rows.length === 0) return [];
      const found = await db.select({ id: orders.id, number: orders.orderNumber }).from(orders)
        .where(and(eq(orders.tenantId, tenantId), inArray(orders.id, rows.map(r => r.orderId))))
        .catch(() => []);
      const number = new Map(found.map(o => [o.id, o.number]));
      return rows.map(r => ({ ...r, orderNumber: number.get(r.orderId) ?? null }));
    },
  };
}
