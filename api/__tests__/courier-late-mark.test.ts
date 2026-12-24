/**
 * Отметка курьера дошла, когда офис уже закрыл заказ.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Курьер без связи отдал товар и взял 500 000 наличными, а оператор в это время
 * нажал «Выполнить». Отметка с телефона получала ответ «дубль»: деньги не
 * записывались нигде, телефон убирал её из очереди, магазин оставался должен.
 * Так же пропадал и товар, который магазин не взял: заказ числился отданным.
 *
 * Запросы настоящие (helpers/memory-db): ошибка здесь — в отборе платежей, а
 * подделка построителя с ним согласилась бы.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../services/push-service", () => ({ sendPushToUser: vi.fn(async () => {}) }));
vi.mock("../services/telegram-notify", () => ({ notifyEvent: vi.fn(async () => ({ sent: 0, queued: 0 })) }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import * as t from "@db/schema";
import { memoryDb } from "./helpers/memory-db";
import { completeDelivery, markDelivered } from "../services/courier-delivery";

const COURIER = 100, OPERATOR = 2, CEO = 1, AGENT = 10;
const TABLES = [
  t.orders, t.orderItems, t.products, t.payments, t.users, t.shops, t.settings, t.debtReminders, t.returns, t.returnItems,
  t.notifications, t.warehouses, t.warehouseStock, t.orderAdjustments, t.deliveryFailures,
];

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const day = (plus: number) => new Date(Date.now() + 5 * 3_600_000 + plus * 86_400_000).toISOString().slice(0, 10);

let mem: ReturnType<typeof memoryDb>;
let db: never;

/** Заказ на 500 000 — 10 штук по 30 000 и 5 по 40 000. Офис закрыл его двадцать минут назад. */
function order(over: Record<string, unknown> = {}) {
  mem.put(t.orders, {
    id: 7, tenantId: 1, orderNumber: "ORD-7", shopId: 1, agentId: AGENT, courierId: COURIER, warehouseId: 1,
    status: "delivered", deliveryStatus: "delivered", deliveredAt: minutesAgo(20), paymentMethod: "cash",
    total: "500000.00", subtotal: "500000.00", discount: "0.00", createdAt: minutesAgo(600), ...over,
  });
  mem.put(t.orderItems, { id: 1, orderId: 7, productId: 1, quantity: "10.00", unitPrice: "30000.00", subtotal: "300000.00" });
  mem.put(t.orderItems, { id: 2, orderId: 7, productId: 2, quantity: "5.00", unitPrice: "40000.00", subtotal: "200000.00" });
}
const paid = (over: Record<string, unknown>) => mem.put(t.payments, {
  tenantId: 1, shopId: 1, orderId: 7, type: "payment", paymentMethod: "cash", status: "paid", createdBy: OPERATOR, createdAt: minutesAgo(5), ...over,
});

const payments = () => mem.rows(t.payments);
const theOrder = () => mem.rows(t.orders)[0];
const notes = () => mem.rows(t.notifications);
const refusal = (p: Promise<unknown>) => p.then(() => "принято", (e: Error) => e.message);

beforeEach(() => {
  mem = memoryDb(TABLES as never);
  db = mem.db;
  for (const [id, role] of [[CEO, "ceo"], [OPERATOR, "operator"], [AGENT, "agent"], [COURIER, "courier"], [101, "courier"]] as const) {
    mem.put(t.users, { id, tenantId: 1, name: `#${id}`, role, status: "active" });
  }
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "500000.00", status: "active" });
  mem.put(t.products, { id: 1, tenantId: 1, name: "Чай", code: "T1", unit: "шт" });
  mem.put(t.products, { id: 2, tenantId: 1, name: "Кофе", code: "T2", unit: "шт" });
});

