import { inBackground } from "../lib/graceful-shutdown";
import { orders, users, shops, payments, orderItems, warehouseStock, orderAdjustments } from "@db/schema";
import { ORDER_STATUS_LABELS } from "../lib/order-status";
import { eq, and, sql, isNull, inArray, notInArray } from "drizzle-orm";
import { logger } from "../lib/logger";
import { sendPushToUser } from "./push-service";
import { sanitizeString } from "../lib/sanitize";
import { recalcShopDebt } from "./shop-debt";
import { paidForOrder, assertFitsRemainder, splitExcess, recordExcess } from "./payment";
import { productLabel } from "./order";
import { releaseStock, shipStock } from "./stock-ledger";
import { NotificationService } from "./NotificationService";
import { invalidateReports } from "../lib/report-cache";
import { orderWarehouseId, upsertDebtReminder, assertFieldDueDate, type Db } from "./order-shared";
import { eventTime } from "../lib/event-time";
import { acceptLateMark, type LateMark } from "./courier-late-mark";
import { recordFailure } from "./delivery-failures";

/*
  Доставка глазами курьера: довёз, довёз с расчётом, не довёз.

  Раньше это лежало прямо в courier-router.ts — 700 строк правил дела внутри
  транспорта. Правила (замок строки заказа под транзакцией, повтор = «уже
  сделано», сверка суммы с остатком, частичный возврат построчно) перенесены
  сюда без изменений; роутер оставил себе zod и права.
*/

/** recordedAt — когда это было на телефоне (отметка ждала связи); см. lib/event-time. */
export interface MarkDeliveredInput { orderId: number; cashAmount?: string; recordedAt?: string }
export interface MarkFailedInput { orderId: number; reason?: string; recordedAt?: string }
export interface CompleteDeliveryInput {
  orderId: number;
  recordedAt?: string;
  result: "paid" | "partial_paid" | "returned" | "partial_returned";
  paidAmount?: string;
  paymentMethod: "cash" | "card" | "transfer";
  /** «ГГГГ-ММ-ДД». */
  debtDueDate?: string;
  returnReason?: string;
  returnedItems?: { itemId: number; returnedQty: number }[];
  notes?: string;
}

/**
 * Заказ уже закрыт — повтором этой же отметки или офисом. Что с ней делать,
 * решает services/courier-late-mark.ts; здесь — ответ телефону.
 */
async function closedAlready(
  db: Db, tenantId: number, courierId: number, mark: LateMark,
  /** Закрыли между проверкой и записью — отметка опоздала на секунды. */
  meanwhile: boolean,
): Promise<{ duplicate?: true }> {
  const outcome = await acceptLateMark(db, tenantId, courierId, mark);
  if (outcome === "not_mine" && meanwhile) throw new Error("Заказ уже завершён — повторное выполнение невозможно");
  if (outcome === "not_mine") throw new Error("Заказ не найден или не назначен на вас");
  if (outcome === "added") return {};
  logger.info("courier mark repeated", { orderId: mark.orderId, courierId, result: mark.result });
  return { duplicate: true };
}

