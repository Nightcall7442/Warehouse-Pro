import { inBackground } from "./lib/graceful-shutdown";
import { z } from "zod";
import { createRouter, courierQuery, operatorQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { markDelivered, completeDelivery, markFailed } from "./services/courier-delivery";
import { orders, settings, shops, users, orderItems, payments, products } from "@db/schema";
import { onTheRoad, OPEN_ORDER_STATUSES } from "./lib/order-status";
import { eq, and, sql, desc } from "drizzle-orm";
import { sseBus } from "./lib/sse";
import { logger } from "./lib/logger";
import { NotificationService } from "./services/NotificationService";
import { recordedAtInput } from "./lib/event-time";
import { photoRef } from "./lib/photo-url";
import { tellHandedOver } from "./services/courier-notice";
import { linesOfOrders } from "./services/route-lines";

export const courierRouter = createRouter({
  /*
    Курьеру — его заказы, офису — всё, что сейчас едет по организации. Офис
    видел только «назначен», и плитка «В пути» у него всегда показывала ноль.

    Предел с запасом: из пятидесяти новых выпадали самые старые — те, что
    ждут доставки дольше всех.

    withItems — просьба телефона: состав едет вместе со списком и лежит у
    курьера без связи. По одному заказу его пришлось бы открывать заранее.
  */
  listMyDeliveries: courierQuery.input(z.object({ withItems: z.boolean().optional() }).optional()).query(async ({ ctx, input }) => {
    const tenantId = ctx.tenant.id;
    const db = getDb();
    const own = ctx.user.role === "courier";
    const rows = await db.select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      deliveryStatus: orders.deliveryStatus,
      total: orders.total,
      subtotal: orders.subtotal,
      discount: orders.discount,
      // Уже заплачено (как в services/payment, paidForOrder): у двери берут
      // остаток, а на карточке стояла полная сумма.
      paidTotal: sql<string>`COALESCE((
        SELECT SUM(pay.amount) FROM ${payments} pay
        WHERE pay.order_id = ${orders.id} AND pay.tenant_id = ${tenantId} AND pay.type = 'payment'
      ), 0)`,
      totalWeightKg: sql<string>`COALESCE((
        SELECT SUM(CAST(oi.quantity AS DECIMAL(15,3)) * CAST(COALESCE(p.unit_weight, '1') AS DECIMAL(15,3)))
        FROM ${orderItems} oi
        LEFT JOIN ${products} p ON p.id = oi.product_id
        WHERE oi.order_id = ${orders.id}
      ), 0)`,
      shopId: orders.shopId,
      shopName: shops.name,
      shopPhone: shops.phone,
      // По витрине магазин узнают быстрее, чем по адресу. Ссылкой, а не снимком.
      shopPhotoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt),
      // Дальше этого срок доплаты назначает офис (order-shared, assertFieldDueDate).
      // Телефон проверяет сам: без связи отказ пришёл бы, когда курьер уехал.
      graceDays: sql<number>`COALESCE(${shops.paymentGraceDays}, (
        SELECT cfg.overdue_grace_days FROM ${settings} cfg WHERE cfg.tenant_id = ${tenantId} LIMIT 1
      ), 14)`.mapWith(Number),
      shopAddress: shops.address,
      shopCity: shops.city,
      shopGpsLat: shops.gpsLat,
      shopGpsLng: shops.gpsLng,
      courierName: users.name,
      // Что агент обещал магазину и просил передать: к какому часу, чем платят,
      // «вход со двора». В списке этого не было — узнавали звонком.
      promisedDeliveryAt: orders.promisedDeliveryAt,
      paymentMethod: orders.paymentMethod,
      notes: orders.notes,
      createdAt: orders.createdAt,
      deliveredAt: orders.deliveredAt,
    })
      .from(orders)
      .leftJoin(shops, and(eq(orders.shopId, shops.id), eq(shops.tenantId, tenantId)))
      .leftJoin(users, and(eq(users.id, orders.courierId), eq(users.tenantId, tenantId)))
      .where(and(...onTheRoad(tenantId), own ? eq(orders.courierId, ctx.user.id) : undefined))
      .orderBy(desc(orders.createdAt))
      .limit(300);
    if (!own || !input?.withItems) return rows;
    const lines = await linesOfOrders(db, tenantId, rows.map(r => r.id));
    return rows.map(row => ({ ...row, items: lines.get(row.id) ?? [] }));
  }),

  assignCourier: operatorQuery
    .input(z.object({ orderId: z.number().int().positive(), courierId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();

      const [order] = await db.select({ id: orders.id, status: orders.status, deliveryStatus: orders.deliveryStatus, courierId: orders.courierId, shopId: orders.shopId, orderNumber: orders.orderNumber }).from(orders)
        .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id)))
        .limit(1);
      if (!order) throw new Error("Заказ не найден");
      /*
        Курьера цепляют, пока заказ ОТКРЫТ, а не только пока он «новый».

        Здесь стояло «только новый или в обработке» — и это ломало обычный ход
        работы: заказы собирают в погрузочный лист, статус становится
        «отгружен», и ровно в этот момент их отдают курьеру. Назначить его было
        уже нельзя.

        Хуже, что рядом массовое назначение (order.bulkAssignCourier) с самого
        начала работало по всем открытым статусам. Один и тот же заказ можно
        было отдать курьеру галочкой в списке и нельзя — из его же карточки.

        Закрытый заказ курьеру не отдают: доставленный уже доехал, отменённый
        никуда не едет, возвращённый вернулся.
      */
      if (!OPEN_ORDER_STATUSES.includes(order.status as (typeof OPEN_ORDER_STATUSES)[number])) {
        throw new Error("Заказ уже закрыт — курьера назначают, пока он в работе");
      }

      const [courier] = await db.select().from(users)
        .where(and(eq(users.id, input.courierId), eq(users.tenantId, ctx.tenant.id), eq(users.role, "courier")))
        .limit(1);
      if (!courier) throw new Error("Курьер не найден");

      await db.update(orders)
        .set({ courierId: input.courierId, deliveryStatus: "assigned" })
        .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id)));

      const [shop] = await db.select({ name: shops.name }).from(shops)
        .where(eq(shops.id, order.shopId)).limit(1);

      await NotificationService.create(db, {
        tenantId: ctx.tenant.id,
        userId: input.courierId,
        type: "order",
        title: { ru: "Назначен заказ на доставку", uz: "Yetkazishga buyurtma tayinlandi" },
        message: { ru: `Заказ ${order.orderNumber} → ${shop?.name ?? "Магазин"}`, uz: `Buyurtma ${order.orderNumber} → ${shop?.name ?? "Do'kon"}` },
        link: "/deliveries",
      });
      await tellHandedOver(db, ctx.tenant.id, input.courierId, [order]);

      // Push курьеру — после ответа: оператор не ждёт Expo.
      inBackground(import("./services/push-service").then(({ sendPushToUser }) => sendPushToUser(input.courierId, {
        title: "Назначен заказ на доставку",
        body: `Заказ ${order.orderNumber} → ${shop?.name ?? "Магазин"}`,
        data: { type: "delivery", orderId: input.orderId },
      })).catch(() => { /* push is non-critical */ }));

      sseBus.emit({
        type: "notification.new",
        tenantId: ctx.tenant.id,
        userId: input.courierId,
        data: { title: "Назначен заказ на доставку", orderNumber: order.orderNumber },
      });

      // Только назначенному курьеру: остальным это не новость, а шум.
      // Тоже после ответа — Telegram не на пути назначения.
      inBackground(Promise.all([import("./services/telegram-notify"), import("./telegram-router")]).then(([{ notifyEvent }, { tgEscape: esc }]) => notifyEvent({
        tenantId: ctx.tenant.id,
        event: "delivery.assigned",
        onlyUserId: input.courierId,
        text: `🚚 <b>Назначена доставка</b>
📋 ${esc(order.orderNumber)}
🏪 ${esc(shop?.name ?? "Магазин")}`,
      })).catch(e => logger.warn("delivery.assigned notify failed", { error: String(e) })));

      logger.info("courier assigned", { orderId: input.orderId, courierId: input.courierId });

      return { success: true };
    }),

  markOutForDelivery: courierQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const courierId = ctx.user.id;

      const [order] = await db.select({ id: orders.id, orderNumber: orders.orderNumber, shopId: orders.shopId, status: orders.status, deliveryStatus: orders.deliveryStatus }).from(orders)
        .where(and(
          eq(orders.id, input.orderId),
          eq(orders.tenantId, ctx.tenant.id),
          eq(orders.courierId, courierId),
          eq(orders.deliveryStatus, "assigned"),
        )).limit(1);
      if (!order) {
        // Повтор из очереди: заказ уже в пути или уже довезён этим курьером.
        const [mine] = await db.select({ deliveryStatus: orders.deliveryStatus }).from(orders)
          .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id), eq(orders.courierId, courierId),
            sql`${orders.deliveryStatus} IN ('out_for_delivery', 'delivered')`)).limit(1);
        if (mine) return { success: true, duplicate: true };
        throw new Error("Заказ не найден или не назначен на вас");
      }

      await db.update(orders)
        .set({ deliveryStatus: "out_for_delivery" })
        .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id)));

      return { success: true };
    }),

  markDelivered: courierQuery
    .input(z.object({
      orderId: z.number().int().positive(),
      cashAmount: z.string().regex(/^\d+(\.\d{1,2})?$/, "Неверный формат суммы").optional(),
      recordedAt: recordedAtInput,
    }))
    .mutation(({ input, ctx }) => markDelivered(getDb(), ctx.tenant.id, ctx.user.id, input)),

  // ── Complete Delivery with payment/return status ────────────────────────────
  completeDelivery: courierQuery
    .input(z.object({
      orderId: z.number().int().positive(),
      recordedAt: recordedAtInput,
      result: z.enum(["paid", "partial_paid", "returned", "partial_returned"]),
      // Формат тот же, что у cashAmount в markDelivered выше. Раньше поле было
      // просто z.string(): курьер набирал «50,000» (запятая — привычный
      // разделитель разрядов), Number("50,000") давал NaN, и дальше
      // debtAmount = total − NaN = NaN, `paidAmount > 0` — ложь, платёж не
      // записывался вовсе, а заказ при этом становился delivered и склад
      // списывался. Долг магазина пересчитывался так, будто денег не приносили.
      paidAmount: z.string().regex(/^\d+(\.\d{1,2})?$/, "Неверный формат суммы").optional(),
      paymentMethod: z.enum(["cash", "card", "transfer"]).default("cash"),
      // Колонка debt_due_date — DATE. Свободная строка вроде «15.09.2026» или
      // «15/09/26» превращалась в Invalid Date, драйвер писал NULL в NOT NULL
      // колонку debt_reminders.due_date и вся транзакция откатывалась: курьер
      // не мог закрыть доставку вообще и видел непонятную ошибку драйвера.
      debtDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД").optional(),
      returnReason: z.string().max(200).optional(), // for returned/partial_returned
      returnedItems: z.array(z.object({          // for partial_returned
        itemId: z.number(),
        // .min(0) обязателен: без него отрицательное возвращённое количество
        // превращается в доставленное БОЛЬШЕ заказанного (qty - (-3) = qty + 3),
        // и со склада списывается товар, которого в заказе не было. Верхняя
        // граница проверяется на сервере против фактического количества строки —
        // здесь она неизвестна. Операторский путь имеет обе проверки
        // (order-router.ts:550 и services/order.ts:304), курьерский не имел ни
        // одной, хотя роль курьера — наименее доверенная из всех.
        returnedQty: z.number().min(0, "Возвращённое количество не может быть отрицательным"),
      })).optional(),
      notes: z.string().max(500).optional(),
    }).superRefine((v, ctx) => {
      // «Частичный возврат» без списка возвращённых позиций — запрос, который
      // нечем исполнить. Раньше он проходил: ни одна из трёх веток обработки
      // склада не срабатывала (условие ветки требовало returnedItems), заказ
      // всё равно становился delivered, долг пересчитывался, а резерв по
      // заказу оставался в reserved навсегда — освободить его больше некому,
      // заказ уже завершён. available занижен, current_stock завышен, и
      // расхождение всплывает только при инвентаризации.
      //
      // Экран мобилки список всегда шлёт, поэтому проверка стоит на сервере:
      // до неё доходит запрос, отправленный мимо экрана.
      if (v.result === "partial_returned" && !v.returnedItems?.length) {
        ctx.addIssue({
          code: "custom",
          path: ["returnedItems"],
          message: "Для частичного возврата укажите, что именно вернулось",
        });
      }
    }))
    .mutation(({ input, ctx }) => completeDelivery(getDb(), ctx.tenant.id, ctx.user.id, input)),

  markFailed: courierQuery
    .input(z.object({
      orderId: z.number().int().positive(),
      reason: z.string().max(500).optional(),
      recordedAt: recordedAtInput,
    }))
    .mutation(({ input, ctx }) => markFailed(getDb(), ctx.tenant.id, ctx.user.id, input)),
});
