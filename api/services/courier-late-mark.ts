import { and, eq, inArray, sql } from "drizzle-orm";
import { debtReminders, orderItems, orders, payments, returnItems, returns, users } from "@db/schema";
import { handbackReason } from "@contracts/entity-labels";
import { badRequest } from "../lib/errors";
import { eventTime } from "../lib/event-time";
import { logger } from "../lib/logger";
import { ORDER_STATUS_LABELS } from "../lib/order-status";
import { invalidateReports } from "../lib/report-cache";
import { sanitizeString } from "../lib/sanitize";
import { NotificationService } from "./NotificationService";
import { returnedByOrder } from "./order-close";
import { assertFieldDueDate, upsertDebtReminder, type Db, type Tx } from "./order-shared";
import { assertFitsRemainder, paidForOrder, recordExcess, splitExcess, tiyin } from "./payment";
import { newReturnNumber, returnableLines } from "./returnable";
import { recalcShopDebt } from "./shop-debt";

/*
  Отметка курьера дошла, когда заказ уже закрыт. Причин две, и ответ у них
  разный.

    · Повтор. Отметка проведена, а ответ не дошёл до телефона: обрыв связи,
      тайм-аут. Очередь шлёт её ещё раз — всё уже записано, это дубль.

    · Офис закрыл заказ раньше. Курьер без связи отдал товар и взял 500 000
      наличными, а оператор в это время нажал «Выполнить». Для сервера заказ
      выглядит так же — доставлен этим курьером, — но денег в нём нет. Раньше и
      здесь отвечали «дубль»: 500 000 не записывались нигде, телефон убирал
      отметку, магазин оставался должен (аудит 24.12.2026).

  Отличает их запись самого курьера по этой доставке. Есть — повтор. Нет —
  дописывается то, чего офис не знал: деньги, обещанный срок остатка,
  привезённый обратно товар. Статус и склад не трогаются — их провёл офис.
*/
export interface LateMark {
  orderId: number;
  /** Когда это было на телефоне; см. lib/event-time. */
  recordedAt?: string;
  /** Чем закончилась доставка. У простой отметки «Доставлен» — пусто. */
  result?: "paid" | "partial_paid" | "returned" | "partial_returned";
  /** Сколько взято у двери; 0 — ничего. */
  paid: number;
  method: "cash" | "card" | "transfer";
  /** «ГГГГ-ММ-ДД» — до какого дня магазин обещал остаток. */
  debtDueDate?: string;
  returnReason?: string;
  returnedItems?: { itemId: number; returnedQty: number }[];
  notes?: string;
}

/** not_mine — такого заказа у курьера нет; repeat — всё уже записано; added — дописано. */
export type LateOutcome = "not_mine" | "repeat" | "added";

/** Часы телефона спешат и отстают: запас при сравнении платежа со временем доставки. */
const CLOCK_SLACK_MS = 10 * 60_000;

const sum = (n: number) => n.toLocaleString("ru");

interface ClosedOrder { id: number; orderNumber: string; shopId: number; agentId: number | null; total: string; deliveredAt: Date | null }

export async function acceptLateMark(db: Db, tenantId: number, courierId: number, mark: LateMark): Promise<LateOutcome> {
  const done = await db.transaction(async (tx) => {
    const [order] = await tx.select({
      id: orders.id, orderNumber: orders.orderNumber, shopId: orders.shopId, agentId: orders.agentId, total: orders.total,
      status: orders.status, deliveredAt: orders.deliveredAt, deliveryResult: orders.deliveryResult, deletedAt: orders.deletedAt,
    }).from(orders)
      .where(and(
        eq(orders.id, mark.orderId), eq(orders.tenantId, tenantId), eq(orders.courierId, courierId),
        eq(orders.deliveryStatus, "delivered"),
      ))
      .for("update").limit(1);
    if (!order) return null;

    // Подробный итог пишет только курьер: стоит — его отметка уже проведена.
    const back = mark.result === "returned" || mark.result === "partial_returned";
    const brings = mark.paid > 0 || Boolean(mark.debtDueDate) || back;
    const written = await paymentsOfDelivery(tx, tenantId, order);
    const mine = written.some(p => Number(p.createdBy) === courierId && p.reversalOf == null);
    if (order.deliveryResult || mine || !brings) return { order, paid: 0, returnNumber: null, repeat: true };

    if (order.deletedAt) return null;
    if (order.status !== "delivered") {
      if (mark.paid > 0) throw badRequest(`Нельзя принять оплату по заказу в статусе «${ORDER_STATUS_LABELS[order.status]}»`);
      // Возвращённый и отменённый заказ товар на склад уже вернул сам.
      return { order, paid: 0, returnNumber: null, repeat: true };
    }

    const paid = await recordMoney(tx, tenantId, courierId, order, mark, written);
    const returnNumber = back ? await askReturn(tx, tenantId, courierId, order, mark) : null;
    if (mark.result) {
      await tx.update(orders).set({
        deliveryResult: mark.result,
        ...(mark.notes ? { deliveryNotes: sanitizeString(mark.notes) } : {}),
      }).where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));
    }
    await recalcShopDebt(tx, tenantId, order.shopId);
    return { order, paid, returnNumber, repeat: paid === 0 && !returnNumber && !mark.result };
  });

  if (!done) return "not_mine";
  if (done.repeat) return "repeat";
  await invalidateReports(tenantId, "delivery");
  await tellOffice(db, tenantId, done.order, done.paid, done.returnNumber);
  logger.info("courier mark arrived after the order was closed", { orderId: mark.orderId, courierId, paid: done.paid, returnNumber: done.returnNumber });
  return "added";
}

