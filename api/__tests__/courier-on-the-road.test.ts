/**
 * Пока заказ в дороге: что видит и что узнаёт курьер.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Отменённый и возвращённый заказ оставался у курьера в «Доставках», а у
 *     директора — в «ещё в пути»: отмена не трогает delivery_status, а список
 *     смотрел только на него.
 *   · О снятом заказе курьеру не говорили — он вёз товар в магазин, который
 *     уже ничего не ждёт. И рейс из двадцати заказов назначался молча.
 *   · «Не довёз» снимает курьера с заказа, поэтому «Сорвано» в его показателях
 *     всегда было нулём, «Успешно» — сотней, а причина терялась.
 *   · «Наличные» курьера складывали и карту, и переводы.
 *   · Обещанный час, просьбу агента («вход со двора») и способ оплаты курьер
 *     узнавал звонком: в списке их не было.
 *
 * Чем доставка закончилась — delivery-news.test.ts. Запросы настоящие — см.
 * helpers/memory-db.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = vi.fn(async (..._: unknown[]) => {});
const telegram = vi.fn(async (..._: unknown[]) => ({ sent: 1, queued: 0 }));
vi.mock("../services/push-service", () => ({ sendPushToUser: (...a: unknown[]) => pushed(...a) }));
vi.mock("../services/telegram-notify", () => ({ notifyEvent: (...a: unknown[]) => telegram(...a) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));

import { eq } from "drizzle-orm";
import * as t from "@db/schema";
import { memoryDb } from "./helpers/memory-db";
import { cancel, deleteOrder, updateStatus } from "../services/order-status";
import { markFailed } from "../services/courier-delivery";
import { calculateCourierStats, getCourierDaily, getCourierList } from "../services/kpi";

const CEO = 1, OPERATOR = 2, AGENT = 10, ALI = 100, VALI = 101;
const TABLES = [
  t.orders, t.orderItems, t.products, t.payments, t.users, t.shops, t.settings, t.returns, t.returnItems, t.notifications,
  t.warehouses, t.warehouseStock, t.stockMovements, t.orderAdjustments, t.orderComments, t.deliveryFailures, t.auditLog, t.priceLists,
  t.territories, t.loadingLists, t.loadingListOrders, t.debtReminders, t.vanSettlements,
];

type Db = ReturnType<typeof import("../queries/connection").getDb>;
let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const order = (id: number, over: Record<string, unknown> = {}) => mem.put(t.orders, {
  id, tenantId: 1, orderNumber: `ORD-${id}`, shopId: 1, agentId: AGENT, courierId: ALI, warehouseId: 1, status: "new",
  deliveryStatus: "out_for_delivery", paymentMethod: "cash", total: "100000.00", subtotal: "100000.00", discount: "0.00", createdAt: minutesAgo(60 + id), ...over,
});
const told = (userId: number) => mem.rows(t.notifications).filter(n => n.user_id === userId);
const as = (id: number, role: string) => ({
  req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db,
  user: { id, tenantId: 1, role, status: "active", name: "#", email: "x@t" }, tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;

beforeEach(() => {
  pushed.mockClear(); telegram.mockClear();
  mem = memoryDb(TABLES as never);
  db = mem.db;
  for (const [id, name, role] of [[CEO, "Директор", "ceo"], [OPERATOR, "Оператор", "operator"], [AGENT, "Агент", "agent"], [ALI, "Али", "courier"], [VALI, "Вали", "courier"]] as const) {
    mem.put(t.users, { id, tenantId: 1, name, role, status: "active" });
  }
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "0.00", status: "active" });
  mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Main", isDefault: true, status: "active" });
});

describe("список «Доставки»", () => {
  const list = async (id: number, role: string, input?: { withItems?: boolean }) =>
    (await (await import("../courier-router")).courierRouter.createCaller(as(id, role)).listMyDeliveries(input));

  it("курьеру — только то, что ещё везут", async () => {
    order(1);
    order(2, { deliveryStatus: "assigned", status: "shipped" });
    order(3, { status: "cancelled" });
    order(4, { status: "returned", deliveryStatus: "assigned" });
    order(5, { deletedAt: minutesAgo(1) });
    order(6, { courierId: VALI });
    expect((await list(ALI, "courier")).map(o => o.id)).toEqual([1, 2]);
  });

  it("офису — все, кто едет, с именем курьера", async () => {
    order(1);
    order(2, { deliveryStatus: "assigned", courierId: VALI });
    order(3, { status: "cancelled" });
    expect((await list(OPERATOR, "operator")).map(o => [o.id, o.deliveryStatus, o.courierName])).toEqual([[1, "out_for_delivery", "Али"], [2, "assigned", "Вали"]]);
  });

  it("самый давний заказ не выпадает за край списка", async () => {
    for (let id = 1; id <= 60; id++) order(id);
    expect((await list(ALI, "courier")).map(o => o.id)).toContain(60);
  });

  it("сколько уже заплачено — только по этому заказу и только деньгами", async () => {
    order(1); order(2);
    const pay = (id: number, over: Record<string, unknown>) => mem.put(t.payments, { id, tenantId: 1, shopId: 1, orderId: 1, amount: "20000.00", type: "payment", createdBy: OPERATOR, ...over });
    pay(1, {}); pay(2, { amount: "15000.50" });
    pay(3, { orderId: 2, amount: "7000.00", type: "debt" });
    pay(4, { orderId: null, amount: "9000.00" });
    pay(5, { tenantId: 2, amount: "1000.00" });
    expect((await list(ALI, "courier")).map(o => [o.id, Number(o.paidTotal)])).toEqual([[1, 35000.5], [2, 0]]);
  });

  it("отсрочка: своя у магазина, иначе — общая по организации, иначе — 14 дней", async () => {
    order(1);
    const grace = async () => (await list(ALI, "courier"))[0].graceDays;
    expect(await grace()).toBe(14);
    mem.put(t.settings, { id: 2, tenantId: 2, overdueGraceDays: 60 });
    mem.put(t.settings, { id: 1, tenantId: 1, overdueGraceDays: 7 });
    expect(await grace()).toBe(7);
    await (mem.db as Db).update(t.shops).set({ paymentGraceDays: 30 }).where(eq(t.shops.id, 1));
    expect(await grace()).toBe(30);
  });

  it("состав — курьеру и только по просьбе", async () => {
    order(1); order(2);
    mem.put(t.products, { id: 7, tenantId: 1, name: "Сахар", code: "S", unit: "kg", unitPrice: "11000.00", costPrice: "9000.00", status: "active" });
    mem.put(t.orderItems, { id: 71, orderId: 1, productId: 7, quantity: "2.50", unitPrice: "11000.00", subtotal: "27500.00" });
    const [first, second] = await list(ALI, "courier", { withItems: true });
    expect(first).toMatchObject({ id: 1, items: [{ id: 71, productId: 7, productName: "Сахар", unit: "kg", unitPrice: "11000.00" }] });
    expect(second).toMatchObject({ id: 2, items: [] });
    // Закупочной цены курьеру не показывают.
    expect(JSON.stringify(first)).not.toContain("9000");
    expect((await list(ALI, "courier"))[0]).not.toHaveProperty("items");
    expect((await list(OPERATOR, "operator", { withItems: true }))[0]).not.toHaveProperty("items");
  });

  it("что обещали магазину и что просили передать", async () => {
    const promised = new Date("2026-12-24T11:00:00.000Z");
    order(1, { promisedDeliveryAt: promised, paymentMethod: "transfer", notes: "Вход со двора" });
    order(2);
    const [first, second] = await list(ALI, "courier");
    expect(first).toMatchObject({ shopId: 1, promisedDeliveryAt: promised, paymentMethod: "transfer", notes: "Вход со двора" });
    expect(second).toMatchObject({ shopId: 1, promisedDeliveryAt: null, paymentMethod: "cash", notes: null });
  });

  it("снимки магазина и товара — ссылкой: содержимое весит сотни килобайт", async () => {
    const photo = `data:image/jpeg;base64,${"A".repeat(2000)}`;
    await (mem.db as Db).update(t.shops).set({ photoUrl: photo }).where(eq(t.shops.id, 1));
    order(1);
    const goods = (id: number, over: object) => {
      mem.put(t.products, { id, tenantId: 1, name: `Товар ${id}`, code: `T${id}`, unit: "kg", unitPrice: "1.00", ...over });
      mem.put(t.orderItems, { id, orderId: 1, productId: id, quantity: "1.00", unitPrice: "1.00", subtotal: "1.00" });
    };
    goods(7, { photoUrl: photo }); goods(8, { photoUrl: "https://cdn.example.com/8.jpg" }); goods(9, {});
    const [row] = await list(ALI, "courier", { withItems: true });
    expect(row.shopPhotoUrl).toMatch(/^\/api\/photos\/shop\/1\?v=\d/);
    const [stored, foreign, none] = (row as unknown as { items: { photoUrl: string | null }[] }).items.map(i => i.photoUrl);
    expect(stored).toMatch(/^\/api\/photos\/product\/7\?v=\d/);
    expect([foreign, none]).toEqual(["https://cdn.example.com/8.jpg", null]);
    expect(JSON.stringify(row).length).toBeLessThan(2000);
  });

  it("магазин и товар чужой организации в список не попадают", async () => {
    mem.put(t.shops, { id: 9, tenantId: 2, name: "Чужой магазин", photoUrl: "https://cdn.example.com/shop.jpg", debt: "0.00", status: "active" });
    mem.put(t.products, { id: 9, tenantId: 2, name: "Чужой товар", code: "X", unit: "kg", unitPrice: "1.00", photoUrl: "https://cdn.example.com/9.jpg" });
    order(1, { shopId: 9 });
    mem.put(t.orderItems, { id: 9, orderId: 1, productId: 9, quantity: "1.00", unitPrice: "1.00", subtotal: "1.00" });
    order(2, { tenantId: 2, notes: "Чужая просьба" });
    const rows = await list(ALI, "courier", { withItems: true });
    expect(rows).toMatchObject([{ id: 1, shopName: null, shopPhotoUrl: null, items: [] }]);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toMatch(/Чуж|cdn\.example/);
  });
});

describe("заказ сняли с дороги", () => {
  const off = { ru: "магазин его не ждёт", link: "/deliveries" };

  it("отменил офис — курьеру «не везите», в приложение, на экран и в Telegram", async () => {
    order(1);
    await cancel(db, 1, 1, { userId: OPERATOR, userRole: "operator" });
    expect(told(ALI)).toMatchObject([{ title: "Не везите заказ ORD-1", link: off.link }]);
    expect(String(told(ALI)[0].message)).toBe(`Заказ отменён — ${off.ru}`);
    expect(told(ALI)[0].title_uz).toBe("ORD-1 buyurtmasini olib bormang");
    await vi.waitFor(() => expect(telegram).toHaveBeenCalledTimes(1));
    expect(pushed).toHaveBeenCalledWith(ALI, expect.objectContaining({ title: "Не везите заказ ORD-1", data: { type: "delivery" } }));
    expect(telegram).toHaveBeenCalledWith(expect.objectContaining({ onlyUserId: ALI, event: "delivery.assigned" }));
  });

  it("сменили статус на «отменён» и удалили — тоже", async () => {
    order(1); order(2);
    await updateStatus(db, 1, 1, "cancelled", { id: OPERATOR, role: "operator" });
    await deleteOrder(db, 1, 2, { id: OPERATOR, role: "operator" } as never);
    expect(told(ALI).map(n => n.message)).toEqual([`Заказ отменён — ${off.ru}`, `Заказ удалён — ${off.ru}`]);
  });

  it("заказ без курьера и заказ, который не едет, — молча", async () => {
    order(1, { courierId: null, deliveryStatus: "not_assigned" });
    order(2, { deliveryStatus: "failed", courierId: null });
    await cancel(db, 1, 1, { userId: OPERATOR, userRole: "operator" });
    await cancel(db, 1, 2, { userId: OPERATOR, userRole: "operator" });
    expect(mem.rows(t.notifications)).toEqual([]);
  });

  it("отменённый раньше заказ удалили — второй раз не говорят", async () => {
    order(1, { status: "cancelled" });
    await deleteOrder(db, 1, 1, { id: OPERATOR, role: "operator" } as never);
    expect(told(ALI)).toEqual([]);
  });

  it("офис отметил «доставлен» — это не отмена", async () => {
    order(1);
    await updateStatus(db, 1, 1, "delivered", { id: OPERATOR, role: "operator" });
    expect(told(ALI)).toEqual([]);
  });
});

describe("рейс назначили одним действием", () => {
  const assign = async (orderIds: number[], courierId: number) => (await import("../order-router")).orderRouter.createCaller(as(OPERATOR, "operator")).bulkAssignCourier({ orderIds, courierId });

  it("одно сообщение на рейс, и считаются только новые для него заказы", async () => {
    order(1, { courierId: null, deliveryStatus: "not_assigned" });
    order(2, { courierId: null, deliveryStatus: "not_assigned" });
    order(3, { deliveryStatus: "assigned" }); // уже у Али
    await expect(assign([1, 2, 3], ALI)).resolves.toEqual({ updated: 3, skipped: 0 });
    expect(told(ALI)).toMatchObject([{ title: "Вам назначены доставки", message: "Новых заказов: 2", message_uz: "Yangi buyurtmalar: 2", link: "/deliveries" }]);
  });

  it("у прежнего курьера заказы забрали — он узнаёт, какие", async () => {
    order(1); order(2);
    await assign([1, 2], VALI);
    expect(told(ALI)).toMatchObject([{ title: "Заказ передан другому курьеру", message: "Не везите: ORD-1, ORD-2" }]);
    expect(told(VALI)).toMatchObject([{ message: "Новых заказов: 2" }]);
  });

  it("ни один не назначился — и сообщать не о чем", async () => {
    order(1, { status: "delivered", courierId: null });
    await assign([1], ALI);
    expect(mem.rows(t.notifications)).toEqual([]);
  });

  it("погрузочный лист — то же самое", async () => {
    order(1, { courierId: null, deliveryStatus: "not_assigned" });
    mem.put(t.loadingLists, { id: 5, tenantId: 1, listNumber: "LL-5" });
    mem.put(t.loadingListOrders, { listId: 5, orderId: 1 });
    const { LoadingListService } = await import("../services/loading-list");
    await LoadingListService.assignCourierToList(db, 1, 5, ALI);
    expect(told(ALI)).toMatchObject([{ message: "Новых заказов: 1" }]);
  });
});

describe("не довёз", () => {
  const from = new Date(Date.now() - 86_400_000 * 3), to = new Date(Date.now() + 3_600_000);

  it("срыв остаётся за курьером, хотя с заказа он снят", async () => {
    order(1);
    order(2, { status: "delivered", deliveryStatus: "delivered", deliveredAt: minutesAgo(30) });
    await markFailed(db, 1, ALI, { orderId: 1, reason: "магазин закрыт", recordedAt: minutesAgo(90).toISOString() });
    expect(mem.rows(t.orders)[0]).toMatchObject({ courier_id: null, delivery_status: "failed", status: "new" });
    expect(mem.rows(t.deliveryFailures)).toMatchObject([{ tenant_id: 1, order_id: 1, courier_id: ALI, reason: "магазин закрыт" }]);
    expect(String(mem.rows(t.deliveryFailures)[0].failed_at).slice(0, 16)).toBe(minutesAgo(90).toISOString().slice(0, 16).replace("T", " "));

    expect(await calculateCourierStats(db, ALI, 1, from, to)).toMatchObject({ delivered: 1, failed: 1, successRate: 50 });
    const list = await getCourierList(db, 1, from, to);
    expect(list.find(c => c.courierId === ALI)).toMatchObject({ delivered: 1, failed: 1, successRate: 50 });
    expect(list.find(c => c.courierId === VALI)).toMatchObject({ delivered: 0, failed: 0 });
  });

  it("день, в который всё сорвалось, на графике есть", async () => {
    order(1);
    await markFailed(db, 1, ALI, { orderId: 1 });
    const days = await getCourierDaily(db, ALI, 1, from, to);
    expect(days.map(d => [d.delivered, d.failed])).toEqual([[0, 1]]);
  });

  it("два курьера по очереди не довезли один заказ — у каждого свой срыв", async () => {
    order(1);
    await markFailed(db, 1, ALI, { orderId: 1, reason: "закрыто" });
    await (db as { update: (x: unknown) => { set: (v: object) => Promise<unknown> } }).update(t.orders).set({ courierId: VALI, deliveryStatus: "out_for_delivery" });
    await markFailed(db, 1, VALI, { orderId: 1, reason: "отказ" });
    const list = await getCourierList(db, 1, from, to);
    expect(list.map(c => [c.courierId, c.failed]).sort()).toEqual([[ALI, 1], [VALI, 1]]);
    const { getById } = await import("../services/order-read");
    const card = await getById(db, 1, 1, { userId: CEO, userRole: "ceo" });
    expect(card?.deliveryFailures.map(f => [f.courierName, f.reason]).sort()).toEqual([["Али", "закрыто"], ["Вали", "отказ"]]);
  });

  it("чужой организации срывы не видны", async () => {
    mem.put(t.deliveryFailures, { id: 1, tenantId: 2, orderId: 1, courierId: ALI, failedAt: minutesAgo(5) });
    expect(await calculateCourierStats(db, ALI, 1, from, to)).toMatchObject({ failed: 0 });
  });

  it("бот: у курьера срыв с причиной, у офиса — в строке курьера", async () => {
    order(1);
    await markFailed(db, 1, ALI, { orderId: 1, reason: "магазин закрыт" });
    const { answerDeliveries } = await import("../telegram/answers");
    const mine = await answerDeliveries({ tenantId: 1, lang: "ru", currency: "UZS", courierId: ALI } as never);
    expect(mine.text).toContain("❌ <b>ORD-1</b> · Барака — магазин закрыт");
    const office = await answerDeliveries({ tenantId: 1, lang: "ru", currency: "UZS" } as never);
    expect(office.text).toMatch(/Али<\/b> — ✅ 0 · 📦 0 · ❌ 1/);
  });
});

describe("наличные курьера", () => {
  it("карта и перевод — не наличные", async () => {
    order(2, { status: "delivered", deliveryStatus: "delivered", deliveredAt: minutesAgo(30) });
    for (const [id, method, amount] of [[1, "cash", "70000.00"], [2, "card", "20000.00"], [3, "transfer", "10000.00"]] as const) {
      mem.put(t.payments, { id, tenantId: 1, shopId: 1, orderId: 2, type: "payment", amount, paymentMethod: method, status: "paid", createdBy: ALI, createdAt: minutesAgo(20) });
    }
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 3_600_000);
    expect(await calculateCourierStats(db, ALI, 1, from, to)).toMatchObject({ cashCollected: 70000 });
    expect((await getCourierList(db, 1, from, to)).find(c => c.courierId === ALI)).toMatchObject({ cashCollected: 70000 });
  });
});
