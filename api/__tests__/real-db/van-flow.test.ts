import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { eq, and } from "drizzle-orm";
import { hasRealDb, connectRealDb, closeRealDb, truncateAll, seed, ctxFor, type ServiceDb, type Seeded } from "./harness";
import * as schema from "@db/schema";

/**
 * Ван-селлинг на настоящей базе — весь день курьера.
 *
 *   загрузили 6 → продал 2 за наличные и 1 в долг → вечером в машине должно
 *   быть 3, вернул 2, из 200 наличных отдал 150 → на складе 6, машина пуста,
 *   долг курьера за товар 100, недостача наличных 50 — отдельно, заказы
 *   закрыты → погасил 100 → новый выезд начинается с чистого листа.
 *
 * Нарочная поломка: убери expiredToo у сдачи — просрочка останется в машине;
 * считай выезд по времени, а не по lastTransferId — «загружено» нового выезда
 * уменьшится на вчерашний возврат.
 */
let current: ServiceDb;
vi.mock("../../queries/connection", () => ({ getDb: () => current, getPool: () => null }));
const tg = vi.hoisted(() => ({ notify: vi.fn(async (..._a: unknown[]) => undefined) }));
vi.mock("../../lib/telegram", async (orig) => ({ ...(await orig<object>()), sendTelegram: vi.fn(async () => true), notifyTenantRole: tg.notify }));