type Written = { amount: string; method: string | null; createdBy: number | null; createdAt: Date | null; reversalOf: number | null };

/**
 * Платежи этой доставки — записанные после неё.
 *
 * Заказ возвращают в работу и везут второй раз, а платёж первого раза остаётся
 * на нём. Без границы по времени деньги второго рейса сочлись бы повтором.
 */
async function paymentsOfDelivery(tx: Tx, tenantId: number, order: { id: number; deliveredAt: Date | null }): Promise<Written[]> {
  const rows = await tx.select({
    amount: payments.amount, method: payments.paymentMethod, createdBy: payments.createdBy,
    createdAt: payments.createdAt, reversalOf: payments.reversalOf,
  }).from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id), eq(payments.type, "payment")));
  const since = order.deliveredAt ? new Date(order.deliveredAt).getTime() - CLOCK_SLACK_MS : 0;
  return rows.filter(p => !p.createdAt || new Date(p.createdAt).getTime() >= since);
}

/** Деньги курьера и обещанный срок остатка. Отвечает, сколько записано. */
async function recordMoney(tx: Tx, tenantId: number, courierId: number, order: ClosedOrder, mark: LateMark, written: Written[]): Promise<number> {
  /*
    Курьер вернулся на базу и отдал наличные раньше, чем телефон поймал связь:
    оператор уже записал их сам. Это те же деньги, и вторая запись повесила бы
    их на курьера ещё раз. Записано меньше, чем в отметке, — кто-то ошибся, и
    решают это люди, а не программа.
  */
  const office = await enteredByOffice(tx, tenantId, written, mark.method);
  let paid = mark.paid;
  if (paid > 0 && office > 0) {
    if (tiyin(office) < tiyin(paid)) {
      throw badRequest(`По заказу ${order.orderNumber} офис уже записал ${sum(office)}, а в отметке курьера ${sum(paid)}. Сверьте сумму с оператором.`);
    }
    paid = 0;
  }

  const total = Number(order.total) - ((await returnedByOrder(tx, tenantId, [order.id])).get(order.id) ?? 0);
  const prior = await paidForOrder(tx, tenantId, order.id);
  if (paid > 0) assertFitsRemainder(total, prior, paid);
  const { onOrder, excess } = splitExcess(total, prior, paid);
  const left = Number((total - prior - onOrder).toFixed(2));
  const dueDate = left > 0 && mark.result !== "returned" ? await acceptableDueDate(tx, tenantId, order, mark) : null;

  if (paid > 0) {
    const at = eventTime(mark.recordedAt);
    await tx.insert(payments).values({
      tenantId, shopId: order.shopId, orderId: order.id,
      amount: onOrder.toFixed(2), type: "payment", paymentMethod: mark.method,
      status: left > 0 ? "partially_paid" : "paid",
      totalOrderAmount: total.toFixed(2), paidAmount: onOrder.toFixed(2), debtAmount: Math.max(0, left).toFixed(2),
      debtDueDate: dueDate ? sql`${dueDate}` : null,
      paidAt: at,
      notes: mark.notes ? sanitizeString(mark.notes) : `Доставка ${order.orderNumber} — отметка курьера пришла после закрытия заказа`,
      createdBy: courierId,
    });
    if (excess > 0) await recordExcess(tx, tenantId, order.shopId, order, excess, courierId, at);
    // Наличные теперь на руках у курьера, и офису ещё предстоит их принять:
    // расчёт по заказу снова открыт, даже если его уже закрыли «в долг»
    // (то же правило, что у полевой оплаты в applyPartialPayment).
    if (mark.method === "cash") {
      await tx.update(orders).set({ closedAt: null, closedBy: null }).where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));
    }
  }
  if (dueDate) await upsertDebtReminder(tx, tenantId, { shopId: order.shopId, orderId: order.id, amount: left.toFixed(2), dueDate });
  return paid;
}

/** Сколько этим же способом по этой доставке записал офис. Сторно — отрицательные строки — вычитаются сами. */
async function enteredByOffice(tx: Tx, tenantId: number, written: Written[], method: string): Promise<number> {
  const authors = [...new Set(written.map(p => Number(p.createdBy ?? 0)).filter(Boolean))];
  if (authors.length === 0) return 0;
  const people = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.id, authors), inArray(users.role, ["ceo", "operator"])));
  const office = new Set(people.map(u => Number(u.id)));
  return Number(written
    .filter(p => office.has(Number(p.createdBy)) && (p.method ?? "cash") === method)
    .reduce((s, p) => s + Number(p.amount), 0).toFixed(2));
}

