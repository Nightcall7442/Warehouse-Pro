/**
 * Заказ, оформленный без связи.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Агент записал заказ вечером в подвале без сети, телефон отправил его
 *     утром — и заказ становился завтрашним. Визит в тот вечер оставался «без
 *     заказа», а вчерашняя продажа — сегодняшней.
 *   · Ответ на первую отправку потерялся, офис тем временем убрал магазин в
 *     архив — повтор получал отказ, хотя заказ давно создан. Телефон показывал
 *     его отклонённым, агент оформлял второй.
 *   · Повтор возвращал один номер: ни итоговой суммы, ни «ждёт офиса» агент
 *     уже не узнавал.
 *   · Скидка ровно на разрешённом пороге уходила на утверждение: 7% приходят с
 *     телефона как 7.000000000000001.
 *   · Сканер находил снятый с продажи товар со старой ценой вместо его замены.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/push-service", () => ({ sendPushToUser: vi.fn(async () => {}), sendPushToRole: vi.fn(async () => {}) }));
vi.mock("../services/telegram-notify", () => ({ notifyEvent: vi.fn(async () => ({ sent: 0, queued: 0 })) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
const room = vi.hoisted(() => ({ allowed: true }));
vi.mock("../lib/plan-limits", () => ({ monthlyOrderRoom: async () => ({ allowed: room.allowed, current: 50, limit: 50 }), effectivePlan: (p: string) => p }));

import { businessDay } from "@contracts/business-time";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

const AGENT = 10, OPERATOR = 2, KEY = "7b0c1e8e-6e0f-4a7e-9a52-0d1f4c0c9a11";

let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const as = (id: number, role: string) => ({
  req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db,
  user: { id, tenantId: 1, role, status: "active", name: "Агент", email: "x@t" }, tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const router = async (id = AGENT, role = "agent") => (await import("../order-router")).orderRouter.createCaller(as(id, role));
const send = async (over: Record<string, unknown> = {}) => (await router()).create({ shopId: 1, items: [{ productId: 1, quantity: 2 }], idempotencyKey: KEY, ...over } as never);
const inDb = (at: Date) => at.toISOString().slice(0, 19).replace("T", " ");
const hoursAgo = (n: number) => new Date(Math.floor(Date.now() / 1000) * 1000 - n * 3_600_000);
const saved = () => mem.rows(t.orders).map(o => ({ ...o, created_at: String(o.created_at).slice(0, 19), received_at: o.received_at && String(o.received_at).slice(0, 19) }));

beforeEach(() => {
  room.allowed = true;
  mem = memoryDb(everyTable());
  db = mem.db;
  for (const [id, name, role] of [[1, "Директор", "ceo"], [OPERATOR, "Оператор", "operator"], [AGENT, "Агент", "agent"]] as const) mem.put(t.users, { id, tenantId: 1, name, role, status: "active" });
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "0.00", status: "active" });
  mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Main", isDefault: true, status: "active" });
  mem.put(t.products, { id: 1, tenantId: 1, code: "P1", name: "Кола", unitPrice: "50000.00", costPrice: "30000.00", status: "active", barcode: "111" });
  mem.put(t.warehouseStock, { id: 1, tenantId: 1, warehouseId: 1, productId: 1, currentStock: "100.00", reserved: "0.00", available: "100.00" });
  mem.put(t.settings, { id: 1, tenantId: 1, maxFieldDiscountPct: "7.00", currencySymbol: "сум", symbolPosition: "after" });
});

describe("дата заказа", () => {
  it("вечерний заказ, отправленный утром, остаётся вечерним, а когда дошёл — записано рядом", async () => {
    const taken = hoursAgo(13);
    await send({ recordedAt: taken.toISOString() });
    expect(saved()).toMatchObject([{ created_at: inDb(taken) }]);
    expect(Date.now() - new Date(`${String(saved()[0].received_at).replace(" ", "T")}Z`).getTime()).toBeLessThan(60_000);
  });

  it("отправлен сразу — отметки «дошёл позже» нет", async () => {
    await send();
    await send({ idempotencyKey: undefined, recordedAt: new Date(Date.now() - 30_000).toISOString() });
    expect(saved().map(o => o.received_at)).toEqual([null, null]);
  });

  it("часы телефона врут на месяц — берётся время сервера", async () => {
    await send({ recordedAt: hoursAgo(24 * 30).toISOString() });
    expect(saved()[0]).toMatchObject({ received_at: null });
    expect(String(saved()[0].created_at).slice(0, 13)).toBe(inDb(new Date()).slice(0, 13));
  });

  it("визит того вечера — с заказом", async () => {
    const taken = hoursAgo(30);
    mem.put(t.dailyPlans, { id: 5, tenantId: 1, agentId: AGENT, shopId: 1, status: "visited", planDate: businessDay(taken) });
    await send({ recordedAt: taken.toISOString() });
    const { visitHasOrderSql } = await import("../services/no-order-visits");
    const [row] = await (db as { select: (f: object) => { from: (x: unknown) => Promise<{ has: number }[]> } }).select({ has: visitHasOrderSql("daily_plans") }).from(t.dailyPlans);
    expect(Number(row.has)).toBe(1);
  });

  it("в списке офиса новый заказ сверху, хотя дата у него вчерашняя", async () => {
    mem.put(t.orders, { id: 70, tenantId: 1, orderNumber: "№70", shopId: 1, agentId: AGENT, status: "new", createdAt: hoursAgo(2) });
    await send({ recordedAt: hoursAgo(13).toISOString() });
    const { data } = await (await router(OPERATOR, "operator")).list({});
    expect(data.map(o => o.id)).toEqual([71, 70]);
    expect(data[0].receivedAt).toBeInstanceOf(Date);
    expect(data[1].receivedAt).toBeNull();
  });

  it("офису сказано, что заказ оформлен раньше", async () => {
    await send({ recordedAt: hoursAgo(13).toISOString() });
    await vi.waitFor(() => expect(mem.rows(t.notifications).length).toBeGreaterThan(0));
    expect(String(mem.rows(t.notifications)[0].message)).toMatch(/^Барака — 100\s000 сум · оформлен \d\d\.\d\d, \d\d:\d\d без связи$/);
  });

  it("вернули из архива в работу — отметка прошлого круга стёрта", async () => {
    mem.put(t.orders, { id: 5, tenantId: 1, orderNumber: "№5", shopId: 1, agentId: AGENT, status: "cancelled", createdAt: hoursAgo(50), receivedAt: hoursAgo(40) });
    const { dateSecondLife } = await import("../services/order-reopen");
    await dateSecondLife(db, 1, 5);
    expect(saved()[0].received_at).toBeNull();
  });
});

describe("повтор отправки", () => {
  it("магазин уже в архиве — телефон получает тот же заказ, а не отказ", async () => {
    const first = await send();
    await (db as { update: (x: unknown) => { set: (v: object) => Promise<unknown> } }).update(t.shops).set({ status: "inactive" });
    expect(await send()).toMatchObject({ id: first.id, orderNumber: first.orderNumber, idempotent: true });
    expect(mem.rows(t.orders)).toHaveLength(1);
    await expect(send({ idempotencyKey: undefined }), "новый заказ архивному магазину").rejects.toThrow("в архиве");
  });

  it("предел тарифа исчерпан этим же заказом — повтор не отказывают", async () => {
    const first = await send();
    room.allowed = false;
    expect(await send()).toMatchObject({ id: first.id, idempotent: true });
    await expect(send({ idempotencyKey: undefined })).rejects.toThrow("Достигнут предел тарифа");
  });

  it("повтор говорит то же, что сказал бы первый ответ: сумму и «ждёт офиса»", async () => {
    await send({ discount: 10 });
    expect(await send({ discount: 10 })).toMatchObject({ total: 90000, held: true, holdReason: "Скидка 10% выше порога 7% для полевых сотрудников", idempotent: true });
  });
});

describe("повтор, а прошлый заказ офис уже убрал", () => {
  /*
    Ответ потерялся, офис тем временем заказ отменил — например, приняв за
    двойной. Повтор получал «создан»: магазин оставался без товара, и не знал
    об этом никто. Второй заказ сервер сам не заводит: очередь приложения
    повторяет без человека, и отменённое воскресало бы само.
  */
  type Edit = { update: (x: unknown) => { set: (v: object) => Promise<unknown> } };

  it.each([
    ["отменён", { status: "cancelled" }],
    ["удалён", { deletedAt: new Date() }],
  ])("%s — так и сказано, нового заказа нет", async (_what, change) => {
    const first = await send();
    expect(first).toMatchObject({ cancelled: false });
    expect(await send(), "живой заказ назван отменённым").toMatchObject({ idempotent: true, cancelled: false });
    await (db as Edit).update(t.orders).set(change);
    expect(await send()).toMatchObject({ id: first.id, orderNumber: first.orderNumber, idempotent: true, held: false, cancelled: true });
    expect(mem.rows(t.orders)).toHaveLength(1);
  });
});

