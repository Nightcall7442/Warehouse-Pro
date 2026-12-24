/**
 * Чем закончилась доставка: что узнают агент магазина и директор, и что
 * остаётся на заказе.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · После быстрой отметки «Доставлен» агент не узнавал ничего: ни в
 *     приложении, ни на экране телефона, ни в Telegram.
 *   · «Оплачено» без суммы приходило как «100% оплачен», а магазин оставался
 *     должен всё: слова выбирала кнопка, а не деньги.
 *   · Агенту писали «✅ доставлен… В долг: 1 500 000» о заказе, который магазин
 *     вернул целиком, а долг считали без предоплаты.
 *   · Причина возврата приходила кодом телефона: «no_space».
 *   · Причину полного возврата заказ не помнил, а длиннее ста знаков роняла
 *     частичный: столько под неё в строке заказа.
 *   · Наличные, взятые вчера без связи, записывались сегодняшним временем, а у
 *     быстрой отметки — без времени вовсе.
 *
 * Запросы настоящие — см. helpers/memory-db. Склад подменён: он не отсюда.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = vi.fn(async (..._: unknown[]) => {});
const telegram = vi.fn(async (..._: unknown[]) => ({ sent: 1, queued: 0 }));
vi.mock("../services/push-service", () => ({ sendPushToUser: (...a: unknown[]) => pushed(...a) }));
vi.mock("../services/telegram-notify", () => ({ notifyEvent: (...a: unknown[]) => telegram(...a) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../services/stock-ledger", async (original) => ({
  ...await original<object>(), shipStock: vi.fn(async () => {}), releaseStock: vi.fn(async () => {}),
}));

import { HANDBACK_REASON_LABEL, handbackReason } from "@contracts/entity-labels";
import * as t from "@db/schema";
import { memoryDb } from "./helpers/memory-db";
import { completeDelivery, markDelivered, type CompleteDeliveryInput } from "../services/courier-delivery";
import { getById } from "../services/order-read";

const CEO = 1, OPERATOR = 2, AGENT = 10, ALI = 100;
const TABLES = [
  t.orders, t.orderItems, t.products, t.payments, t.users, t.shops, t.settings, t.returns, t.returnItems, t.notifications,
  t.warehouses, t.warehouseStock, t.orderAdjustments, t.deliveryFailures, t.priceLists, t.territories, t.debtReminders, t.vanSettlements,
];

let mem: ReturnType<typeof memoryDb>;
let db: never;

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const stamp = (at: Date) => at.toISOString().slice(0, 16).replace("T", " ");
// В разрядах — неразрывный пробел.
const plain = (s: unknown) => String(s).replace(/\u00a0/g, " ");

/** Заказ на 100 000: пять по 10 000 и пять по 10 000. */
function order(over: Record<string, unknown> = {}) {
  mem.put(t.orders, {
    id: 1, tenantId: 1, orderNumber: "ORD-1", shopId: 1, agentId: AGENT, courierId: ALI, warehouseId: 1, status: "shipped",
    deliveryStatus: "out_for_delivery", paymentMethod: "cash", total: "100000.00", subtotal: "100000.00", discount: "0.00", createdAt: minutesAgo(600), ...over,
  });
  for (const id of [1, 2]) mem.put(t.orderItems, { id, orderId: 1, productId: id, quantity: "5.00", unitPrice: "10000.00", subtotal: "50000.00" });
}
const prepaid = (amount: string, over: Record<string, unknown> = {}) =>
  mem.put(t.payments, { id: 1, tenantId: 1, shopId: 1, orderId: 1, amount, type: "payment", createdBy: OPERATOR, createdAt: minutesAgo(500), ...over });

const quick = (over: { cashAmount?: string; recordedAt?: string } = {}) => markDelivered(db, 1, ALI, { orderId: 1, ...over });
const complete = (over: Partial<CompleteDeliveryInput> = {}) =>
  completeDelivery(db, 1, ALI, { orderId: 1, result: "paid", paymentMethod: "cash", ...over });