describe("деньги, взятые у двери", () => {
  it("«Доставлен» с наличными — записаны на курьера, временем с телефона", async () => {
    order();
    const at = minutesAgo(45);
    const answer = await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000", recordedAt: at.toISOString() });
    expect(answer, "телефону ответили «дубль», хотя это первые деньги").toEqual({ success: true });
    expect(payments()).toMatchObject([{
      amount: "500000.00", type: "payment", payment_method: "cash", status: "paid", created_by: COURIER, order_id: 7, shop_id: 1,
    }]);
    expect(String(payments()[0].paid_at).slice(0, 19)).toBe(at.toISOString().slice(0, 19).replace("T", " "));
  });

  it("сдача, которую магазин оставил, — отдельной строкой и в то же время", async () => {
    order();
    const at = minutesAgo(45), time = at.toISOString().slice(0, 19).replace("T", " ");
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500300", recordedAt: at.toISOString() });
    expect(payments().map(p => [p.amount, p.order_id, String(p.paid_at).slice(0, 19)])).toEqual([["500000.00", 7, time], ["300.00", null, time]]);
  });

  it("повтор той же отметки второй раз ничего не пишет и офис не беспокоит", async () => {
    order();
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" });
    const told = notes().length;
    await expect(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" })).resolves.toEqual({ success: true, duplicate: true });
    expect(payments()).toHaveLength(1);
    expect(notes()).toHaveLength(told);
  });

  it("офис узнаёт об этом: директор и оператор, со ссылкой на заказ", async () => {
    order();
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" });
    expect(notes().map(n => [n.user_id, n.type, n.link])).toEqual([[CEO, "payment", "/orders/7"], [OPERATOR, "payment", "/orders/7"]]);
    expect(String(notes()[0].message)).toMatch(/ORD-7: 500\s000/);
  });

  it("расчёт, уже закрытый «в долг», открывается снова: наличные ещё не сданы", async () => {
    order({ closedAt: minutesAgo(10), closedBy: OPERATOR });
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" });
    expect(theOrder()).toMatchObject({ closed_at: null, closed_by: null, status: "delivered" });
  });

  it("часть суммы и срок остатка: платёж частичный, напоминание поставлено", async () => {
    order();
    const answer = await completeDelivery(db, 1, COURIER, { orderId: 7, result: "partial_paid", paidAmount: "300000", paymentMethod: "cash", debtDueDate: day(3) });
    expect(answer).toEqual({ success: true, result: "partial_paid", finalStatus: "delivered" });
    expect(payments()).toMatchObject([{ amount: "300000.00", status: "partially_paid", debt_amount: "200000.00", debt_due_date: day(3) }]);
    expect(mem.rows(t.debtReminders)).toMatchObject([{ order_id: 7, amount: "200000.00", due_date: day(3) }]);
    expect(theOrder().delivery_result).toBe("partial_paid");
  });

  it("срок дальше отсрочки магазина: деньги записаны, срок не поставлен", async () => {
    order();
    await completeDelivery(db, 1, COURIER, { orderId: 7, result: "partial_paid", paidAmount: "300000", paymentMethod: "cash", debtDueDate: day(90) });
    expect(payments()).toMatchObject([{ amount: "300000.00", debt_due_date: null }]);
    expect(mem.rows(t.debtReminders)).toEqual([]);
  });

  it("срок, который офис уже назначил, не переписывается", async () => {
    order();
    mem.put(t.debtReminders, { id: 1, tenantId: 1, shopId: 1, orderId: 7, amount: "500000.00", dueDate: day(10), status: "pending" });
    await completeDelivery(db, 1, COURIER, { orderId: 7, result: "partial_paid", paidAmount: "300000", paymentMethod: "cash", debtDueDate: day(3) });
    expect(mem.rows(t.debtReminders)).toMatchObject([{ due_date: day(10) }]);
    expect(mem.rows(t.debtReminders)).toHaveLength(1);
  });

  it("старая оплата первого рейса — не повтор: деньги второго рейса записаны", async () => {
    order();
    paid({ id: 1, amount: "200000.00", createdBy: COURIER, createdAt: minutesAgo(4_000) });
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "300000" });
    expect(payments().map(p => p.amount)).toEqual(["200000.00", "300000.00"]);
  });
});

