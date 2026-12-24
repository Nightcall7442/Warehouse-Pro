/**
 * Своя зарплата за прошлый месяц.
 *
 * Первого числа «начислено» обнулялось, а платят как раз за прошлый месяц:
 * деньги получил — сверить не с чем. Выдачи назад сервер листать умел, расчёт —
 * нет.
 *
 * Просмотр прошлого месяца — только взгляд: строку расчёта он не заводит и не
 * правит, иначе открытый экран переписывал бы закрытый месяц.
 *
 * Нарочная поломка: в kpi.salary считай период без offset — падает первая
 * проверка; верни запись при любом offset — вторая; месяц приёма бери по UTC —
 * третья.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
let mem = memoryDb(everyTable());
vi.mock("../queries/connection", () => ({ getDb: () => mem.db }));

let tenant = 940;
const salary = async (offset?: number, createdAt?: Date) => {
  const { kpiRouter } = await import("../kpi-router");
  return kpiRouter.createCaller({
    req: new Request("http://localhost/"), resHeaders: new Headers(), db: mem.db,
    user: { id: 10, tenantId: tenant, role: "agent", status: "active", name: "Рустам", email: "a@t", ...(createdAt && { createdAt }) },
    tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
  } as never).salary(offset === undefined ? undefined : { period: "month", offset });
};
const sold = (id: number, total: number, at: string) => mem.put(t.orders, {
  id, tenantId: tenant, orderNumber: `№${id}`, shopId: 1, agentId: 10, status: "delivered", paymentMethod: "cash",
  subtotal: String(total), total: String(total), createdAt: new Date(at), deliveredAt: new Date(at),
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-01T06:00:00Z"), toFake: ["Date"] });
  tenant++;
  mem = memoryDb(everyTable());
  mem.put(t.users, { id: 10, tenantId: tenant, name: "Рустам", role: "agent", status: "active" });
  mem.put(t.shops, { id: 1, tenantId: tenant, name: "Барака", status: "active", agentId: 10 });
  mem.put(t.commissions, {
    id: 1, tenantId: tenant, userId: 10, periodType: "monthly", periodStart: new Date("2026-10-01T00:00:00Z"), periodEnd: new Date("2026-10-31T00:00:00Z"),
    commissionRate: "5.00", baseSalary: "3000000.00", salesAmount: "0", commissionAmount: "0", status: "draft",
  });
  sold(1, 40_000_000, "2026-11-12T08:00:00Z");
});
afterEach(() => { vi.useRealTimers(); });

it("первого числа видно и новый месяц, и прошлый", async () => {
  expect(await salary()).toMatchObject({ period: "2026-12-01 — 2026-12-01", salesAmount: 0 });
  expect(await salary(1)).toMatchObject({ period: "2026-11-01 — 2026-11-30", salesAmount: 40_000_000, commissionAmount: 2_000_000, totalSalary: 5_000_000 });
});

it("посмотреть прошлый месяц — не завести на него расчёт", async () => {
  const rows = () => mem.rows(t.commissions).map(r => String(r.period_start).slice(0, 10)).sort();
  await salary(1);
  expect(rows()).toEqual(["2026-10-01"]);
  await salary(0);
  expect(rows()).toEqual(["2026-10-01", "2026-12-01"]);
});

it("сервер называет месяц, с которого человек работает: дальше телефон не листает", async () => {
  // 30 сентября, 22:00 по UTC — в Ташкенте уже 1 октября.
  expect(await salary(0, new Date("2026-09-30T22:00:00Z"))).toMatchObject({ firstMonth: "2026-10" });
  expect(await salary(1, new Date("2026-09-30T22:00:00Z"))).toMatchObject({ firstMonth: "2026-10", totalSalary: 5_000_000 });
  expect(await salary(0)).not.toHaveProperty("firstMonth");
});