/**
 * Срок остатка — если офис не назначил свой. Негодный срок (раньше доставки,
 * дальше отсрочки магазина) пропускается: из-за него нельзя терять деньги, а
 * исправить отметку курьер уже не может — заказа в его списке нет.
 */
async function acceptableDueDate(tx: Tx, tenantId: number, order: ClosedOrder, mark: LateMark): Promise<string | null> {
  if (!mark.debtDueDate) return null;
  const [set] = await tx.select({ id: debtReminders.id }).from(debtReminders)
    .where(and(eq(debtReminders.tenantId, tenantId), eq(debtReminders.orderId, order.id), inArray(debtReminders.status, ["pending", "sent", "overdue"])))
    .limit(1);
  if (set) return null;
  try {
    await assertFieldDueDate(tx, tenantId, { shopId: order.shopId, orderId: order.id, dueDate: mark.debtDueDate }, eventTime(mark.recordedAt));
    return mark.debtDueDate;
  } catch (e) {
    logger.warn("late courier mark: due date skipped", { orderId: order.id, dueDate: mark.debtDueDate, error: String(e) });
    return null;
  }
}

/**
 * Товар, который курьер привёз обратно, а офис записал отданным: заявка на
 * возврат. Проводит её офис — там же, где решают, на полку товар или в списание.
 */
async function askReturn(tx: Tx, tenantId: number, courierId: number, order: ClosedOrder, mark: LateMark): Promise<string | null> {
  const lines = await tx.select({ id: orderItems.id, productId: orderItems.productId, quantity: orderItems.quantity, deliveredQuantity: orderItems.deliveredQuantity })
    .from(orderItems).where(eq(orderItems.orderId, order.id));
  // Офис провёл доставку построчно — сколько не отдали, он вписал сам.
  if (lines.some(l => l.deliveredQuantity != null)) return null;

  const named = new Map((mark.returnedItems ?? []).map(i => [i.itemId, i.returnedQty]));
  const byProduct = new Map<number, number>();
  for (const l of lines) {
    const quantity = mark.result === "returned" ? Number(l.quantity) : Math.min(Number(l.quantity), named.get(Number(l.id)) ?? 0);
    if (quantity > 0) byProduct.set(Number(l.productId), (byProduct.get(Number(l.productId)) ?? 0) + quantity);
  }
  const returnable = await returnableLines(tx, tenantId, order.id);
  const items = [...byProduct].flatMap(([productId, asked]) => {
    const line = returnable.get(productId);
    const quantity = Math.min(asked, line?.left ?? 0);
    return line && quantity > 0 ? [{ productId, quantity, unitPrice: line.unitPrice }] : [];
  });
  if (items.length === 0) return null;

  const returnNumber = newReturnNumber();
  const reason = handbackReason(sanitizeString(mark.returnReason ?? ""));
  const [made] = await tx.insert(returns).values({
    tenantId, orderId: order.id, shopId: order.shopId, agentId: order.agentId ?? courierId, returnNumber, reason: "other",
    notes: `Товар привёз обратно курьер${reason ? `: ${reason}` : ""}. Его отметка пришла после закрытия заказа.`,
    totalAmount: items.reduce((s, i) => s + i.unitPrice * i.quantity, 0).toFixed(2),
    createdBy: courierId,
  });
  await tx.insert(returnItems).values(items.map(i => ({
    returnId: Number(made.insertId), productId: i.productId, quantity: i.quantity.toFixed(2),
    unitPrice: i.unitPrice.toFixed(2), subtotal: (i.unitPrice * i.quantity).toFixed(2),
  })));
  return returnNumber;
}

/** Офис закрыл заказ, не зная об этом, — пусть узнает от программы, а не из сверки. */
async function tellOffice(db: Db, tenantId: number, order: ClosedOrder, paid: number, returnNumber: string | null): Promise<void> {
  if (paid <= 0 && !returnNumber) return;
  const office = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), inArray(users.role, ["ceo", "operator"]), eq(users.status, "active")));
  const userIds = office.map(u => Number(u.id));
  if (paid > 0) {
    await NotificationService.createBulk(db, {
      tenantId, userIds, type: "payment", link: `/orders/${order.id}`,
      title: { ru: "Курьер принял оплату", uz: "Kuryer to'lov qabul qildi" },
      message: {
        ru: `Заказ ${order.orderNumber}: ${sum(paid)}. Отметка пришла после закрытия заказа`,
        uz: `Buyurtma ${order.orderNumber}: ${sum(paid)}. Belgi buyurtma yopilgandan keyin keldi`,
      },
    });
  }
  if (returnNumber) {
    await NotificationService.createBulk(db, {
      tenantId, userIds, type: "order", link: "/returns",
      title: { ru: "Курьер привёз товар обратно", uz: "Kuryer mahsulotni qaytarib keldi" },
      message: {
        ru: `Заказ ${order.orderNumber} закрыт как доставленный. Проведите возврат ${returnNumber}`,
        uz: `Buyurtma ${order.orderNumber} yetkazilgan deb yopilgan. ${returnNumber} qaytarishini o'tkazing`,
      },
    });
  }
}
