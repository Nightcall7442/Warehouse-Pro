/**
 * Долг собрали, а связи не было.
 *
 * Телефон держит оплату у себя и отправляет, когда связь вернётся. Днём платежа
 * должен остаться день, когда магазин отдал деньги, — иначе вчерашняя касса
 * становится сегодняшней.
 *
 * И повтор. Ответ потерялся в дороге, телефон шлёт то же самое ещё раз с тем же
 * ключом. Если первая попытка погасила заказ целиком, сервер отвечал «Сумма
 * оплаты не может превышать сумму заказа» — деньги записаны, а человеку
 * сказали, что нет.
 *
 * Нарочная поломка: верни `paidAt: new Date()` в applyPartialPayment — падает
 * первая проверка; убери paidWithKey — вторая.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
let base = memoryDb(everyTable());
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));

let tenant = 910;
const ctx = () => ({
  req: new Request("http://localhost/"), resHeaders: new Headers(), db: base.db,
  user: { id: 10, tenantId: tenant, role: "agent", status: "active", name: "Рустам", email: "a@t" },
  tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const pay = async (over: object = {}) => {
  const { orderRouter } = await import("../order-router");
  return orderRouter.createCaller(ctx()).recordPartialPayment({ orderId: 1, paidAmount: "500000", method: "cash", idempotencyKey: "оплата-1", ...over });
};
const paid = () => base.rows(t.payments).map(p => ({ amount: Number(p.amount), at: new Date(`${String(p.paid_at).slice(0, 19).replace(" ", "T")}Z`) }));
const minutesFrom = (a: Date, b: Date) => Math.abs(Math.round((a.getTime() - b.getTime()) / 60_000));

beforeEach(() => {
  tenant++;
  base = memoryDb(everyTable());
  base.put(t.users, { id: 10, tenantId: tenant, name: "Рустам", role: "agent", status: "active" });
  base.put(t.shops, { id: 5, tenantId: tenant, name: "Барака", debt: "500000.00", status: "active" });
  base.put(t.orders, { id: 1, tenantId: tenant, orderNumber: "№1", shopId: 5, agentId: 10, status: "delivered", paymentMethod: "debt", subtotal: "500000.00", total: "500000.00" });
});

describe("оплата, дошедшая позже", () => {
  it("остаётся временем, когда взяли деньги", async () => {
    const taken = new Date(Date.now() - 9 * 3_600_000);
    await pay({ recordedAt: taken.toISOString() });
    expect(minutesFrom(paid()[0].at, taken)).toBeLessThanOrEqual(1);
  });

  it("часы телефона врут на месяц — записана сейчас", async () => {
    await pay({ recordedAt: new Date(Date.now() - 30 * 86_400_000).toISOString() });
    expect(minutesFrom(paid()[0].at, new Date())).toBeLessThanOrEqual(1);
  });
});

describe("повтор той же оплаты", () => {
  it("погасила остаток целиком — повтор не отказ и не второй платёж", async () => {
    expect(await pay()).toEqual({ success: true });
    expect(await pay()).toEqual({ success: true, duplicate: true });
    expect(paid()).toHaveLength(1);
  });

  it("другая оплата сверх остатка — по-прежнему отказ", async () => {
    await pay();
    await expect(pay({ idempotencyKey: "оплата-2" })).rejects.toThrow("Сумма оплаты не может превышать сумму заказа");
    expect(paid()).toHaveLength(1);
  });
});