describe("офис уже записал деньги сам", () => {
  it("столько же — это те же деньги: второй раз не пишутся", async () => {
    order();
    paid({ id: 1, amount: "500000.00" });
    await expect(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" })).resolves.toMatchObject({ success: true });
    expect(payments()).toHaveLength(1);
  });

  it("меньше, чем у курьера, — отказ с обеими суммами, и ничего не записано", async () => {
    order();
    paid({ id: 1, amount: "300000.00" });
    const why = await refusal(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" }));
    expect(why).toMatch(/ORD-7 офис уже записал 300\s000, а в отметке курьера 500\s000/);
    expect(payments()).toHaveLength(1);
  });

  it("записал и сторнировал — денег от офиса нет, принимаются деньги курьера", async () => {
    order();
    paid({ id: 1, amount: "500000.00", status: "reversed" });
    paid({ id: 2, amount: "-500000.00", status: "reversal", reversalOf: 1 });
    await markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" });
    expect(payments().at(-1)).toMatchObject({ amount: "500000.00", created_by: COURIER });
  });

  it("офис записал картой, курьер привёз наличные — отказ: сверх остатка не берут молча", async () => {
    order();
    paid({ id: 1, amount: "500000.00", paymentMethod: "card" });
    expect(await refusal(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" }))).not.toBe("принято");
    expect(payments()).toHaveLength(1);
  });
});

describe("товар, который привезли обратно", () => {
  const back = (over: object = {}) => completeDelivery(db, 1, COURIER, { orderId: 7, result: "returned", paymentMethod: "cash", returnReason: "магазин закрыт", ...over });

  it("весь заказ — заявка на возврат, проводит её офис", async () => {
    order();
    await expect(back()).resolves.toEqual({ success: true, result: "returned", finalStatus: "delivered" });
    expect(mem.rows(t.returns)).toMatchObject([{ order_id: 7, shop_id: 1, agent_id: AGENT, created_by: COURIER, total_amount: "500000.00", reason: "other" }]);
    expect(String(mem.rows(t.returns)[0].notes)).toContain("магазин закрыт");
    expect(mem.rows(t.returnItems)).toMatchObject([
      { product_id: 1, quantity: "10.00", unit_price: "30000.00", subtotal: "300000.00" },
      { product_id: 2, quantity: "5.00", unit_price: "40000.00", subtotal: "200000.00" },
    ]);
    // Склад и статус провёл офис — здесь их не трогают.
    expect(theOrder()).toMatchObject({ status: "delivered", delivery_result: "returned" });
    expect(notes().map(n => [n.user_id, n.link])).toEqual([[CEO, "/returns"], [OPERATOR, "/returns"]]);
  });

  it("причина в заявке — словами: её читает офис, а не телефон", async () => {
    order();
    await back({ returnReason: "no_space" });
    expect(mem.rows(t.returns)[0].notes).toBe("Товар привёз обратно курьер: Не влезло в машину. Его отметка пришла после закрытия заказа.");
  });

  it("причину не назвали — и двоеточия нет", async () => {
    order();
    await back({ returnReason: undefined });
    expect(String(mem.rows(t.returns)[0].notes)).toMatch(/^Товар привёз обратно курьер\. /);
  });

  it("повтор второй заявки не заводит", async () => {
    order();
    await back();
    await expect(back()).resolves.toMatchObject({ duplicate: true });
    expect(mem.rows(t.returns)).toHaveLength(1);
  });

  it("часть — только названные строки и не больше, чем в заказе", async () => {
    order();
    await back({ result: "partial_returned", returnedItems: [{ itemId: 2, returnedQty: 3 }] });
    expect(mem.rows(t.returnItems)).toMatchObject([{ product_id: 2, quantity: "3.00", subtotal: "120000.00" }]);
  });

  it("офис уже закрыл заказ построчно — недовезённое он вписал сам", async () => {
    order();
    mem.put(t.orderItems, { id: 3, orderId: 7, productId: 3, quantity: "1.00", unitPrice: "1.00", subtotal: "1.00", deliveredQuantity: "0.00" });
    await back();
    expect(mem.rows(t.returns)).toEqual([]);
  });
});

describe("кому и когда нельзя", () => {
  it("чужой курьер — отказ", async () => {
    order();
    expect(await refusal(markDelivered(db, 1, 101, { orderId: 7, cashAmount: "500000" }))).toBe("Заказ не найден или не назначен на вас");
    expect(payments()).toEqual([]);
  });

  it("соседняя организация — отказ", async () => {
    order({ tenantId: 2 });
    expect(await refusal(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" }))).toBe("Заказ не найден или не назначен на вас");
  });

  it("заказ удалён — отказ, а не «принято» с потерянными деньгами", async () => {
    order({ deletedAt: minutesAgo(1) });
    expect(await refusal(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" }))).toBe("Заказ не найден или не назначен на вас");
  });

  it("заказ отменили после доставки: деньги — отказ со статусом, без денег — дубль", async () => {
    order({ status: "cancelled" });
    expect(await refusal(markDelivered(db, 1, COURIER, { orderId: 7, cashAmount: "500000" }))).toBe("Нельзя принять оплату по заказу в статусе «отменён»");
    await expect(markDelivered(db, 1, COURIER, { orderId: 7 })).resolves.toEqual({ success: true, duplicate: true });
    expect(payments()).toEqual([]);
  });
});

describe("офис нажал «Выполнить» в ту же секунду", () => {
  /** Заказ ещё в пути, когда отметку проверяют, и уже закрыт, когда её пишут. */
  function closingMeanwhile(): never {
    order({ status: "processing", deliveryStatus: "out_for_delivery", deliveredAt: null });
    let first = true;
    return new Proxy(db as object, {
      get(target, key) {
        const own = (target as Record<PropertyKey, unknown>)[key];
        if (key !== "transaction" || !first) return typeof own === "function" ? own.bind(target) : own;
        first = false;
        return async (fn: never) => {
          await (target as { update: (x: unknown) => { set: (v: object) => Promise<unknown> } }).update(t.orders)
            .set({ status: "delivered", deliveryStatus: "delivered", deliveredAt: new Date() });
          return (target as { transaction: (f: never) => Promise<unknown> }).transaction(fn);
        };
      },
    }) as never;
  }

  it("«Доставлен»: деньги записаны", async () => {
    await expect(markDelivered(closingMeanwhile(), 1, COURIER, { orderId: 7, cashAmount: "500000" })).resolves.toEqual({ success: true });
    expect(payments()).toMatchObject([{ amount: "500000.00", created_by: COURIER }]);
  });

  it("подробная отметка: деньги записаны", async () => {
    await expect(completeDelivery(closingMeanwhile(), 1, COURIER, { orderId: 7, result: "paid", paidAmount: "500000", paymentMethod: "cash" })).resolves.toMatchObject({ success: true });
    expect(payments()).toMatchObject([{ amount: "500000.00", created_by: COURIER }]);
  });
});
