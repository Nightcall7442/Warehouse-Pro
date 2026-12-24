import { and, asc, eq, inArray } from "drizzle-orm";
import { orderItems, products } from "@db/schema";
import { photoRef } from "../lib/photo-url";

type DrizzleInstance = ReturnType<typeof import("../queries/connection").getDb>;

/** Строка состава — столько, сколько нужно у двери: что отдать и сколько вернуть. */
export interface RouteLine {
  id: number;
  productId: number;
  productName: string;
  unit: string | null;
  quantity: string;
  unitPrice: string;
  /** Ссылка: в кузове ищут коробку глазами, а не по названию. */
  photoUrl: string | null;
}

/** Состав всех заказов рейса одним запросом. */
export async function linesOfOrders(db: Pick<DrizzleInstance, "select">, tenantId: number, orderIds: number[]): Promise<Map<number, RouteLine[]>> {
  const byOrder = new Map<number, RouteLine[]>();
  if (orderIds.length === 0) return byOrder;
  const rows = await db.select({
    orderId: orderItems.orderId, id: orderItems.id, productId: orderItems.productId, productName: products.name,
    unit: products.unit, quantity: orderItems.quantity, unitPrice: orderItems.unitPrice,
    photoUrl: photoRef("product", products.id, products.photoUrl, products.updatedAt),
  }).from(orderItems)
    .innerJoin(products, and(eq(orderItems.productId, products.id), eq(products.tenantId, tenantId)))
    .where(inArray(orderItems.orderId, orderIds))
    .orderBy(asc(orderItems.id));
  for (const { orderId, ...line } of rows) byOrder.set(orderId, [...byOrder.get(orderId) ?? [], line]);
  return byOrder;
}
