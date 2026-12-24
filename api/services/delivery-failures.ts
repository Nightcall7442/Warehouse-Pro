import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { deliveryFailures, orders, shops, users } from "@db/schema";
import { bizClock } from "../lib/date-range";
import type { Db, Tx } from "./order-shared";

/*
  Поездки, из которых товар вернулся. Почему отдельной таблицей, а не полем
  заказа, — у deliveryFailures в db/schema.ts.
*/

/** Записать несостоявшуюся доставку: кто ездил, когда и почему не отдал. */
export async function recordFailure(
  tx: Tx, tenantId: number, f: { orderId: number; courierId: number; reason: string | null; at: Date },
): Promise<void> {
  await tx.insert(deliveryFailures).values({ tenantId, orderId: f.orderId, courierId: f.courierId, reason: f.reason, failedAt: f.at });
}

/** Сколько раз каждый курьер не довёз за период. Без courierId — все курьеры организации. */
export async function failuresByCourier(db: Db, tenantId: number, from: Date, to: Date, courierId?: number): Promise<Map<number, number>> {
  const rows = await db.select({ courierId: deliveryFailures.courierId, count: sql<number>`count(*)` }).from(deliveryFailures)
    .where(within(tenantId, from, to, courierId))
    .groupBy(deliveryFailures.courierId);
  return new Map(rows.map(r => [Number(r.courierId), Number(r.count)]));
}

/** То же по дням Ташкента — для графика в карточке курьера. */
export async function failuresByDay(db: Db, tenantId: number, courierId: number, from: Date, to: Date): Promise<Map<string, number>> {
  const day = sql<string>`DATE_FORMAT(${bizClock(deliveryFailures.failedAt)}, '%Y-%m-%d')`;
  const rows = await db.select({ day, count: sql<number>`count(*)` }).from(deliveryFailures)
    .where(within(tenantId, from, to, courierId))
    .groupBy(day);
  return new Map(rows.map(r => [String(r.day), Number(r.count)]));
}

/** Поездки с указанного момента, по заказам, — для ответа бота «Доставки». */
export async function failuresSince(db: Db, tenantId: number, from: Date, courierId?: number) {
  return db.select({
    number: orders.orderNumber, shop: shops.name, reason: deliveryFailures.reason,
    courierId: deliveryFailures.courierId, courier: users.name,
  })
    .from(deliveryFailures)
    .innerJoin(orders, and(eq(orders.id, deliveryFailures.orderId), eq(orders.tenantId, tenantId)))
    .leftJoin(shops, and(eq(shops.id, orders.shopId), eq(shops.tenantId, tenantId)))
    .leftJoin(users, and(eq(users.id, deliveryFailures.courierId), eq(users.tenantId, tenantId)))
    .where(and(
      eq(deliveryFailures.tenantId, tenantId), gte(deliveryFailures.failedAt, from),
      courierId === undefined ? undefined : eq(deliveryFailures.courierId, courierId),
    ))
    .orderBy(desc(deliveryFailures.failedAt)).limit(100);
}

/** Поездки по одному заказу, новые сверху, — для карточки заказа. */
export async function failuresOfOrder(db: Db, tenantId: number, orderId: number) {
  return db.select({ id: deliveryFailures.id, at: deliveryFailures.failedAt, reason: deliveryFailures.reason, courierName: users.name })
    .from(deliveryFailures)
    .leftJoin(users, and(eq(users.id, deliveryFailures.courierId), eq(users.tenantId, tenantId)))
    .where(and(eq(deliveryFailures.tenantId, tenantId), eq(deliveryFailures.orderId, orderId)))
    .orderBy(desc(deliveryFailures.failedAt), desc(deliveryFailures.id));
}

const within = (tenantId: number, from: Date, to: Date, courierId?: number) => and(
  eq(deliveryFailures.tenantId, tenantId),
  gte(deliveryFailures.failedAt, from), lte(deliveryFailures.failedAt, to),
  courierId === undefined ? undefined : eq(deliveryFailures.courierId, courierId),
);
