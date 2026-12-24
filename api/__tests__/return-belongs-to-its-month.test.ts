/**
 * Возврат относится к месяцу, когда его ПРОВЕЛИ.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Своей даты у проведения не было, и вместо неё брали день, когда возврат
 * оформили. Ноябрь закрыт с выручкой 1 000 000, 23 декабря провели ноябрьскую
 * заявку — и в ноябре стало 600 000: поплыли норма, показатели и комиссия
 * закрытого месяца, а акт сверки за ноябрь перестал сходиться с выданным.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/push-service", () => ({ sendPushToUser: vi.fn(async () => {}), sendPushToRole: vi.fn(async () => {}) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));

import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const NOVEMBER = ["2026-11-01", "2026-11-30"] as const, DECEMBER = ["2026-12-01", "2026-12-31"] as const;
const FILED = new Date("2026-11-28T09:00:00Z");
let tenant = 500; // свод по причинам лежит в кэше процесса — у каждой проверки своя организация

const back = (over: Record<string, unknown> = {}) => mem.put(t.returns, {
  id: 7, tenantId: tenant, returnNumber: "В-7", shopId: 1, orderId: 1, agentId: 10, status: "completed", reason: "other", totalAmount: "400000", createdAt: FILED, ...over,
});
const returned = async ([from, to]: readonly [string, string]) => {
  const { returnsInPeriod } = await import("../services/revenue-returns");
  return (await returnsInPeriod(db, tenant, from, to)).map(r => [r.day, r.month, r.amount]);
};

beforeEach(() => {
  tenant++;
  mem = memoryDb(everyTable());
  db = mem.db as never;
  mem.put(t.users, { id: 2, tenantId: tenant, name: "Оператор", role: "operator", status: "active" });
  mem.put(t.users, { id: 10, tenantId: tenant, name: "Агент", role: "agent", status: "active" });
  mem.put(t.shops, { id: 1, tenantId: tenant, name: "Барака", debt: "1000000.00", status: "active", agentId: 10 });
  mem.put(t.products, { id: 1, tenantId: tenant, code: "P1", name: "Кола", unitPrice: "100000", costPrice: "1", status: "active" });
  mem.put(t.orders, { id: 1, tenantId: tenant, orderNumber: "№1", shopId: 1, agentId: 10, status: "delivered", paymentMethod: "debt", total: "1000000", createdAt: new Date("2026-11-20T09:00:00Z"), deliveredAt: new Date("2026-11-21T09:00:00Z") });
  mem.put(t.orderItems, { id: 1, orderId: 1, productId: 1, quantity: "10", unitPrice: "100000", subtotal: "1000000" });
  mem.put(t.returnItems, { id: 1, returnId: 7, productId: 1, quantity: "4", unitPrice: "100000", subtotal: "400000" });
  mem.put(t.warehouses, { id: 1, tenantId: tenant, name: "Main", isDefault: true, status: "active" });
});

describe("заявка ноября, проведённая в декабре", () => {
  beforeEach(() => back({ completedAt: new Date("2026-12-22T20:30:00Z") })); // 23-е, 01:30 по Ташкенту

  it("закрытый ноябрь не меняется, вычет — в декабре", async () => {
    expect(await returned(NOVEMBER)).toEqual([]);
    expect(await returned(DECEMBER)).toEqual([["2026-12-23", "2026-12", 400_000]]);
  });

  it("комиссия по товарам — так же", async () => {
    const { salesByProduct } = await import("../services/commission-base");
    const month = async (from: string, to: string) => (await salesByProduct(db, tenant, 10, new Date(from), new Date(to), 1_000_000)).get(1);
    expect(await month("2026-10-31T19:00:00Z", "2026-11-30T18:59:59Z")).toBe(1_000_000);
    expect(await month("2026-11-30T19:00:00Z", "2026-12-31T18:59:59Z")).toBeUndefined();
  });

  it("темп продаж товара — тоже", async () => {
    const { returnedQtyByProduct } = await import("../services/revenue-returns");
    const qty = async (from: string, to: string) => (await returnedQtyByProduct(db, tenant, new Date(from), new Date(to), [1])).get(1);
    expect(await qty("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")).toBeUndefined();
    expect(await qty("2026-12-01T00:00:00Z", "2027-01-01T00:00:00Z")).toBe(4);
  });

  it("акт сверки за ноябрь прежний, в декабре — строка возврата днём проведения", async () => {
    const { shopStatement, statementBounds } = await import("../services/shop-statement");
    const act = async ([from, to]: readonly [string, string]) => {
      const b = statementBounds(from, to);
      const s = await shopStatement(tenant, 1, b.from, b.to);
      return { closing: s!.closing, returns: s!.rows.filter(r => r.kind === "return").map(r => r.date.toISOString()) };
    };
    expect(await act(NOVEMBER)).toEqual({ closing: 1_000_000, returns: [] });
    expect(await act(DECEMBER)).toEqual({ closing: 600_000, returns: ["2026-12-22T20:30:00.000Z"] });
  });

  it("журнал долгов — тоже", async () => {
    const { debtJournal } = await import("../services/debt-journal");
    const { statementBounds } = await import("../services/shop-statement");
    const journal = async (month: readonly [string, string]) => (await debtJournal(tenant, { ...statementBounds(...month), kind: "return" })).rows.map(r => new Date(r.date).toISOString());
    expect(await journal(NOVEMBER)).toEqual([]);
    expect(await journal(DECEMBER)).toEqual(["2026-12-22T20:30:00.000Z"]);
  });
});

it("проведённый до появления даты остаётся в своём месяце: закрытое задним числом не переписывается", async () => {
  back({ completedAt: null });
  expect(await returned(NOVEMBER)).toEqual([["2026-11-28", "2026-11", 400_000]]);
  expect(await returned(DECEMBER)).toEqual([]);
});

it("проведение пишет дату, одобрение — нет", async () => {
  back({ status: "pending" });
  const { returnsRouter } = await import("../returns-router");
  const office = returnsRouter.createCaller({
    req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db,
    user: { id: 2, tenantId: tenant, role: "operator", status: "active", name: "Оператор", email: "o@t" }, tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
  } as never);
  await office.updateStatus({ id: 7, status: "approved" });
  expect(mem.rows(t.returns)[0].completed_at).toBeNull();
  await office.updateStatus({ id: 7, status: "completed", disposition: "write_off" });
  expect(Date.now() - new Date(`${String(mem.rows(t.returns)[0].completed_at).slice(0, 19).replace(" ", "T")}Z`).getTime()).toBeLessThan(60_000);
  expect((await office.getById({ id: 7 }))!.completedAt).toBeInstanceOf(Date);
});