export async function markDelivered(db: Db, tenantId: number, courierId: number, input: MarkDeliveredInput) {
  const late = async (meanwhile = false) => ({
    success: true,
    ...await closedAlready(db, tenantId, courierId, { orderId: input.orderId, recordedAt: input.recordedAt, paid: Number(input.cashAmount ?? 0), method: "cash" }, meanwhile),
  });
  const [order] = await db.select({ id: orders.id, orderNumber: orders.orderNumber, shopId: orders.shopId, status: orders.status, deliveryStatus: orders.deliveryStatus, total: orders.total, warehouseId: orders.warehouseId }).from(orders)
    .where(and(
      eq(orders.id, input.orderId),
      eq(orders.tenantId, tenantId),
      eq(orders.courierId, courierId),
      // Удалённый заказ курьеру не показывается и списывать по нему
      // нечего: OrderService.delete уже вернул его резерв на склад.
      // Фильтра здесь не было вовсе, а массовое назначение курьера
      // (order-router) удаление тоже не проверяло — заказ из архива
      // доезжал до этой процедуры и списывал товар второй раз.
      isNull(orders.deletedAt),
      inArray(orders.deliveryStatus, ["assigned", "out_for_delivery"]),
    )).limit(1);
  if (!order) return late();

  /*
    'returned' стоит наравне с остальными двумя — у соседней процедуры
    completeDelivery он перечислен, здесь его не было. Возвращённый заказ
    товара на складе не держит: резерв по нему снят. Списание по такому
    заказу уводило reserved в минус, молча аннулируя резерв ЧУЖИХ
    открытых заказов.
  */
  if (order.status === "delivered" || order.status === "cancelled" || order.status === "returned") {
    throw new Error("Заказ уже завершён, отменён или возвращён — повторное списание невозможно");
  }

  /*
    Сумма сверяется с ОСТАТКОМ по заказу, а не с его полной суммой, и
    читается это уже внутри транзакции, под блокировкой (см. ниже).

    Здесь стояло `> total * 1.2` — то есть по заказу на 300 можно было
    принять 300 сколько угодно раз подряд. Заказ, проведённый второй раз
    после возврата из архива, получал вторую запись на всю сумму, магазин
    числился переплатившим вдвое, а нижняя граница в расчёте долга эту
    переплату молча съедала.
  */

  const closed = await db.transaction(async (tx) => {
    // Lock and re-check inside the transaction — the select above ran
    // outside it, so two concurrent taps (or the mobile app's offline
    // queue submitting the same action twice, per its syncDeliveryActions
    // dispatching queued actions in parallel with no dedup) both pass
    // that check before either commits. This makes the second one queue
    // behind the first and then see the order already delivered, so it
    // fails here instead of deducting stock a second time.
    const [statusUpdateResult] = await tx.update(orders)
      .set({ deliveryStatus: "delivered", deliveredAt: eventTime(input.recordedAt), status: "delivered" })
      .where(and(
        eq(orders.id, input.orderId), eq(orders.tenantId, tenantId),
        inArray(orders.deliveryStatus, ["assigned", "out_for_delivery"]),
        // Отмена не сбрасывает deliveryStatus: без этого условия курьер,
        // нажавший «Доставлен» в ту же секунду, что оператор отменил заказ,
        // списывал товар отменённого заказа и снимал резерв у чужих
        // (бизнес-аудит 19.11.2026).
        sql`${orders.status} NOT IN ('cancelled', 'returned', 'delivered')`,
        isNull(orders.deletedAt),
      ));
    if ((statusUpdateResult as { affectedRows?: number }).affectedRows !== 1) return true;

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, input.orderId));
    // Склад заказа — тот, где лежит его резерв.
    const whId = await orderWarehouseId(tx, tenantId, order);

    // Lock stock rows with FOR UPDATE to prevent race conditions
    for (const item of items) {
      await tx.select({ id: warehouseStock.id }).from(warehouseStock)
        .where(and(eq(warehouseStock.productId, item.productId), eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, whId)))
        .for("update");
    }
    // Now safely deduct stock — verify each deduction
    for (const item of items) {
      const qty = Number(item.quantity);
      /*
        Та же арифметика, что в completeDelivery ниже, и по той же причине.

        Стояло `reserved = reserved - qty` без нижней границы и без парной
        правки available. Пока резерв цел, разницы нет; но резерв может
        быть уже снят — заказ возвращали в работу, правили состав, или
        другой путь его освободил. Тогда reserved уходил в МИНУС, а
        available оставался нетронутым, и инвариант
        current_stock = available + reserved расходился: свободный остаток
        становился больше физического, и система разрешала продать товар,
        которого на складе нет.

        Товар уехал, поэтому current_stock падает на полное количество —
        это факт. С резерва снимается ровно то, что там лежало.

        Свободный остаток дверь выводит сама. Прежде его писали выражением
        `available − (qty − LEAST(qty, reserved))`, выведенным из инварианта
        вручную, и каждое место выводило его заново — отсюда и брались
        расхождения вроде описанного выше.
      */
      await shipStock(tx, {
        tenantId: tenantId, warehouseId: whId,
        items: [{ productId: item.productId, orderedQuantity: qty, deliveredQuantity: qty }],
        reason: "order_delivery", referenceId: order.id,
        notes: `Доставка ${order.orderNumber}`,
      });
    }

    if (input.cashAmount && Number(input.cashAmount) > 0) {
      // Уже принятое читается ПОСЛЕ смены статуса выше, то есть под её
      // блокировкой: иначе два одновременных нажатия прочитали бы одно и
      // то же «уже принято» и оба сочли, что место есть.
      const priorPaid = await paidForOrder(tx, tenantId, order.id);
      assertFitsRemainder(Number(order.total), priorPaid, Number(input.cashAmount));
      const { onOrder, excess } = splitExcess(Number(order.total), priorPaid, Number(input.cashAmount));

      await tx.insert(payments).values({
        tenantId: tenantId,
        shopId: order.shopId,
        // Tie the payment to the order it settles, so the shop's balance
        // can attribute it — an untied row reads as a loose shop-level
        // payment and would double-count against the order's own total.
        orderId: order.id,
        amount: onOrder.toFixed(2),
        type: "payment",
        notes: `Доставка ${order.orderNumber} — наличные от курьера`,
        createdBy: courierId,
      });
      if (excess > 0) await recordExcess(tx, tenantId, order.shopId, order, excess, courierId);
    }

    // The order is now delivered and the cash (if any) is recorded, so
    // whatever is still unpaid is owed. Re-derive rather than subtracting
    // the cash — subtracting alone never booked the shortfall.
    await recalcShopDebt(tx, tenantId, order.shopId);
    return false;
  });
  if (closed) return late(true);
  // «Довезено сегодня», выручка, долг, остаток — после коммита, до уведомлений.
  await invalidateReports(tenantId, "delivery");

  const [ceo] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, "ceo")))
    .limit(1);

  if (ceo) {
    await NotificationService.create(db, {
      tenantId: tenantId,
      userId: ceo.id,
      type: "order",
      title: { ru: "Заказ доставлен", uz: "Buyurtma yetkazildi" },
      message: {
        ru: `Заказ ${order.orderNumber} доставлен${input.cashAmount ? `, наличные: ${input.cashAmount}` : ""}`,
        uz: `Buyurtma ${order.orderNumber} yetkazildi${input.cashAmount ? `, naqd: ${input.cashAmount}` : ""}`,
      },
      link: `/orders/${order.id}`,
    });

    // Push notification to CEO
    inBackground(sendPushToUser(ceo.id, {
      title: "Заказ доставлен",
      body: `Заказ ${order.orderNumber} доставлен${input.cashAmount ? `, наличные: ${input.cashAmount}` : ""}`,
      data: { type: "order.delivered", orderId: input.orderId },
    }).catch(() => {}));
  }

  logger.info("order delivered", { orderId: input.orderId, courierId, cashAmount: input.cashAmount });

  return { success: true };
}