describe("порог скидки", () => {
  it.each([7, 7.000000000000001, "7.00"])("ровно порог (%s) — заказ идёт в работу", async (discount) => {
    expect(await send({ discount })).toMatchObject({ held: false });
  });

  it("чуть выше порога — ждёт офиса, и процент записан по-человечески", async () => {
    expect(await send({ discount: 7.01 + 1e-12 })).toMatchObject({ held: true, holdReason: "Скидка 7.01% выше порога 7% для полевых сотрудников" });
  });
});

describe("сканер", () => {
  it("находит замену, а не снятый с продажи товар с тем же штрихкодом", async () => {
    const { ProductService } = await import("../services/ProductService");
    await (db as { update: (x: unknown) => { set: (v: object) => Promise<unknown> } }).update(t.products).set({ status: "inactive" });
    expect(await ProductService.searchByBarcode(db, 1, "111")).toBeNull();
    mem.put(t.products, { id: 2, tenantId: 1, code: "P2", name: "Кола новая", unitPrice: "60000.00", costPrice: "1.00", status: "active", barcode: "111" });
    expect(await ProductService.searchByBarcode(db, 1, "111")).toMatchObject({ id: 2, unitPrice: "60000.00" });
  });

  it("ноль впереди не мешает: iPhone его отбрасывает, таблица теряет при импорте", async () => {
    const { ProductService } = await import("../services/ProductService");
    const put = (id: number, barcode: string) => mem.put(t.products, { id, tenantId: 1, code: `P${id}`, name: `Товар ${id}`, unitPrice: "1.00", costPrice: "1.00", status: "active", barcode });
    const found = async (code: string) => (await ProductService.searchByBarcode(db, 1, code))?.id ?? null;
    put(20, "0012000001291");
    expect(await found("012000001291")).toBe(20);
    expect(await found("12000001291")).toBe(20);
    // Записан ровно так, как прочитан, — он, а не более новая карточка с нулями.
    put(21, "012000001291");
    expect(await found("012000001291")).toBe(21);
    expect(await found("0012000001291")).toBe(20);
    // Свои короткие коды — разные товары.
    put(22, "001");
    expect(await found("01")).toBeNull();
    expect(await found(" 001 ")).toBe(22);
  });
});
