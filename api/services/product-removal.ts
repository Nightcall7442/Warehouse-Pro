import { and, eq } from "drizzle-orm";
import { products, warehouseStock } from "@db/schema";
import { affectedRows } from "../lib/db-rows";
import { isStillReferenced } from "../lib/db-errors";
import type { Tx } from "./order-shared";

/** Чем кончилось удаление: стёрт, скрыт из каталога (на товар ссылаются документы), такого уже нет. */
export type Removal = "deleted" | "hidden" | "missing";

/**
 * Удалить товар — одному правилу на кнопку в карточке и на удаление пачкой.
 *
 * Строки остатка держат товар внешним ключом, поэтому сначала убираются они. На
 * товар с историей — заказ, приход, возврат, движение — база ответит отказом:
 * тогда он только скрывается, а остаток возвращается на место, строка в строку.
 *
 * Удаление пачкой остаток не возвращало. Товар, стоявший в открытых заказах,
 * терял и количество, и бронь: курьер вёз заказ, а списывать было не с чего, и
 * стоимость склада становилась меньше без единого движения.
 */
export async function removeProduct(tx: Tx, tenantId: number, productId: number, warehouseId: number | null): Promise<Removal> {
  const own = and(eq(products.id, productId), eq(products.tenantId, tenantId));
  /*
    Удаление — единственное место, где обход ВСЕХ складов уместен, и поэтому
    запасная ветка здесь остаётся. Показ остатков устроен иначе — там только
    склад по умолчанию.
  */
  const stock = and(
    eq(warehouseStock.productId, productId), eq(warehouseStock.tenantId, tenantId),
    ...(warehouseId ? [eq(warehouseStock.warehouseId, warehouseId)] : []),
  );
  const kept = await tx.select().from(warehouseStock).where(stock);
  await tx.delete(warehouseStock).where(stock);
  try {
    return (affectedRows(await tx.delete(products).where(own)) ?? 1) > 0 ? "deleted" : "missing";
  } catch (err) {
    if (!isStillReferenced(err)) throw err;
    if (kept.length > 0) await tx.insert(warehouseStock).values(kept);
    await tx.update(products).set({ status: "inactive", updatedAt: new Date() }).where(own);
    return "hidden";
  }
}