export async function completeDelivery(db: Db, tenantId: number, courierId: number, input: CompleteDeliveryInput) {
  /*
    Возврат целиком — денег не берут (бизнес-аудит 19.11.2026, п. 19).

    Курьер отмечал заказ на 300 000 «возврат» и вписывал 300 000 наличными:
    магазину шёл кредит, а расчёт по заказу закрыть было нельзя (он не
    доставлен) — деньги навсегда висели у курьера на руках. Офисный путь
    оплату по возвращённому заказу уже отклонял; курьерский — нет. Срок долга
    по возврату тоже не ставится: долга нет.
  */
  if (input.result === "returned" && (Number(input.paidAmount ?? 0) > 0 || input.debtDueDate)) {
    throw new Error("Заказ возвращён целиком — оплату и срок долга по нему не указывают");
  }
  const late = async (meanwhile = false) => ({
    success: true, result: input.result, finalStatus: "delivered",
    ...await closedAlready(db, tenantId, courierId, {
      orderId: input.orderId, recordedAt: input.recordedAt, result: input.result,
      paid: Number(input.paidAmount ?? 0), method: input.paymentMethod, debtDueDate: input.debtDueDate,
      returnReason: input.returnReason, returnedItems: input.returnedItems, notes: input.notes,
    }, meanwhile),
  });
  const [order] = await db.select({
    id: orders.id, orderNumber: orders.orderNumber, shopId: orders.shopId,
    status: orders.status, deliveryStatus: orders.deliveryStatus,
    total: orders.total, subtotal: orders.subtotal, discount: orders.discount,
    paymentMethod: orders.paymentMethod, agentId: orders.agentId,
  }).from(orders)
    .where(and(
      eq(orders.id, input.orderId),
      eq(orders.tenantId, tenantId),
      eq(orders.courierId, courierId),
      // Удалённый заказ: резерв уже возвращён, деньги по нему в долге не
      // видны — офлайн-очередь телефона доезжала сюда и списывала товар
      // второй раз (аудит 20.09.2026; в markDelivered фильтр уже стоял).
      isNull(orders.deletedAt),
      inArray(orders.deliveryStatus, ["assigned", "out_for_delivery"]),
    )).limit(1);
  if (!order) return late();

  // Та же защита, что в markDelivered выше. Здесь её не было, и проверялся
  // только deliveryStatus — а операторская частичная доставка
  // (OrderService.applyPartialDelivery) ставит orders.status='delivered', но
  // deliveryStatus не трогает. Поэтому заказ, уже проведённый оператором,
  // проходил сюда второй раз и списывал остаток ещё раз: current_stock падал
  // при неизменном available, то есть ломался инвариант
  // current = available + reserved, и система считала своими 94 единицы,
  // которых физически 84. GREATEST(0, ...) в обоих местах маскировал это —
  // reserved в минус не уходил, а current_stock уходил.
  // Недостача всплывала только при инвентаризации.
  if (order.status === "delivered" || order.status === "cancelled" || order.status === "returned") {
    throw new Error(`Заказ уже завершён (статус «${ORDER_STATUS_LABELS[order.status]}») — повторное списание невозможно`);
  }

  // Declared here, not inside the transaction below, so the notification
  // text and the return value after the transaction commits can still
  // read them — they were previously declared inside the transaction
  // callback and referenced after it closed, which compiles under esbuild
  // (no type-checking at build time) but throws ReferenceError at runtime
  // on every call, after stock and payment were already committed. That
  // silent failure is exactly what could make a courier's app show an
  // error and retry an action that had, in fact, already gone through.
  // Initialized rather than left definite-assignment-only: it is always
  // overwritten inside the transaction below before being read, but TS
  // cannot see that across the async closure boundary.
  let finalStatus: "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned" = "delivered";
  let paidAmount = 0;
  let debtAmount = 0;
  // A partial return shrinks what the shop actually owes — recomputed
  // below (mirroring OrderService.applyPartialDelivery's discount
  // rescale) before debtAmount/orderTotal are derived from it. Left at
  // the order's existing total for every other result, where nothing
  // came back.
  let orderTotal = Number(order.total);

  // The courier types a bare "YYYY-MM-DD"; parsed at local midnight so the
  // DATE column stores the day he picked whatever the server's timezone is.
  //
  // Формат уже проверен схемой, но регулярное выражение пропускает
  // несуществующие дни. «2026-13-45» даёт Invalid Date, и драйвер пишет
  // NULL в NOT NULL колонку due_date, роняя всю транзакцию завершения
  // доставки. «2026-02-30» хуже: JS молча переносит его на 2 марта, и
  // магазин получает срок оплаты, которого курьер не называл. Поэтому дата
  // собирается по частям и сверяется обратно — день обязан остаться тем же.
  let debtDueDate: Date | null = null;
  if (input.debtDueDate) {
    const [year, month, day] = input.debtDueDate.split("-").map(Number);
    const parsed = new Date(year, month - 1, day);
    const sameDay = !Number.isNaN(parsed.getTime())
      && parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
    if (!sameDay) {
      throw new Error(`Такой даты не существует: ${input.debtDueDate}. Укажите дату в формате ГГГГ-ММ-ДД`);
    }
    debtDueDate = parsed;
  }

  const closed = await db.transaction(async (tx) => {
    // Re-read and lock the order inside the transaction, re-checking the
    // same deliveryStatus condition as the pre-check above. The earlier
    // select ran outside any transaction, so two concurrent completions
    // for the same order (a slow network retry firing twice, or the
    // mobile app's offline queue submitting a duplicate — see
    // Warehouse-Pro-Mobile's syncDeliveryActions) both pass it before
    // either commits. This lock makes the second one queue behind the
    // first and then see deliveryStatus already "delivered", so it fails
    // loudly here instead of deducting stock and recording a payment a
    // second time for goods and cash that only moved once.
    const [locked] = await tx.select({
      id: orders.id,
      total: orders.total, subtotal: orders.subtotal, discount: orders.discount,
      deliveryStatus: orders.deliveryStatus, warehouseId: orders.warehouseId, status: orders.status,
    }).from(orders)
      .where(and(
        eq(orders.id, input.orderId),
        eq(orders.tenantId, tenantId),
        eq(orders.courierId, courierId),
        isNull(orders.deletedAt),
      ))
      .for("update")
      .limit(1);
    if (!locked || (locked.deliveryStatus !== "assigned" && locked.deliveryStatus !== "out_for_delivery")) return true;
    // Статус — под тем же замком: отмена в ту же секунду не сбрасывает
    // deliveryStatus, и проверка выше её не видит (бизнес-аудит 19.11.2026).
    if (locked.status === "cancelled" || locked.status === "returned" || locked.status === "delivered") {
      throw new Error(`Заказ уже завершён (статус «${ORDER_STATUS_LABELS[locked.status]}») — повторное списание невозможно`);
    }
    orderTotal = Number(locked.total);
    order.subtotal = locked.subtotal;
    order.discount = locked.discount;
    /*
      Сумма заказа ДО этой доставки — снимком, а не чтением `order.total`
      потом.

      Ниже частичный возврат переписывает строку заказа, и `order` к тому
      моменту описывает уже новое состояние. В бою это сходило с рук
      случайно: драйвер отдаёт раскодированные копии, и прочитанный объект
      остаётся снимком. Стенд же возвращает саму строку таблицы — и в
      журнал правок уходило «было 380, стало 380».

      Полагаться на то, копия перед нами или ссылка, для записи в историю
      нельзя: она и заводится затем, чтобы показать РАЗНИЦУ.
    */
    const totalBeforeDelivery = String(locked.total);

    // Склад заказа — тот, где лежит его резерв.
    const whId = await orderWarehouseId(tx, tenantId, locked);

    const items = await tx.select().from(orderItems).where(eq(orderItems.orderId, input.orderId));

    // ── Handle stock based on result ──
    if (input.result === "paid" || input.result === "partial_paid") {
      // Full or partial delivery — deduct stock for ALL items
      for (const item of items) {
        const qty = Number(item.quantity);
        /*
          Увезли всё заказанное: со склада уходит столько же, сколько
          снимается с резерва.

          Здесь была самая живучая из складских бед: `reserved =
          GREATEST(0, reserved - qty)` без парной правки available. При
          просевшем резерве current_stock падал на qty, reserved замирал на
          нуле, а available не менялся — свободный остаток становился больше
          физического, и система разрешала продать то, чего нет. Молча:
          строка выглядела правдоподобной, недостача всплывала
          инвентаризацией. Тот же отказ описан выше на строке 331.

          Теперь available не правится вовсе, а выводится дверью из двух
          других колонок — разъехаться ему негде.
        */
        await shipStock(tx, {
          tenantId: tenantId, warehouseId: whId,
          items: [{ productId: item.productId, orderedQuantity: qty, deliveredQuantity: qty }],
          reason: "order_delivery", referenceId: order.id,
          notes: `Доставка ${order.orderNumber}`,
        });
      }
    } else if (input.result === "returned") {
      // Full return — release reserved stock (no current_stock change since it was reserved)
      for (const item of items) {
        const qty = Number(item.quantity);
        // Товар не уезжал, current_stock не меняется — резерв просто
        // возвращается в свободный остаток.
        await releaseStock(tx, {
          tenantId: tenantId, warehouseId: whId,
          items: [{ productId: item.productId, quantity: qty }],
        });
      }
    } else if (input.result === "partial_returned") {
      // Условие ветки требовало ещё и input.returnedItems, и запрос без
      // списка просто проваливался мимо всех трёх веток: склад не
      // трогался, движений не записывалось, а заказ ниже безусловно
      // становился delivered. Резерв оставался занят навсегда. Схема выше
      // такой запрос уже не пропускает — эта проверка стоит второй линией,
      // внутри транзакции, где решение о складе и принимается.
      if (!input.returnedItems?.length) {
        throw new Error("Для частичного возврата укажите, что именно вернулось");
      }
      // Partial return — deduct delivered qty, return undelivered qty
      const returnedMap = new Map(input.returnedItems.map(ri => [ri.itemId, ri.returnedQty]));
      // What's actually owed shrinks with what came back — accumulated
      // below and applied to orders.total after the loop, the same way
      // OrderService.applyPartialDelivery does for the operator/agent
      // flow. Without this the shop was being charged for goods that
      // never left the warehouse.
      let newSubtotal = 0;
      /*
        Строки «до» и «после» — для журнала правок.

        Операторский путь (OrderService.applyPartialDelivery) пишет такую
        запись, курьерский не писал ни одной: частичный возврат, сделанный
        курьером, не оставлял в истории заказа НИЧЕГО. На экране заказа
        сумма просто оказывалась меньше, чем в накладной, и объяснить это
        было нечем — ни причины, ни фотографий, ни кто это сделал.
      */
      const oldLines: Array<{ id: number; quantity: string; subtotal: string }> = [];
      const newLines: Array<{ id: number; quantity: string; subtotal: string }> = [];

      for (const item of items) {
        const qty = Number(item.quantity);
        const returnedQty = returnedMap.get(item.id) ?? 0;

        // Вернуть больше, чем было в заказе, нельзя. Без этой проверки
        // курьер обнулял заказ: при returnedQty=25 по строке из 10 и -3 по
        // строке из 5 заказ на 1800 записывался как 90, а при возврате
        // «25 из всего» subtotal уходил в минус (-5500) и попадал в SUM
        // отчёта P&L. Колонки DECIMAL без unsigned, отрицательное значение
        // сохраняется молча. Зеркало проверки из services/order.ts:304.
        if (returnedQty > qty) {
          throw new Error(
            `Возвращено больше, чем в заказе: «${await productLabel(tx, tenantId, Number(item.productId))}» — ${returnedQty} из ${qty}`,
          );
        }

        const deliveredQty = qty - returnedQty;
        const newLineSubtotal = Number(item.unitPrice) * deliveredQty;
        newSubtotal += newLineSubtotal;
        oldLines.push({ id: item.id, quantity: item.quantity, subtotal: item.subtotal });
        newLines.push({ id: item.id, quantity: deliveredQty.toFixed(2), subtotal: newLineSubtotal.toFixed(2) });

        if (deliveredQty > 0) {
          /*
            Частичная доставка: с резерва снимается всё, что держал заказ,
            а со склада уходит только увезённое. Невывезенная часть
            возвращается в свободный остаток сама — дверь считает его от
            новых значений.

            Раньше это писали выражением
            `available − deliveredQty + LEAST(qty, reserved)`, выведенным
            из инварианта вручную, и каждое из четырёх мест выводило его
            заново.
          */
          await shipStock(tx, {
            tenantId: tenantId, warehouseId: whId,
            items: [{ productId: item.productId, orderedQuantity: qty, deliveredQuantity: deliveredQty }],
            reason: "order_delivery", referenceId: order.id,
            notes: `Доставка ${order.orderNumber} (частичный возврат ${returnedQty})`,
          });
        } else {
          // Вернули всё — товар не уезжал, current_stock не меняется.
          await releaseStock(tx, {
            tenantId: tenantId, warehouseId: whId,
            items: [{ productId: item.productId, quantity: qty }],
          });
        }

        /*
          Строка заказа переписывается ЦЕЛИКОМ, а не только доставленным
          количеством.

          subtotal здесь не трогали, и строка оставалась стоить как
          заказанная, хотя сумма заказа уже уменьшилась. То есть
          SUM(order_items.subtotal) переставал сходиться с orders.total на
          одном и том же заказе.

          Три отчёта в analytics-router это обходили — считали выручку как
          `доставленное × цену` и написали в комментариях, почему. Два
          других не обошли: прогноз спроса (forecast-router) и «топ товаров»
          в телеграме брали subtotal как есть и показывали проданным то,
          что вернулось. Операторский путь строку переписывает
          (services/order.ts, applyPartialDelivery) — расходились именно
          два пути одной операции.
        */
        await tx.update(orderItems)
          .set({
            deliveredQuantity: String(deliveredQty),
            returnReason: input.returnReason ?? null,
            subtotal: newLineSubtotal.toFixed(2),
          })
          .where(eq(orderItems.id, item.id));
      }

      // Rescale the discount by the percentage it originally represented,
      // same as OrderService.applyPartialDelivery — subtracting the
      // original absolute discount from a shrunk subtotal unchanged could
      // drive the total negative.
      const originalSubtotal = Number(order.subtotal);
      const discountPct = originalSubtotal > 0 ? (Number(order.discount) / originalSubtotal) * 100 : 0;
      const newDiscount = newSubtotal * (discountPct / 100);
      orderTotal = Math.max(0, newSubtotal - newDiscount);
      await tx.update(orders).set({
        subtotal: newSubtotal.toFixed(2),
        discount: newDiscount.toFixed(2),
        total: orderTotal.toFixed(2),
      }).where(and(eq(orders.id, input.orderId), eq(orders.tenantId, tenantId)));

      /*
        Запись в журнал правок — та же, что пишет операторский путь.

        Курьер уменьшает сумму заказа, и до сих пор это не оставляло следа:
        в истории заказа пусто, кто и почему списал часть — неизвестно.
        Оператор ту же операцию логировал с причиной и фотографиями.

        Тип записи тот же — «partial_delivery», — чтобы экран истории не
        пришлось учить второму названию одного и того же события.
      */
      await tx.insert(orderAdjustments).values({
        tenantId: tenantId,
        orderId: order.id,
        adjustedBy: courierId,
        type: "partial_delivery",
        oldValue: { total: totalBeforeDelivery, items: oldLines },
        newValue: { total: orderTotal.toFixed(2), items: newLines },
        reason: input.returnReason ?? null,
        // Фотографий у курьерского пути нет: мобильное приложение их при
        // завершении доставки не шлёт (CompleteDeliveryInput). Ставить сюда
        // что-то другое значило бы выдать за доказательство то, чем оно не
        // является.
        photos: null,
      });
    }

    paidAmount = Number(input.paidAmount ?? 0);
    // Формат уже проверен схемой; здесь — вторая линия на случай, когда
    // процедуру вызывают в обход схемы, и явная граница по сумме заказа.
    // Раньше не было ни того ни другого: NaN проходил насквозь, платёж
    // молча не записывался (paidAmount > 0 — ложь при NaN), а заказ
    // закрывался как доставленный. Запас 20% — тот же, что в markDelivered:
    // округление вверх «на сдачу» бывает, оплата вдвое больше заказа — нет.
    if (!Number.isFinite(paidAmount) || paidAmount < 0) {
      throw new Error(`Некорректная сумма оплаты: «${input.paidAmount}». Введите число, разделитель — точка`);
    }
    /*
      Сверка с ОСТАТКОМ, а не с полной суммой заказа — та же правка, что
      в markDelivered выше. Прежнее `> orderTotal * 1.2` позволяло принять
      полную сумму по уже оплаченному заказу: заказ, проведённый второй
      раз, получал вторую запись на все деньги.
    */
    const priorPaid = await paidForOrder(tx, tenantId, order.id);
    if (paidAmount > 0) assertFitsRemainder(orderTotal, priorPaid, paidAmount);
    // Излишек сверх остатка — отдельной строкой по магазину, а не в этой:
    // строка по заказу больше остатка растворялась в GREATEST(0, …).
    const split = splitExcess(orderTotal, priorPaid, paidAmount);
    paidAmount = split.onOrder;

    // Долг считается от того, что осталось неоплаченным ПО ЗАКАЗУ ЦЕЛИКОМ,
    // а не только по этой доставке.
    debtAmount = orderTotal - priorPaid - paidAmount;

    // ── Determine final order status ──
    const deliveryResult = input.result;

    // Only a full return leaves the order undelivered. A partial return or a
    // partial payment still means goods were handed over, so the order is
    // "delivered" — what came back is recorded per line, and any unpaid
    // remainder lives on the payment row and the shop's debt.
    finalStatus = input.result === "returned" ? "returned" : "delivered";

    // ── Update order ──
    await tx.update(orders).set({
      status: finalStatus as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned",
      deliveryStatus: "delivered",
      deliveredAt: eventTime(input.recordedAt),
      deliveryResult,
      deliveryNotes: input.notes ? sanitizeString(input.notes) : null,
    }).where(and(eq(orders.id, input.orderId), eq(orders.tenantId, tenantId)));

    // ── Record payment ──
    if (paidAmount > 0) {
      await tx.insert(payments).values({
        tenantId: tenantId,
        shopId: order.shopId,
        orderId: order.id,
        amount: String(paidAmount),
        type: "payment",
        paymentMethod: input.paymentMethod,
        status: debtAmount > 0 ? "partially_paid" : "paid",
        totalOrderAmount: String(orderTotal),
        paidAmount: String(paidAmount),
        debtAmount: String(Math.max(0, debtAmount)),
        debtDueDate,
        paidAt: new Date(),
        notes: input.notes ? sanitizeString(input.notes) : null,
        createdBy: courierId,
      });
      if (split.excess > 0) await recordExcess(tx, tenantId, order.shopId, order, split.excess, courierId);
    }

    // Status and payment are both written; re-derive what the shop owes.
    await recalcShopDebt(tx, tenantId, order.shopId);

    // ── Create debt reminder if partial payment ──
    if (debtAmount > 0 && debtDueDate && input.debtDueDate) {
      // Курьер — полевой: срок в пределах отсрочки и не позже уже назначенного.
      await assertFieldDueDate(tx, tenantId, { shopId: order.shopId, orderId: order.id, dueDate: input.debtDueDate }, eventTime(input.recordedAt));
      await upsertDebtReminder(tx, tenantId, { shopId: order.shopId, orderId: order.id, amount: String(debtAmount), dueDate: debtDueDate });
    }
    return false;
  });
  if (closed) return late(true);
  await invalidateReports(tenantId, "delivery");

  // ── Notifications ──
  /*
    Заказ, от которого магазин отказался целиком, — не «доставлен», и долга по
    нему нет: Telegram писал «✅ доставлен… В долг: 1 500 000». Долг — остаток
    после ВСЕХ оплат: предоплату сообщение не вычитало.
  */
  const refused = input.result === "returned";
  const debt = refused ? 0 : Math.max(0, debtAmount);
  const sum = (n: number) => n.toLocaleString("ru");
  const inDebt = { ru: debt > 0 ? `, в долг ${sum(debt)}` : "", uz: debt > 0 ? `, qarzga ${sum(debt)}` : "" };
  const resultLabels: Record<string, string> = {
    paid: "100% оплачен",
    partial_paid: `частично оплачен: взято ${sum(paidAmount)}${inDebt.ru}`,
    returned: "товар вернулся на склад",
    partial_returned: `частичный возврат${inDebt.ru}`,
  };
  const resultLabelsUz: Record<string, string> = {
    paid: "100% to'langan",
    partial_paid: `qisman to'langan: ${sum(paidAmount)} olindi${inDebt.uz}`,
    returned: "tovar omborga qaytdi",
    partial_returned: `qisman qaytarish${inDebt.uz}`,
  };
  const delivered = {
    title: refused ? { ru: "Магазин вернул заказ", uz: "Do'kon buyurtmani qaytardi" } : { ru: "Заказ доставлен", uz: "Buyurtma yetkazildi" },
    message: { ru: `Заказ ${order.orderNumber} — ${resultLabels[input.result]}`, uz: `Buyurtma ${order.orderNumber} — ${resultLabelsUz[input.result]}` },
  };

  // Notify agent
  if (order.agentId) {
    await NotificationService.create(db, {
      tenantId: tenantId,
      userId: order.agentId,
      type: "order",
      title: delivered.title,
      message: delivered.message,
      link: `/orders/${order.id}`,
    });
    inBackground(sendPushToUser(order.agentId, {
      title: delivered.title.ru,
      body: `${order.orderNumber} — ${resultLabels[input.result]}`,
      data: { type: "order.delivered", orderId: input.orderId },
    }).catch(() => {}));
  }

  // Notify CEO
  const [ceo] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, "ceo"))).limit(1);
  if (ceo) {
    await NotificationService.create(db, {
      tenantId: tenantId,
      userId: ceo.id,
      type: "order",
      title: delivered.title,
      message: delivered.message,
      link: `/orders/${order.id}`,
    });
  }

  /*
    И в Telegram — агенту магазина: это ЕГО заказ закрылся, и по нему ему
    отвечать перед магазином. Офису — по правилам событий (умолчание: никому:
    полсотни закрытых заказов в день — это шум; директор видит их в вечерней
    сводке). После ответа: Telegram не на пути курьера.
  */
  inBackground((async () => {
    const [{ notifyEvent }, { tgMessages, fmtMoney }] = await Promise.all([import("./telegram-notify"), import("../lib/telegram")]);
    const [shop] = await db.select({ name: shops.name }).from(shops).where(eq(shops.id, order.shopId)).limit(1);
    const [courier] = await db.select({ name: users.name }).from(users).where(eq(users.id, courierId)).limit(1);
    const about = { number: order.orderNumber, shop: shop?.name ?? "Магазин", total: fmtMoney(orderTotal), courier: courier?.name };
    await notifyEvent({
      tenantId, event: "order.delivered", agentOnly: order.agentId ?? undefined,
      text: refused ? tgMessages.orderReturned({ ...about, reason: input.returnReason }) : tgMessages.orderDelivered({
        ...about, result: input.result === "partial_returned" ? "частичный возврат" : debt > 0 ? "частично оплачен" : "100% оплачен",
        paid: paidAmount > 0 ? fmtMoney(paidAmount) : null, debt: debt > 0 ? fmtMoney(debt) : null,
      }),
    });
  })().catch(e => logger.warn("order.delivered notify failed", { error: String(e) })));

  logger.info("delivery completed", { orderId: input.orderId, courierId, result: input.result, paidAmount });

  return { success: true, result: input.result, finalStatus };
}

