/**
 * «Заказы»: пачка говорит правду, «По агентам» слушает те же отборы.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Нажата плитка «Новые», в фильтрах выбран курьер — таблица менялась, а
 *     «По агентам» нет: отборов на сервере не было вовсе. Сумма агента при
 *     этом включала отменённые заказы, а итог над таблицей — нет.
 *   · Массовая смена статуса отвечала «#4821 — Failed query: update …»:
 *     номер строки базы вместо номера заказа, текст сбоя вместо причины, а на
 *     узбекском экране — по-русски. Кто отменил доставку пачкой, журнал не знал.
 *   · Передача заказов другому агенту (по нему считается зарплата) проходила
 *     без следа, принимала уволенного, трогала удалённые заказы и отвечала
 *     числом запрошенных.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

vi.mock("../services/push-service", () => ({ sendPushToUser: vi.fn(async () => {}), sendPushToRole: vi.fn(async () => {}) }));
vi.mock("../services/telegram-notify", () => ({ notifyEvent: vi.fn(async () => ({ sent: 0, queued: 0 })) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
const cache = vi.hoisted(() => ({ invalidateReports: vi.fn(async () => {}) }));
vi.mock("../lib/report-cache", async (original) => ({
  ...await original<object>(), ...cache,
  reportCached: (_t: number, _n: string, _i: unknown, _ttl: number, compute: () => unknown) => compute(),
}));

import * as t from "@db/schema";
import { describeMeta } from "@contracts/audit-text";
import { BUSY_ERROR_TEXT, INTERNAL_ERROR_TEXT } from "@contracts/error-messages";
import { refusalText } from "../lib/refusal";
import { everyTable, memoryDb } from "./helpers/memory-db";

const OPERATOR = 2, AZIZ = 10, BOBUR = 11, GONE = 12, COURIER = 20, STRANGER = 90;

let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const router = async (lang?: "uz") => (await import("../order-router")).orderRouter.createCaller({
  req: new Request("http://localhost/", { method: "POST", headers: lang ? { "x-lang": lang } : {} }), resHeaders: new Headers(), db,
  user: { id: OPERATOR, tenantId: 1, role: "operator", status: "active", name: "Оператор", email: "o@t" },
  tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
} as never);

let next = 0;
const order = (over: Record<string, unknown>) => {
  const id = ++next;
  mem.put(t.orders, {
    id, tenantId: 1, orderNumber: `№${100 + id}`, shopId: 1, agentId: AZIZ, status: "new", paymentMethod: "cash", subtotal: "100000.00", total: "100000.00",
    createdAt: new Date("2026-09-20T08:00:00Z"), ...over,
  });
  return id;
};
const journal = () => mem.rows(t.auditLog).map(r => ({
  action: r.action, actor: r.actor_id, meta: (typeof r.meta === "string" ? JSON.parse(r.meta) : r.meta ?? {}) as Record<string, unknown>,
}));

beforeEach(() => {
  next = 0;
  cache.invalidateReports.mockClear();
  mem = memoryDb(everyTable());
  db = mem.db;
  const person = (id: number, name: string, role: string, over = {}) => mem.put(t.users, { id, tenantId: 1, name, role, email: `${id}@t`, passwordHash: "x", status: "active", ...over });
  person(OPERATOR, "Оператор", "operator");
  person(AZIZ, "Азиз", "agent");
  person(BOBUR, "Бобур", "agent");
  person(GONE, "Уволенный", "agent", { status: "inactive" });
  person(COURIER, "Дилшод", "courier");
  person(STRANGER, "Чужой", "agent", { tenantId: 2 });
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "0.00", status: "active" });
  mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Main", isDefault: true, status: "active" });
});

describe("«По агентам» считает то же, что таблица", () => {
  beforeEach(() => {
    order({ status: "new", total: "100000.00" });
    order({ status: "shipped", total: "200000.00", paymentMethod: "debt", courierId: COURIER });
    order({ status: "delivered", total: "400000.00", closedAt: null, courierId: COURIER });
    order({ status: "delivered", total: "800000.00", closedAt: new Date("2026-09-21T10:00:00Z") });
    order({ status: "cancelled", total: "5000000.00" });
    order({ status: "new", total: "1000.00", agentId: BOBUR });
  });
  const of = async (input: Record<string, unknown>, agentId = AZIZ) => {
    const row = (await (await router()).agentSummary(input as never)).find(a => a.agentId === agentId);
    return { count: row?.orderCount, sum: Number(row?.totalValue) };
  };

  it("сумма — без отменённых, как итог над таблицей; отобрали отменённые — их сумма", async () => {
    expect(await of({})).toEqual({ count: 5, sum: 1_500_000 });
    expect(await of({ status: "cancelled" })).toEqual({ count: 1, sum: 5_000_000 });
    const all = await (await router()).stats({ agentIds: [AZIZ] });
    expect({ count: all.total, sum: all.totalRevenue }).toEqual({ count: 5, sum: 1_500_000 });
  });

  it("статус, оплата и курьер сужают и «По агентам»", async () => {
    expect(await of({ status: "new" })).toEqual({ count: 1, sum: 100_000 });
    expect(await of({ paymentMethod: "debt" })).toEqual({ count: 1, sum: 200_000 });
    expect(await of({ courierId: COURIER })).toEqual({ count: 2, sum: 600_000 });
    expect(await of({ status: "new", courierId: COURIER })).toEqual({ count: 0, sum: 0 });
    expect(await of({ status: "new" }, BOBUR)).toEqual({ count: 1, sum: 1000 });
  });

  it("«Ждут расчёта» — доставленные без принятых денег, хотя открыта вкладка «Активные»", async () => {
    expect(await of({ awaitingMoney: true, archived: false })).toEqual({ count: 1, sum: 400_000 });
    const table = await (await router()).list({ awaitingMoney: true, archived: false, agentId: AZIZ });
    expect(table.total).toBe(1);
  });
});

describe("отказы пачки — номер заказа и причина словами", () => {
  it("удалённый заказ назван номером, под которым он стоит в списке", async () => {
    const ok = order({}), gone = order({ deletedAt: new Date() });
    const r = await (await router()).bulkUpdateStatus({ orderIds: [ok, gone, 999], status: "processing" });
    expect(r.updated).toBe(1);
    expect(r.failed).toEqual([
      { orderId: gone, orderNumber: "№102", error: "Заказ не найден" },
      { orderId: 999, orderNumber: null, error: "Заказ не найден" },
    ]);
  });

  it("на узбекском экране — по-узбекски", async () => {
    const gone = order({ deletedAt: new Date() });
    const r = await (await router("uz")).bulkUpdateStatus({ orderIds: [gone], status: "processing" });
    expect(r.failed[0].error).toBe("Buyurtma topilmadi");
  });

  it("массовое завершение отвечает так же", async () => {
    const gone = order({ deletedAt: new Date() });
    const r = await (await router()).bulkCompleteDetailed({ entries: [{ orderId: gone, deliveredItems: [{ itemId: 1, deliveredQuantity: 1 }], paidAmount: "0" }] });
    expect(r).toMatchObject({ updated: 0, failed: [{ orderId: gone, orderNumber: "№101" }] });
    const p = await (await router()).bulkCompleteWithPayment({ orderIds: [gone] });
    expect(p.failed).toEqual([{ orderId: gone, orderNumber: "№101", error: "Заказ не найден" }]);
  });

  it("сбой базы и ошибка кода наружу не выходят, отказ по существу — как написан", () => {
    expect(refusalText(new Error("Failed query: update `orders` set `status` = ?"), "ru")).toBe(INTERNAL_ERROR_TEXT.ru);
    expect(refusalText(new TypeError("Cannot read properties of undefined"), "uz")).toBe(INTERNAL_ERROR_TEXT.uz);
    // Связь с базой пропала на минуту — это «повторите», а не «сломалось».
    expect(refusalText(Object.assign(new Error("Connection lost"), { code: "PROTOCOL_CONNECTION_LOST" }), "ru")).toBe(BUSY_ERROR_TEXT.ru);
    expect(refusalText(new TRPCError({ code: "BAD_REQUEST", message: "Заказ не найден" }), "uz")).toBe("Buyurtma topilmadi");
    expect(refusalText(new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Заказ не найден" }), "ru")).toBe(INTERNAL_ERROR_TEXT.ru);
    expect(refusalText(new Error("«Кола»: на складе 3, а в заказе 10"), "ru")).toBe("«Кола»: на складе 3, а в заказе 10");
  });

  it("откат доставки пачкой записан за тем, кто его сделал", async () => {
    const done = order({ status: "delivered", deliveredAt: new Date("2026-09-20T10:00:00Z") });
    await (await router()).bulkUpdateStatus({ orderIds: [done], status: "cancelled" });
    const rows = journal();
    expect(rows.map(r => r.action).sort()).toEqual(["order.bulk_status_change", "order.revenue_reversed"]);
    expect(rows.every(r => r.actor === OPERATOR)).toBe(true);
  });
});

describe("передача заказов другому агенту", () => {
  const ownerOf = (id: number) => mem.rows(t.orders).find(o => o.id === id)?.agent_id;

  it("удалённый не трогается, в ответе — сколько передано на самом деле", async () => {
    const a = order({}), done = order({ status: "delivered" }), gone = order({ deletedAt: new Date() });
    const r = await (await router()).bulkAssignAgent({ orderIds: [a, done, gone, 999], agentId: BOBUR });
    expect(r).toEqual({ updated: 2, skipped: 2 });
    expect([a, done, gone].map(ownerOf)).toEqual([BOBUR, BOBUR, AZIZ]);
    expect(cache.invalidateReports).toHaveBeenCalledWith(1, "order.assign");
  });

  it("в журнале — у кого были, кому отданы и какие заказы", async () => {
    const a = order({}), b = order({ agentId: BOBUR }), own = order({ agentId: COURIER });
    await (await router()).bulkAssignAgent({ orderIds: [a, b, own], agentId: BOBUR });
    expect(journal()).toEqual([{
      action: "order.agent_changed", actor: OPERATOR,
      meta: { from: "Азиз, Дилшод", to: "Бобур", orderNumbers: ["№101", "№103"], actorRole: "operator" },
    }]);
    expect(describeMeta(journal()[0].meta, "ru")).toBe("Азиз, Дилшод → Бобур · Заказы: №101, №103 · Роль: Оператор");
  });

  it("все уже его — журнал и отчёты не трогаются", async () => {
    const a = order({ agentId: BOBUR });
    expect(await (await router()).bulkAssignAgent({ orderIds: [a], agentId: BOBUR })).toEqual({ updated: 1, skipped: 0 });
    expect(journal()).toEqual([]);
    expect(cache.invalidateReports).not.toHaveBeenCalled();
  });

  it("уволенному и чужому сотруднику заказ не отдать", async () => {
    const a = order({});
    for (const agentId of [GONE, STRANGER]) {
      await expect((await router()).bulkAssignAgent({ orderIds: [a], agentId })).rejects.toMatchObject({ code: "NOT_FOUND", message: "Сотрудник не найден в вашей организации" });
    }
    expect(ownerOf(a)).toBe(AZIZ);
  });
});
