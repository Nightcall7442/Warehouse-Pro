import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@db/schema";
import { ctxFor, hasRealDb, connectRealDb, closeRealDb, truncateAll, seed, countOf, type ServiceDb, type Seeded } from "./harness";

/**
 * Одни и те же деньги и штуки — одинаково во всех местах, на настоящей базе.
 *
 *   · акт сверки и журнал долгов сходятся с shops.debt, пока наличные у курьера;
 *   · закрытие расчёта вычитает проведённый возврат;
 *   · в 1С не уходят удалённые заказы и сторнированные платежи;
 *   · инвентаризация показывает ту разницу, которую проведёт;
 *   · «продано» в оборачиваемости — доставленное, а не заказанное.
 *
 * Нарочные поломки: убрать paymentCountsForDebt из акта или журнала; закрывать
 * по o.total без returnedByOrder; убрать isNull(orders.deletedAt) из очереди
 * 1С; вернуть в отчёт SUM(quantity); отдавать book = expected.
 */
let current: ServiceDb;
vi.mock("../../queries/connection", () => ({ getDb: () => current, getPool: () => null }));
vi.mock("../../lib/telegram", async (orig) => ({ ...(await orig<object>()), sendTelegram: vi.fn(async () => true), notifyTenantRole: vi.fn(async () => undefined) }));

import { OrderCloseService } from "../../services/order-close";
import { planClaimed } from "../../services/order-close-batch";
import { shopStatement } from "../../services/shop-statement";
import { debtJournal } from "../../services/debt-journal";
import { recalcShopDebt } from "../../services/shop-debt";
import { oneCSync } from "../../services/onec-sync";
import { invalidateReports } from "../../lib/report-cache";