const told = (userId: number) => mem.rows(t.notifications).filter(n => n.user_id === userId);
const inApp = (userId: number) => told(userId).map(n => plain(n.message).replace("Заказ ORD-1 — ", ""));
const inUzbek = (userId: number) => told(userId).map(n => plain(n.message_uz).replace("Buyurtma ORD-1 — ", ""));
const onScreen = (userId: number) => pushed.mock.calls.filter(([id]) => id === userId).map(([, m]) => plain((m as { body: string }).body));
const bot = async () => {
  await vi.waitFor(() => expect(telegram).toHaveBeenCalled());
  return telegram.mock.calls[0][0] as { text: string; event: string; tenantId: number; agentOnly?: number };
};
const botText = async () => plain((await bot()).text);

beforeEach(() => {
  pushed.mockClear(); telegram.mockClear();
  mem = memoryDb(TABLES as never);
  db = mem.db;
  for (const [id, name, role] of [[CEO, "Директор", "ceo"], [OPERATOR, "Оператор", "operator"], [AGENT, "Агент", "agent"], [ALI, "Али", "courier"]] as const) {
    mem.put(t.users, { id, tenantId: 1, name, role, status: "active" });
  }
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "0.00", status: "active" });
  mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Main", isDefault: true, status: "active" });
  for (const id of [1, 2]) mem.put(t.products, { id, tenantId: 1, name: `Товар ${id}`, code: `T${id}`, unit: "piece", unitPrice: "10000.00" });
});

describe("кому говорят", () => {
  it("быстрая отметка слышна агенту: в приложении, на экране и в Telegram", async () => {
    order();
    await quick({ cashAmount: "100000" });
    expect(told(AGENT)).toMatchObject([{ title: "Заказ доставлен", title_uz: "Buyurtma yetkazildi", link: "/orders/1" }]);
    expect(inApp(AGENT)).toEqual(["100% оплачен: взято 100 000"]);
    expect(onScreen(AGENT)).toEqual(["ORD-1 — 100% оплачен: взято 100 000"]);
    expect(pushed).toHaveBeenCalledWith(AGENT, expect.objectContaining({ title: "Заказ доставлен", data: { type: "order.delivered", orderId: 1 } }));
    expect(await bot()).toMatchObject({ tenantId: 1, event: "order.delivered", agentOnly: AGENT });
    expect(await botText()).toBe("✅ <b>Заказ ORD-1 доставлен</b>\n🏪 Барака\n💰 100 000 сум — 100% оплачен\n💵 Получено: 100 000 сум\n🚚 Али");
  });

  it.each([["быстрая", () => quick({ cashAmount: "100000" })], ["подробная", () => complete({ paidAmount: "100000" })]])(
    "директору — то же самое, отметка %s", async (_name, mark) => {
      order();
      await mark();
      expect(inApp(CEO)).toEqual(["100% оплачен: взято 100 000"]);
      expect(inApp(AGENT)).toEqual(inApp(CEO));
      expect(onScreen(CEO)).toEqual(onScreen(AGENT));
      expect(told(OPERATOR)).toEqual([]);
    });

  it("телефон прислал отметку ещё раз — второй раз не говорят", async () => {
    order();
    await quick({ cashAmount: "100000" });
    await expect(quick({ cashAmount: "100000" })).resolves.toMatchObject({ duplicate: true });
    expect(told(AGENT)).toHaveLength(1);
    expect(told(CEO)).toHaveLength(1);
  });

  it("директор сам ведёт магазин — одно сообщение, а не два", async () => {
    order({ agentId: CEO });
    await quick();
    expect(told(CEO)).toHaveLength(1);
    expect(onScreen(CEO)).toHaveLength(1);
  });

  it("кто отметил сам, тому не пишут", async () => {
    order({ agentId: ALI });
    await complete({ paidAmount: "100000" });
    expect(told(ALI)).toEqual([]);
    expect(onScreen(ALI)).toEqual([]);
    expect((await bot()).agentOnly).toBe(0);
    expect(told(CEO)).toHaveLength(1);
  });

  it("у заказа нет агента — чужим агентам не рассказывают", async () => {
    order({ agentId: null });
    await quick();
    // undefined здесь значило бы «всем агентам организации».
    expect((await bot()).agentOnly).toBe(0);
  });

  it("директор уволен, а рядом чужая организация — ни тому, ни другому", async () => {
    mem = memoryDb(TABLES as never); db = mem.db;
    mem.put(t.users, { id: CEO, tenantId: 1, name: "Бывший", role: "ceo", status: "inactive" });
    mem.put(t.users, { id: 3, tenantId: 2, name: "Чужой директор", role: "ceo", status: "active" });
    mem.put(t.users, { id: 4, tenantId: 1, name: "Новый", role: "ceo", status: "active" });
    mem.put(t.users, { id: ALI, tenantId: 2, name: "Чужой курьер", role: "courier", status: "active" });
    mem.put(t.shops, { id: 1, tenantId: 2, name: "Чужой магазин", debt: "0.00", status: "active" });
    mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Main", isDefault: true, status: "active" });
    order({ agentId: null });
    await quick();
    expect(mem.rows(t.notifications).map(n => [n.tenant_id, n.user_id])).toEqual([[1, 4]]);
    expect(await botText()).not.toContain("Чужой");
  });
});

