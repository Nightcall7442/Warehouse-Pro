import { and, eq, inArray, isNull } from "drizzle-orm";
import { orders } from "@db/schema";
import { inBackground } from "../lib/graceful-shutdown";
import { logger } from "../lib/logger";
import { holdsStock, OPEN_ORDER_STATUSES } from "../lib/order-status";
import { tgEscape } from "../lib/telegram";
import { NotificationService } from "./NotificationService";
import type { Db } from "./order-shared";

/*
  Что курьер должен узнать, пока он в дороге.

  Рейс из двадцати заказов назначался ему молча — слово было только у
  назначения по одному. И так же молча заказ с рейса снимали: офис отменял его,
  а курьер вёз товар в магазин, который уже ничего не ждёт (аудит 24.12.2026).
*/
export interface RoadOrder { id: number; orderNumber: string; status: string; deliveryStatus: string; courierId: number | null }

/** Почему заказ больше не везут. */
export type CalledOff = "cancelled" | "returned" | "deleted";

const WHY: Record<CalledOff, { ru: string; uz: string }> = {
  cancelled: { ru: "отменён", uz: "bekor qilindi" },
  returned:  { ru: "возвращён", uz: "qaytarildi" },
  deleted:   { ru: "удалён", uz: "o'chirildi" },
};

/** Заказ у курьера на руках или ждёт, что он его возьмёт. */
export function isOnTheRoad(o: RoadOrder): boolean {
  return o.courierId != null && holdsStock(o.status) && (o.deliveryStatus === "assigned" || o.deliveryStatus === "out_for_delivery");
}

/** Заказы, как они были до назначения: по ним видно, что в рейсе новое и у кого забрали. */
export async function ordersBeforeRun(db: Db, tenantId: number, orderIds: number[]): Promise<RoadOrder[]> {
  if (orderIds.length === 0) return [];
  return db.select({ id: orders.id, orderNumber: orders.orderNumber, status: orders.status, deliveryStatus: orders.deliveryStatus, courierId: orders.courierId })
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), inArray(orders.id, orderIds), inArray(orders.status, OPEN_ORDER_STATUSES), isNull(orders.deletedAt)));
}

/** Рейс назначили одним действием — и сообщение одно, а не по одному на заказ. */
export async function tellRun(db: Db, tenantId: number, courierId: number, before: RoadOrder[]): Promise<void> {
  const count = before.filter(o => !(isOnTheRoad(o) && Number(o.courierId) === courierId)).length;
  if (count > 0) {
    const title = { ru: "Вам назначены доставки", uz: "Sizga yetkazishlar tayinlandi" };
    const message = { ru: `Новых заказов: ${count}`, uz: `Yangi buyurtmalar: ${count}` };
    await tell(db, tenantId, courierId, title, message);
  }
  await tellHandedOver(db, tenantId, courierId, before);
}

/** Заказ отдали другому: прежний курьер не должен его везти. */
export async function tellHandedOver(db: Db, tenantId: number, newCourierId: number, before: RoadOrder[]): Promise<void> {
  const taken = new Map<number, string[]>();
  for (const o of before) {
    if (!isOnTheRoad(o) || Number(o.courierId) === newCourierId) continue;
    taken.set(Number(o.courierId), [...(taken.get(Number(o.courierId)) ?? []), o.orderNumber]);
  }
  for (const [courierId, numbers] of taken) {
    await tell(db, tenantId, courierId,
      { ru: "Заказ передан другому курьеру", uz: "Buyurtma boshqa kuryerga berildi" },
      { ru: `Не везите: ${numbers.join(", ")}`, uz: `Olib bormang: ${numbers.join(", ")}` });
  }
}

/** Заказ снят с дороги — курьеру, пока он не доехал. */
export async function tellCalledOff(db: Db, tenantId: number, order: RoadOrder | null, why: CalledOff): Promise<void> {
  if (!order || !isOnTheRoad(order)) return;
  await tell(db, tenantId, Number(order.courierId),
    { ru: `Не везите заказ ${order.orderNumber}`, uz: `${order.orderNumber} buyurtmasini olib bormang` },
    { ru: `Заказ ${WHY[why].ru} — магазин его не ждёт`, uz: `Buyurtma ${WHY[why].uz} — do'kon uni kutmayapti` });
}

/** Русский и узбекский — всегда парой: уведомление показывают на языке экрана. */
type Pair = { ru: string; uz: string };

/** В приложение, на экран телефона и в Telegram; два последних — после ответа: офис их не ждёт. */
async function tell(db: Db, tenantId: number, courierId: number, title: Pair, message: Pair): Promise<void> {
  await NotificationService.create(db, { tenantId, userId: courierId, type: "order", link: "/deliveries", title, message });
  inBackground(import("./push-service")
    .then(({ sendPushToUser }) => sendPushToUser(courierId, { title: title.ru, body: message.ru, data: { type: "delivery" } }))
    .catch(() => { /* push — не единственный путь */ }));
  inBackground(import("./telegram-notify")
    .then(({ notifyEvent }) => notifyEvent({
      tenantId, event: "delivery.assigned", onlyUserId: courierId,
      text: `🚚 <b>${tgEscape(title.ru)}</b>\n${tgEscape(message.ru)}`,
    }))
    .catch(e => logger.warn("courier notice: telegram failed", { courierId, error: String(e) })));
}