describe.skipIf(!hasRealDb)("долги, 1С, инвентаризация и отчёты сходятся", () => {
  let db: ServiceDb;
  let s: Seeded;
  let opId = 0;
  const op = () => ({ id: opId, name: "Оператор", role: "operator" });

  beforeAll(async () => { db = await connectRealDb(); current = db; }, 180_000);
  afterAll(async () => { await closeRealDb(); });
  beforeEach(async () => {
    await truncateAll();
    s = await seed("10.000");
    await invalidateReports(s.tenantId, "test");
    const [u] = await db.insert(schema.users).values({ tenantId: s.tenantId, name: "Оператор", email: "op@test.local", passwordHash: "x", role: "operator" } as never);
    opId = Number(u.insertId);
  });

  const order = async (number: string, extra: Record<string, unknown> = {}) => {
    const [o] = await db.insert(schema.orders).values({
      tenantId: s.tenantId, orderNumber: number, shopId: s.shopId, agentId: s.agentId, courierId: s.courierId, status: "delivered", deliveryStatus: "delivered",
      paymentMethod: "cash", subtotal: "1000.00", total: "1000.00", deliveredAt: new Date(), ...extra,
    } as never);
    return Number(o.insertId);
  };
  const pay = async (orderId: number, amount: string, extra: Record<string, unknown> = {}) => {
    const [p] = await db.insert(schema.payments).values({ tenantId: s.tenantId, shopId: s.shopId, orderId, amount, type: "payment", paymentMethod: "cash", status: "paid", createdBy: s.courierId, ...extra } as never);
    return Number(p.insertId);
  };
  const giveBack = (orderId: number, amount: string, status = "completed") => db.insert(schema.returns).values({
    tenantId: s.tenantId, returnNumber: `RET-${orderId}-${status}`, orderId, shopId: s.shopId, reason: "other", status, totalAmount: amount, createdBy: opId,
  } as never);
  const debt = async () => {
    await db.transaction(async tx => { await recalcShopDebt(tx as never, s.tenantId, s.shopId); });
    return Number((await db.select({ d: schema.shops.debt }).from(schema.shops).where(eq(schema.shops.id, s.shopId)))[0].d);
  };

  it("наличные у курьера: акт и журнал называют тот же долг, что и карточка", async () => {
    const id = await order("D-1");
    await pay(id, "700.00");
    expect(await debt()).toBe(1000);

    const before = (await shopStatement(s.tenantId, s.shopId))!;
    expect(before).toMatchObject({ closing: 1000, discrepancy: 0, cashOnHands: 700 });
    expect((await debtJournal(s.tenantId)).totals).toEqual({ taken: 1000, paid: 0 });

    await OrderCloseService.close(db as never, s.tenantId, op(), { orderId: id, cashReceived: 700, acceptDebt: true });
    expect(await debt()).toBe(300);
    const after = (await shopStatement(s.tenantId, s.shopId))!;
    expect(after).toMatchObject({ closing: 300, discrepancy: 0, cashOnHands: 0 });
    expect((await debtJournal(s.tenantId)).totals).toEqual({ taken: 1000, paid: 700 });
  });

  it("закрытие вычитает проведённый возврат, а ждущий проведения — нет", async () => {
    const id = await order("R-1");
    await pay(id, "700.00");
    await giveBack(id, "300.00");
    await giveBack(id, "200.00", "pending");
    expect(await OrderCloseService.money(db as never, s.tenantId, id)).toMatchObject({ total: 1000, returned: 300, paid: 700, remainder: 0 });
    expect((await planClaimed(db as never, s.tenantId, [id])).rows[0]).toMatchObject({ reason: null, due: 700, returned: 300 });
    // Без «в долг»: остатка нет.
    expect(await OrderCloseService.close(db as never, s.tenantId, op(), { orderId: id, cashReceived: 700 })).toMatchObject({ remainder: 0, shortage: 0 });
    expect(await debt()).toBe(0);
  });

  it("возврат после полной оплаты не мешает сдать заявленное", async () => {
    const id = await order("R-2");
    await pay(id, "1000.00");
    await giveBack(id, "300.00");
    expect(await OrderCloseService.close(db as never, s.tenantId, op(), { orderId: id, cashReceived: 1000 })).toMatchObject({ remainder: 0, shortage: 0, added: 0 });
  });

  it("1С: удалённый заказ, сторно и оплата удалённого заказа в очередь не идут", async () => {
    await db.insert(schema.onecConfig).values({
      tenantId: s.tenantId, url: "http://onec.example.test/base", username: "odata", password: "x", preset: "bp_uz",
      enabled: true, intervalMinutes: 5, syncPayments: true, createdAt: new Date(Date.now() - 86_400_000),
    } as never);
    const live = await order("E-1");
    const gone = await order("E-2", { deletedAt: new Date() });
    const good = await pay(live, "100.00");
    await pay(gone, "100.00");
    const wrong = await pay(live, "50.00", { status: "reversed" });
    await pay(live, "-50.00", { reversalOf: wrong });

    expect(await oneCSync.enqueueDelivered(s.tenantId)).toEqual({ orders: 1, payments: 1 });
    expect(await countOf("onec_journal", `entity_type = 'order' AND entity_id = ${live}`)).toBe(1);
    expect(await countOf("onec_journal", `entity_type = 'payment' AND entity_id = ${good}`)).toBe(1);
  });

  it("инвентаризация показывает учёт в минуту счёта — ту разницу, что и проводит", async () => {
    const c = (await import("../../stock-count-router")).stockCountRouter.createCaller(ctxFor(db, s.tenantId, s.agentId));
    const { id } = await c.create({ warehouseId: s.warehouseId });
    // Документ завели при десяти, до счёта продали четыре: на полке шесть, расхождения нет.
    await db.update(schema.warehouseStock).set({ currentStock: "6.00", available: "6.00" } as never).where(eq(schema.warehouseStock.productId, s.productId));
    await c.setCounted({ id, productId: s.productId, counted: 6 });
    const item = (await c.get({ id })).items.find(i => i.productId === s.productId)!;
    expect(Number(item.counted) - Number(item.book), "экран показал недостачу, которой нет").toBe(0);
    expect(await c.applyCount({ id })).toMatchObject({ changed: 0, surplus: 0, shortage: 0 });
  });

  it("оборачиваемость считает доставленное", async () => {
    const id = await order("T-1");
    await db.insert(schema.orderItems).values({ orderId: id, productId: s.productId, quantity: "10.00", deliveredQuantity: "4.00", unitPrice: "100.00", subtotal: "1000.00" } as never);
    const r = (await import("../../warehouse-reports-router")).warehouseReportsRouter.createCaller(ctxFor(db, s.tenantId, s.agentId, "ceo"));
    const row = (await r.turnover({ days: 30 })).find(x => x.productId === s.productId)!;
    expect(Number(row.soldQty)).toBe(4);
  });
});