describe("о деньгах — по суммам, а не по кнопке", () => {
  const DEBT = { ru: "без оплаты, в долг 100 000", uz: "to'lovsiz, qarzga 100 000" };
  it.each([
    ["быстрая без денег", () => quick(), DEBT],
    ["«Оплачено», а суммы нет", () => complete(), DEBT],
    ["«Частично», а взято ноль", () => complete({ result: "partial_paid", paidAmount: "0" }), DEBT],
    ["взяли часть", () => complete({ result: "partial_paid", paidAmount: "35000" }), { ru: "частично оплачен: взято 35 000, в долг 65 000", uz: "qisman to'langan: 35 000 olindi, qarzga 65 000" }],
    ["быстрая с частью", () => quick({ cashAmount: "35000" }), { ru: "частично оплачен: взято 35 000, в долг 65 000", uz: "qisman to'langan: 35 000 olindi, qarzga 65 000" }],
    ["взяли всё", () => complete({ paidAmount: "100000" }), { ru: "100% оплачен: взято 100 000", uz: "100% to'langan: 100 000 olindi" }],
  ])("%s", async (_name, mark, words) => {
    order();
    await mark();
    expect(inApp(AGENT)).toEqual([words.ru]);
    expect(inUzbek(AGENT)).toEqual([words.uz]);
    expect(onScreen(AGENT)).toEqual([`ORD-1 — ${words.ru}`]);
  });

  it.each([
    ["40000.00", () => quick({ cashAmount: "60000" }), "100% оплачен: взято 60 000"],
    ["40000.00", () => complete({ result: "partial_paid", paidAmount: "35000" }), "частично оплачен: взято 35 000, в долг 25 000"],
    ["40000.00", () => quick(), "частично оплачен, в долг 60 000"],
    ["100000.00", () => quick(), "100% оплачен"],
    ["100000.00", () => complete(), "100% оплачен"],
  ])("предоплата %s учтена", async (before, mark, words) => {
    order(); prepaid(before);
    await mark();
    expect(inApp(AGENT)).toEqual([words]);
  });

  it("чужая оплата с тем же номером заказа долга не закрывает", async () => {
    order(); prepaid("100000.00", { tenantId: 2 });
    await quick();
    expect(inApp(AGENT)).toEqual([DEBT.ru]);
  });

  it("Telegram: не взяли ничего — «Получено» нет, долг есть", async () => {
    order();
    await complete();
    expect(await botText()).toMatch(/💰 100 000 сум — без оплаты\n🧾 В долг: 100 000 сум/);
    expect(await botText()).not.toContain("Получено");
  });

  // 100 000,3 − 40 000,1 − 60 000,2 в двоичных дробях — не ноль, а 0,000000000007.
  it.each([
    ["быстрая", () => quick({ cashAmount: "60000.2" })],
    ["подробная", () => complete({ paidAmount: "60000.2" })],
  ])("остаток взят до тийина — долга нет: %s", async (_name, mark) => {
    order({ total: "100000.30" }); prepaid("40000.10");
    await mark();
    expect(inApp(AGENT)).toEqual(["100% оплачен: взято 60 000,2"]);
    expect(mem.rows(t.payments)[1].status).toBe("paid");
  });

  // Вернулась одна штука: 90 000 минус скидка 33,33333 % — это 60 000,003.
  it.each([
    ["60000", "100% оплачен: взято 60 000 · частичный возврат", ["paid", "0.00"]],
    [undefined, "без оплаты, в долг 60 000 · частичный возврат", undefined],
  ])("доли тийина от скидки — не долг и не оплата (взято %s)", async (paidAmount, words, row) => {
    order({ discount: "33333.33", total: "66666.67" });
    await complete({ result: "partial_returned", paidAmount, returnedItems: [{ itemId: 1, returnedQty: 1 }] });
    expect(inApp(AGENT)).toEqual([words]);
    expect(mem.rows(t.payments).map(p => [p.status, p.debt_amount])[0]).toEqual(row);
  });
});