describe.skipIf(!hasRealDb)("ван-селлинг: загрузка, продажа, вечерний расчёт", () => {
  let db: ServiceDb;
  let s: Seeded;
  let ceoId = 0;
  let vanId = 0;
  let key = 0;
  const ceo = () => ({ id: ceoId, name: "Директор", role: "ceo" });
  const courier = () => ({ id: s.courierId, name: "Курьер", role: "courier" });
  const services = async () => ({ ...(await import("../../services/van")), ...(await import("../../services/van-settlement")) });
  const onHand = async (warehouseId: number, productId = s.productId) => {
    const [r] = await (db as any).select({ q: schema.warehouseStock.currentStock }).from(schema.warehouseStock)
      .where(and(eq(schema.warehouseStock.warehouseId, warehouseId), eq(schema.warehouseStock.productId, productId)));
    return Number(r?.q ?? 0);
  };
  const load = async (quantity: number, productId = s.productId) =>
    (await services()).VanService.move(db as any, s.tenantId, ceo(), { vanId, direction: "load", items: [{ productId, quantity }] });
  const sell = async (quantity: number, paymentMethod: "cash" | "debt", over: object = {}) =>
    (await services()).VanService.sale(db as any, s.tenantId, courier(), {
      vanId, shopId: s.shopId, items: [{ productId: s.productId, quantity }], paymentMethod, expectedTotal: quantity * 100, idempotencyKey: `van-sale-${++key}`, ...over,
    });

  beforeAll(async () => { db = await connectRealDb(); current = db; }, 180_000);
  afterAll(async () => { await closeRealDb(); });
  beforeEach(async () => {
    await truncateAll();
    tg.notify.mockClear();
    s = await seed("10.000");
    const [c] = await (db as any).insert(schema.users).values({ tenantId: s.tenantId, name: "Директор", email: "ceo@test.local", passwordHash: "x", role: "ceo" });
    ceoId = Number(c.insertId);
    await (db as any).insert(schema.settings).values({ tenantId: s.tenantId, companyName: "Тест", vanSellingEnabled: true });
    const { VanService } = await services();
    vanId = (await VanService.save(db as any, s.tenantId, ceo(), { name: "Газель 1", plate: "01 a 123 aa", driverId: s.courierId })).id;
  });

  it("день целиком: товар и деньги сходятся, недостачи — каждая в своём месте", async () => {
    const { VanSettlement } = await services();
    await load(6);
    expect([await onHand(s.warehouseId), await onHand(vanId)]).toEqual([4, 6]);

    const sale = await sell(2, "cash");
    await sell(1, "debt");
    const [order] = await (db as any).select().from(schema.orders).where(eq(schema.orders.id, sale.id));
    expect(order).toMatchObject({ status: "delivered", warehouseId: vanId, agentId: s.courierId, courierId: s.courierId, deliveryResult: "paid", closedAt: null });
    expect([await onHand(s.warehouseId), await onHand(vanId)]).toEqual([4, 3]);

    const day = await VanSettlement.day(db as any, s.tenantId, courier(), vanId);
    expect(day.lines).toMatchObject([{ productId: s.productId, loaded: 6, sold: 3, onHand: 3, sellable: 3 }]);
    expect(day.totals).toMatchObject({ count: 2, total: 300, cash: 200, credit: 100, nonCash: 0 });

    const lines = [{ productId: s.productId, expected: 3, returned: 2 }];
    // По старым числам и с лишними деньгами — отказ, и ничего не тронуто.
    await expect(VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines: [{ ...lines[0], expected: 4 }], cashExpected: 200, cashReceived: 200 })).rejects.toThrow(/изменился/);
    await expect(VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines: [], cashExpected: 200, cashReceived: 200 })).rejects.toThrow(/изменился/);
    await expect(VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines, cashExpected: 200, cashReceived: 201 })).rejects.toThrow(/больше/);
    expect(await onHand(vanId)).toBe(3);

    expect(await VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines, cashExpected: 200, cashReceived: 150 })).toMatchObject({ goodsShortage: 100, cashShortage: 50, closed: 2 });
    expect([await onHand(s.warehouseId), await onHand(vanId)]).toEqual([6, 0]);
    const orders = await (db as any).select().from(schema.orders);
    expect(orders.every((o: { closedAt: Date | null }) => o.closedAt != null)).toBe(true);
    const cashShort = await (db as any).select().from(schema.orderShortages);
    expect(cashShort.reduce((a: number, r: { amount: string }) => a + Number(r.amount), 0)).toBe(50);
    expect((await VanSettlement.debts(db as any, s.tenantId, courier())).people).toMatchObject([{ userId: s.courierId, balance: 100 }]);
    // Магазин должен ровно то, что взял в долг.
    const [shop] = await (db as any).select().from(schema.shops).where(eq(schema.shops.id, s.shopId));
    expect(Number(shop.debt)).toBe(100);
    // Директору — одно сообщение за расчёт, а не по одному на заказ.
    expect(tg.notify).toHaveBeenCalledTimes(1);
    await expect(VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines: [], cashExpected: 0, cashReceived: 0 })).rejects.toThrow(/уже рассчитана/);

    // Погашение: больше долга не принять, ровно — в ноль.
    await expect(VanSettlement.repay(db as any, s.tenantId, ceo(), { userId: s.courierId, amount: 101 })).rejects.toThrow(/Долг 100/);
    expect(await VanSettlement.repay(db as any, s.tenantId, ceo(), { userId: s.courierId, amount: 100 })).toEqual({ balance: 0 });

    // Новый выезд не помнит вчерашнего ни загрузкой, ни продажами.
    await load(4);
    const next = await VanSettlement.day(db as any, s.tenantId, ceo(), vanId);
    expect(next.lines).toMatchObject([{ loaded: 4, sold: 0, onHand: 4 }]);
    expect(next.totals.count).toBe(0);
    // Выезд без продаж: рассчитали, и прошлые продажи не всплывают в следующем.
    await VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines: [{ productId: s.productId, expected: 4, returned: 4 }], cashExpected: 0, cashReceived: 0 });
    expect((await VanSettlement.day(db as any, s.tenantId, ceo(), vanId)).totals.count).toBe(0);
    expect(await VanSettlement.history(db as any, s.tenantId)).toHaveLength(2);
  });

  it("отказы продажи: чужой человек, нет товара, другая цена, лимит, архив; повтор не продаёт дважды", async () => {
    const { VanService } = await services();
    await load(6);
    const agent = { id: s.agentId, name: "Агент", role: "agent" };
    await expect(VanService.sale(db as any, s.tenantId, agent, { vanId, shopId: s.shopId, items: [{ productId: s.productId, quantity: 1 }], paymentMethod: "cash", expectedTotal: 100, idempotencyKey: "foreign-1" })).rejects.toThrow(/не ваша/);
    await expect(sell(7, "cash")).rejects.toThrow(/годного 6/);
    await expect(sell(1, "cash", { expectedTotal: 90 })).rejects.toThrow(/Цена изменилась/);
    const first = await sell(1, "cash", { idempotencyKey: "same-key-1" });
    expect(await sell(1, "cash", { idempotencyKey: "same-key-1" })).toMatchObject({ id: first.id, idempotent: true });
    expect(await onHand(vanId)).toBe(5);

    await (db as any).update(schema.shops).set({ creditLimit: "150.00" }).where(eq(schema.shops.id, s.shopId));
    // Несданные наличные (100 выше) лимит не съедают: магазин уже заплатил.
    await sell(1, "debt");
    await expect(sell(1, "debt")).rejects.toThrow(/Кредитный лимит/);
    await sell(1, "cash");
    await (db as any).update(schema.shops).set({ status: "inactive" }).where(eq(schema.shops.id, s.shopId));
    await expect(sell(1, "cash")).rejects.toThrow(/в архиве/);
  });

  it("просрочка: не продаётся, но вечером возвращается на склад вместе со сроком", async () => {
    const { VanSettlement } = await services();
    await load(5);
    await (db as any).insert(schema.stockBatches).values({ tenantId: s.tenantId, warehouseId: vanId, productId: s.productId, quantity: "2.000", batchNumber: "П-1", expiresAt: new Date("2020-01-01"), batchKey: "П-1|2020-01-01" });
    await expect(sell(4, "cash")).rejects.toThrow(/годного 3/);
    await VanSettlement.settle(db as any, s.tenantId, ceo(), { vanId, lines: [{ productId: s.productId, expected: 5, returned: 5 }], cashExpected: 0, cashReceived: 0 });
    const batches = (await (db as any).select().from(schema.stockBatches)).filter((b: { quantity: string }) => Number(b.quantity) > 0);
    expect(batches).toMatchObject([{ warehouseId: s.warehouseId, batchNumber: "П-1" }]);
    expect(Number(batches[0].quantity)).toBe(2);
  });

  it("машина закрыта для обходных путей: обычное перемещение, возврат заказа в работу, смена водителя, выключение", async () => {
    const { VanService } = await services();
    const { transferStock } = await import("../../services/stock-transfer");
    const { OrderService } = await import("../../services/order");
    await load(3);
    await expect(transferStock(db as any, s.tenantId, ceo(), { fromWarehouseId: vanId, toWarehouseId: s.warehouseId, items: [{ productId: s.productId, quantity: 1 }] })).rejects.toThrow(/Это машина/);
    const sale = await sell(1, "cash");
    await expect(OrderService.updateStatus(db as any, s.tenantId, sale.id, "processing", { id: ceoId, role: "ceo" })).rejects.toThrow(/продажа с машины/);
    // Ошиблись — отменяют, и товар снова в машине.
    await OrderService.updateStatus(db as any, s.tenantId, sale.id, "cancelled", { id: ceoId, role: "ceo" });
    expect(await onHand(vanId)).toBe(3);
    await expect(VanService.save(db as any, s.tenantId, ceo(), { id: vanId, name: "Газель 1", driverId: s.agentId })).rejects.toThrow(/Сначала рассчитайте/);
    await expect(VanService.setEnabled(db as any, s.tenantId, "pro", ceo(), false)).rejects.toThrow(/Сначала рассчитайте/);
  });

  it("роутер: выключено — отказ; курьеру чужая машина и касса закрыты", async () => {
    const { vanRouter } = await import("../../van-router");
    const asCeo = vanRouter.createCaller(ctxFor(db, s.tenantId, ceoId, "ceo"));
    const asCourier = vanRouter.createCaller(ctxFor(db, s.tenantId, s.courierId, "courier"));
    const asAgent = vanRouter.createCaller(ctxFor(db, s.tenantId, s.agentId, "agent"));
    expect((await asCourier.list()).map(v => v.id)).toEqual([vanId]);
    expect(await asAgent.list()).toEqual([]);
    await expect(asAgent.day({ vanId })).rejects.toThrow(/не ваша/);
    await expect(asCourier.settle({ vanId, lines: [], cashExpected: 0, cashReceived: 0 })).rejects.toThrow();
    await expect(asCourier.move({ vanId, direction: "load", items: [{ productId: s.productId, quantity: 1 }] })).rejects.toThrow();
    await asCeo.setEnabled({ enabled: false });
    await expect(asCeo.move({ vanId, direction: "load", items: [{ productId: s.productId, quantity: 1 }] })).rejects.toThrow(/выключен/);
  });
});