export async function markFailed(db: Db, tenantId: number, courierId: number, input: MarkFailedInput) {
  const [order] = await db.select({ id: orders.id, status: orders.status, deliveryStatus: orders.deliveryStatus, orderNumber: orders.orderNumber }).from(orders)
    .where(and(
      eq(orders.id, input.orderId),
      eq(orders.tenantId, tenantId),
      eq(orders.courierId, courierId),
      inArray(orders.deliveryStatus, ["assigned", "out_for_delivery"]),
    )).limit(1);
  if (!order) {
    // Ответ на «не довёз» не дошёл до телефона, отметка ушла из очереди
    // повторно: заказ уже снят с курьера (courierId = null, failed). Это дубль,
    // а не отказ — иначе курьер видел красную строку «не назначен на вас» по
    // действию, которое проведено, и звонил в офис.
    const [failed] = await db.select({ id: orders.id }).from(orders)
      .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, tenantId), eq(orders.deliveryStatus, "failed"), isNull(orders.courierId)))
      .limit(1);
    if (failed) return { success: true, duplicate: true };
    throw new Error("Заказ не найден или не назначен на вас");
  }

  /*
    'returned' входит в список наравне с остальными двумя.

    Его тут не было, а у completeDelivery — есть. Заказ, по которому курьер
    уже отчитался возвратом, попадал сюда и получал status='new' прямым
    UPDATE-ом, минуя складскую разницу: при возврате резерв был снят, а
    новый статус его снова подразумевает — заказ оказывался в работе, не
    держа на складе ничего. Следующая доставка списывала товар, который за
    ним не числился.
  */
  if (order.status === "delivered" || order.status === "cancelled" || order.status === "returned") {
    throw new Error("Заказ уже завершён, отменён или возвращён — повторное действие невозможно");
  }

  const safeReason = input.reason ? sanitizeString(input.reason) : "";

  await db.transaction(async (tx) => {
    /*
      Запись — только из того состояния, которое проверено выше, тем же
      приёмом, что у completeDelivery (affectedRows === 1).

      Здесь стоял UPDATE по одному id (аудит 19.10.2026). Проверка выше идёт
      вне транзакции, и между ней и записью курьер — или повтор из офлайн-
      очереди телефона — успевал закрыть заказ доставкой. «Не довёз» тогда
      возвращал доставленный заказ в «новый»: долг магазина выпадал из
      расчёта, а следующая доставка списывала товар второй раз. Теперь такой
      UPDATE не находит строки, и отметка отказывает.
    */
    const [failedResult] = await tx.update(orders)
      .set({ deliveryStatus: "failed", status: "new", courierId: null })
      .where(and(
        eq(orders.id, input.orderId), eq(orders.tenantId, tenantId), eq(orders.courierId, courierId),
        inArray(orders.deliveryStatus, ["assigned", "out_for_delivery"]),
        notInArray(orders.status, ["delivered", "cancelled", "returned"]),
      ));
    if ((failedResult as { affectedRows?: number }).affectedRows !== 1) {
      throw new Error("Заказ уже завершён, отменён или возвращён — повторное действие невозможно");
    }

    // Курьер с заказа снят — кто ездил и почему не отдал, помнит журнал.
    await recordFailure(tx, tenantId, { orderId: order.id, courierId, reason: safeReason || null, at: eventTime(input.recordedAt) });

    // The reservation deliberately stays in place. The goods never left the
    // warehouse (current_stock is only touched on delivery) and the order goes
    // back to "new" for another delivery attempt, so it still owns them.
    // Releasing here made the same units sellable twice and drove `reserved`
    // negative once the retried delivery completed. Stock is returned only
    // when the order is cancelled or deleted.
  });
  await invalidateReports(tenantId, "delivery");

  const [ceo] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, "ceo")))
    .limit(1);

  if (ceo) {
    await NotificationService.create(db, {
      tenantId: tenantId,
      userId: ceo.id,
      type: "order",
      title: { ru: "Доставка не состоялась", uz: "Yetkazish amalga oshmadi" },
      message: { ru: `Заказ ${order.orderNumber}${safeReason ? ` — ${safeReason}` : ""}`, uz: `Buyurtma ${order.orderNumber}${safeReason ? ` — ${safeReason}` : ""}` },
      link: `/orders/${order.id}`,
    });

    // Push notification to CEO
    inBackground(sendPushToUser(ceo.id, {
      title: "Доставка не состоялась",
      body: `Заказ ${order.orderNumber}${safeReason ? ` — ${safeReason}` : ""}`,
      data: { type: "order.failed", orderId: input.orderId },
    }).catch(() => {}));
  }

  // Telegram: оператору и агенту магазина — разобраться сегодня, а не завтра.
  inBackground((async () => {
    const [{ notifyEvent }, { tgMessages, fmtMoney }] = await Promise.all([import("./telegram-notify"), import("../lib/telegram")]);
    const [full] = await db.select({ shopId: orders.shopId, agentId: orders.agentId, total: orders.total }).from(orders).where(eq(orders.id, input.orderId)).limit(1);
    const [shop] = full ? await db.select({ name: shops.name }).from(shops).where(eq(shops.id, full.shopId)).limit(1) : [];
    const [courier] = await db.select({ name: users.name }).from(users).where(eq(users.id, courierId)).limit(1);
    await notifyEvent({
      tenantId, event: "delivery.failed", agentOnly: full?.agentId ?? undefined,
      text: tgMessages.deliveryFailed({ number: order.orderNumber, shop: shop?.name ?? "Магазин", total: fmtMoney(full?.total ?? 0), reason: safeReason || null, courier: courier?.name }),
    });
  })().catch(e => logger.warn("delivery.failed notify failed", { error: String(e) })));

  logger.info("order delivery failed", { orderId: input.orderId, courierId, reason: input.reason });

  return { success: true };
}