describe("что вернулось и почему", () => {
  it("магазин вернул всё — не «доставлен», о деньгах ни слова, причина словами", async () => {
    order();
    await complete({ result: "returned", returnReason: "changed_mind" });
    expect(told(AGENT)).toMatchObject([{ title: "Магазин вернул заказ", title_uz: "Do'kon buyurtmani qaytardi" }]);
    expect(inApp(AGENT)).toEqual(["товар вернулся на склад · Передумал"]);
    expect(inUzbek(AGENT)).toEqual(["tovar omborga qaytdi · Fikridan qaytdi"]);
    expect(await botText()).toBe("↩️ <b>Магазин вернул заказ ORD-1</b>\n🏪 Барака\n💰 100 000 сум\n❗ Передумал\n🚚 Али");
    expect(pushed).toHaveBeenCalledWith(AGENT, expect.objectContaining({ title: "Магазин вернул заказ", body: "ORD-1 — товар вернулся на склад · Передумал" }));
  });

  it("вернулась часть — и деньги, и причина", async () => {
    order();
    await complete({ result: "partial_returned", paidAmount: "50000", returnReason: "no_space", returnedItems: [{ itemId: 1, returnedQty: 3 }] });
    expect(inApp(AGENT)).toEqual(["частично оплачен: взято 50 000, в долг 20 000 · частичный возврат · Не влезло в машину"]);
    expect(inUzbek(AGENT)).toEqual(["qisman to'langan: 50 000 olindi, qarzga 20 000 · qisman qaytarish · Mashinaga sig'madi"]);
    expect(await botText()).toContain("💰 70 000 сум — частично оплачен · частичный возврат · Не влезло в машину\n💵 Получено: 50 000 сум\n🧾 В долг: 20 000 сум");
  });

  it("причина своими словами — как написана", async () => {
    order();
    await complete({ result: "returned", returnReason: " не <b>заказывали</b> " });
    expect(inApp(AGENT)).toEqual(["товар вернулся на склад · не заказывали"]);
  });

  it("слова есть у каждой кнопки телефона и на обоих языках", () => {
    expect(Object.keys(HANDBACK_REASON_LABEL).sort()).toEqual(["changed_mind", "damaged", "no_space", "other", "wrong_client", "wrong_item"]);
    expect(handbackReason("damaged")).toBe("Товар испорчен");
    expect(handbackReason("damaged", "uz")).toBe("Tovar buzilgan");
    expect(handbackReason(" закрыто на учёт ")).toBe("закрыто на учёт");
    expect([handbackReason(""), handbackReason("  "), handbackReason(null), handbackReason(undefined)]).toEqual(["", "", "", ""]);
  });
});

