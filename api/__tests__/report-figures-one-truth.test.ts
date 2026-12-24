/**
 * Цифры отчётов: каждая — про то, чем подписана, и сходится с соседней.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * «Визиты» на графике считали весь план вместе с пропущенными и завтрашними;
 * «Чем платят» по месяцам не вычитали возвраты, а таблица рядом вычитала, и
 * способ, по которому были одни возвраты, из неё пропадал; сумма над списком
 * заказов включала отменённые; график магазина начинался с середины дня;
 * супервайзеру на главную приходила маржа, закрытая от него везде.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));

import * as t from "@db/schema";
import { forecastLine } from "@contracts/plan-forecast";
import { everyTable, memoryDb } from "./helpers/memory-db";

const NOW = new Date("2026-12-23T12:00:00Z");
let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

let tenant = 700, id = 0; // отчёты лежат в кэше процесса — у каждой проверки своя организация
const ctx = (role: string) => ({
  req: new Request("http://localhost/"), resHeaders: new Headers(), db,
  user: { id: 1, tenantId: tenant, role, status: "active", name: role, email: `${role}@t` }, tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const order = (total: number, over: Record<string, unknown> = {}) => {
  mem.put(t.orders, { id: ++id, tenantId: tenant, orderNumber: `№${id}`, shopId: 1, agentId: 10, status: "delivered", paymentMethod: "cash", subtotal: String(total), total: String(total), createdAt: new Date("2026-12-10T06:00:00Z"), deliveredAt: new Date("2026-12-10T09:00:00Z"), ...over });
  mem.put(t.orderItems, { id, orderId: id, productId: 1, quantity: "1", unitPrice: String(total), costPrice: String(total * 0.6), subtotal: String(total) });
  return id;
};
const giveBack = (orderId: number, amount: number, at: string) => {
  mem.put(t.returns, { id: ++id, tenantId: tenant, returnNumber: `В-${id}`, shopId: 1, orderId, agentId: 10, status: "completed", totalAmount: String(amount), createdAt: new Date(at), completedAt: new Date(at) });
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  tenant++; id = 100;
  mem = memoryDb(everyTable());
  db = mem.db as never;
  mem.put(t.users, { id: 10, tenantId: tenant, name: "Агент", role: "agent", status: "active" });
  mem.put(t.shops, { id: 1, tenantId: tenant, name: "Барака", status: "active", agentId: 10 });
});
afterEach(() => { vi.useRealTimers(); });

it("маржа на главной — только директору, и общий кэш её не прячет и не выдаёт", async () => {
  order(1_000_000);
  const { dashboardRouter } = await import("../dashboard-router");
  const kpis = (role: string) => dashboardRouter.createCaller(ctx(role)).kpis();
  expect(await kpis("supervisor")).toMatchObject({ grossMargin: 0, marginHidden: true });
  expect(await kpis("ceo")).toMatchObject({ grossMargin: 40, marginHidden: false });
  expect(await kpis("supervisor")).toMatchObject({ grossMargin: 0, marginHidden: true, activeAgents: 1 });
});

it("«Визиты» на графике — состоявшиеся", async () => {
  for (const [day, status] of [["2026-12-21", "visited"], ["2026-12-21", "visited"], ["2026-12-21", "skipped"], ["2026-12-22", "planned"], ["2026-12-30", "planned"]]) mem.put(t.dailyPlans, { id: ++id, tenantId: tenant, agentId: 10, shopId: 1, planDate: day, status });
  const { reportsRouter } = await import("../reports-router");
  expect((await reportsRouter.createCaller(ctx("ceo")).getVisitChart({ days: 7 })).map(r => [r.date, r.visits])).toEqual([["2026-12-21", 2]]);
});

describe("«Чем платят»", () => {
  const span = { from: "2026-11-01", to: "2026-12-31" };
  const analytics = async () => (await import("../analytics-router")).analyticsRouter.createCaller(ctx("ceo"));

  it("по месяцам — за вычетом возвратов, как в таблице рядом", async () => {
    const cash = order(1_000_000);
    order(500_000, { paymentMethod: "card" });
    giveBack(cash, 300_000, "2026-12-15T09:00:00Z");
    const api = await analytics();
    const [months, table] = await Promise.all([api.paymentMethodTrend(span), api.pnlByPaymentMethod(span)]);
    expect(months).toEqual([{ month: "2026-12", cash: 700_000, card: 500_000, transfer: 0, debt: 0 }]);
    const sum = (rows: { revenue: number }[]) => rows.reduce((s, r) => s + r.revenue, 0);
    expect(sum(table)).toBe(1_200_000);
  });

  it("способ, по которому были одни возвраты, виден минусом, а не пропадает", async () => {
    const old = order(1_000_000, { paymentMethod: "transfer", createdAt: new Date("2026-10-10T06:00:00Z"), deliveredAt: new Date("2026-10-10T09:00:00Z") });
    giveBack(old, 250_000, "2026-12-15T09:00:00Z");
    order(400_000);
    const table = await (await analytics()).pnlByPaymentMethod(span);
    expect(table.map(r => [r.paymentMethod, r.revenue, r.orderCount]).sort()).toEqual([["cash", 400_000, 1], ["transfer", -250_000, 0]]);
  });
});

it("сумма над списком заказов — без отменённых; отобраны отменённые — их сумма", async () => {
  order(1_000_000); order(700_000, { status: "cancelled" }); order(300_000, { status: "new" });
  const { orderRouter } = await import("../order-router");
  const api = orderRouter.createCaller(ctx("ceo"));
  expect(await api.stats({})).toMatchObject({ total: 3, totalRevenue: 1_300_000, cancelledCount: 1 });
  expect(await api.stats({ status: "cancelled" })).toMatchObject({ total: 1, totalRevenue: 700_000 });
});

it("график магазина: первый день — целиком, с полуночи по Ташкенту", async () => {
  // 7 дней назад — 16-е; сейчас 17:00, и утренний заказ того дня из окна выпадал.
  order(100_000, { createdAt: new Date("2026-12-15T19:30:00Z") }); // 16-е, 00:30
  order(900_000, { createdAt: new Date("2026-12-15T18:30:00Z") }); // 15-е, 23:30
  const { analyticsRouter } = await import("../analytics-router");
  const rows = await analyticsRouter.createCaller(ctx("ceo")).shopRevenueTrend({ shopId: 1, days: 7 });
  expect(rows.map(r => [r.date, Number(r.revenue)])).toEqual([["2026-12-16", 100_000]]);
});

it("прогноз не уходит ниже нуля: возвратов больше, чем продаж, — «не продано»", () => {
  expect(forecastLine(-37_000, 1_000_000, { total: 27, passed: 20, left: 7 })).toMatchObject({ fact: 0, forecast: 0, forecastPct: 0, needPerDay: Math.ceil(1_000_000 / 7) });
});