describe("что остаётся на заказе", () => {
  const card = () => getById(db, 1, 1, { userId: CEO, userRole: "ceo" });
  const lines = () => mem.rows(t.orderItems).map(i => [i.return_reason, i.delivered_quantity]);

  it("вернули всё — причина на строках, кодом; карточка знает, чем кончилось", async () => {
    order();
    mem.put(t.orderItems, { id: 9, orderId: 2, productId: 1, quantity: "1.00", unitPrice: "1.00", subtotal: "1.00" });
    await complete({ result: "returned", returnReason: "changed_mind", notes: "Просят привезти в пятницу" });
    expect(lines()).toEqual([["changed_mind", null], ["changed_mind", null], [null, null]]);
    expect(await card()).toMatchObject({
      status: "returned", deliveryResult: "returned", deliveryNotes: "Просят привезти в пятницу",
      items: [{ returnReason: "changed_mind" }, { returnReason: "changed_mind" }],
    });
  });

  it("причину не назвали — выдумывать нечего", async () => {
    order();
    await complete({ result: "returned" });
    expect(lines()).toEqual([[null, null], [null, null]]);
    expect(inApp(AGENT)).toEqual(["товар вернулся на склад"]);
  });

  it("длинная причина не роняет доставку: в строке сто знаков, в журнале — вся", async () => {
    order();
    const long = "Хозяйка сказала, что ".repeat(8).trim();
    expect(long.length).toBeGreaterThan(100);
    await complete({ result: "partial_returned", paidAmount: "70000", returnReason: long, returnedItems: [{ itemId: 1, returnedQty: 3 }] });
    expect(lines()[0][0]).toBe(long.slice(0, 100));
    expect(mem.rows(t.orderAdjustments)).toMatchObject([{ reason: long }]);
    expect(inApp(AGENT)[0]).toContain(long);
  });

  it("после быстрой отметки исход пуст: по нему узнают отметку, пришедшую повторно", async () => {
    order();
    await quick({ cashAmount: "100000" });
    expect(await card()).toMatchObject({ status: "delivered", deliveryResult: null, deliveryNotes: null });
  });
});

describe("когда взяли деньги", () => {
  const at = minutesAgo(26 * 60);
  it.each([
    ["быстрая", () => quick({ cashAmount: "100300", recordedAt: at.toISOString() })],
    ["подробная", () => complete({ paidAmount: "100300", recordedAt: at.toISOString() })],
  ])("отметка ждала связи сутки — время у денег то же, что у доставки: %s", async (_name, mark) => {
    order();
    await mark();
    expect(stamp(new Date(`${String(mem.rows(t.orders)[0].delivered_at).replace(" ", "T")}Z`))).toBe(stamp(at));
    // Вторая строка — сдача, которую магазин оставил: взята она тогда же.
    expect(mem.rows(t.payments).map(p => [p.amount, String(p.paid_at).slice(0, 16)])).toEqual([["100000.00", stamp(at)], ["300.00", stamp(at)]]);
  });

  it("связь была — время нынешнее, а не пустое", async () => {
    order();
    await quick({ cashAmount: "100000" });
    const paidAt = new Date(`${String(mem.rows(t.payments)[0].paid_at).replace(" ", "T")}Z`);
    expect(Math.abs(Date.now() - paidAt.getTime())).toBeLessThan(60_000);
  });
});
