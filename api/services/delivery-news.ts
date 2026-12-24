import { and, eq } from "drizzle-orm";
import { shops, users } from "@db/schema";
import { handbackReason, type Lang } from "@contracts/entity-labels";
import { inBackground } from "../lib/graceful-shutdown";
import { logger } from "../lib/logger";
import { NotificationService } from "./NotificationService";
import { sendPushToUser } from "./push-service";
import type { Db } from "./order-shared";

/*
  Чем закончилась доставка — агенту магазина и директору.

  Отметок у курьера две, быстрая «Доставлен» и подробная, и рассказывали они
  разное. После быстрой агент не узнавал ничего, хотя заказ его и отвечать перед
  магазином ему. Подробная подбирала слова по нажатой кнопке, а не по деньгам:
  «Оплачено» без суммы уходило агенту как «100% оплачен», а магазин оставался
  должен всё. Теперь сообщение одно на обе отметки, и говорят в нём суммы.
*/
export interface ClosedDelivery {
  order: { id: number; orderNumber: string; shopId: number; agentId: number | null };
  courierId: number;
  /** Сколько стоит заказ — уже без того, что вернулось. */
  total: number;
  /** Взято у двери по этому заказу. */
  taken: number;
  /** Сколько осталось после ВСЕХ оплат: предоплату сообщение когда-то не вычитало. */
  debt: number;
  /** Что курьер увёз обратно. */
  back?: "all" | "part";
  /** Почему увёз: код телефона или свои слова. */
  reason?: string;
}

const WORDS = {
  ru: {
    paid: "100% оплачен", partly: "частично оплачен", unpaid: "без оплаты",
    taken: (x: string) => `взято ${x}`, debt: (x: string) => `в долг ${x}`,
    backPart: "частичный возврат", backAll: "товар вернулся на склад",
  },
  uz: {
    paid: "100% to'langan", partly: "qisman to'langan", unpaid: "to'lovsiz",
    taken: (x: string) => `${x} olindi`, debt: (x: string) => `qarzga ${x}`,
    backPart: "qisman qaytarish", backAll: "tovar omborga qaytdi",
  },
};

const sum = (n: number) => n.toLocaleString("ru");
const phrase = (...parts: string[]) => parts.filter(Boolean).join(" · ");

/** Рассчитались ли — по остатку. Предоплата тоже оплата, даже если у двери не взяли ничего. */
const settled = ({ total, debt }: ClosedDelivery, lang: Lang) =>
  WORDS[lang][debt <= 0 ? "paid" : total > debt ? "partly" : "unpaid"];

/** Что вернулось и почему; без возврата — пусто. */
const returned = ({ back, reason }: ClosedDelivery, lang: Lang) =>
  back ? phrase(WORDS[lang][back === "all" ? "backAll" : "backPart"], handbackReason(reason, lang)) : "";

/** «частично оплачен: взято 35 000, в долг 25 000 · частичный возврат · Не влезло в машину». */
function ending(d: ClosedDelivery, lang: Lang): string {
  // Заказ вернулся целиком: платить не за что, и о деньгах ни слова.
  if (d.back === "all") return returned(d, lang);
  const w = WORDS[lang];
  const money = settled(d, lang) + (d.taken > 0 ? `: ${w.taken(sum(d.taken))}` : "") + (d.debt > 0 ? `, ${w.debt(sum(d.debt))}` : "");
  return phrase(money, returned(d, lang));
}

/**
 * Кому: агенту заказа и директору, каждому один раз. Кто отметил сам, тот и так
 * знает. Директору на экран приходила только быстрая отметка, а новое приложение
 * шлёт все подробными: без push от обеих он перестал бы узнавать о доставках.
 */
async function listeners(db: Db, tenantId: number, { order, courierId }: ClosedDelivery): Promise<number[]> {
  const [ceo] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, "ceo"), eq(users.status, "active"))).limit(1);
  return [...new Set([order.agentId, ceo?.id])].filter((id): id is number => id != null && id !== courierId);
}

/** Рассказать о закрытой доставке. Вызывать после записи в базу: сообщение об откатившейся уже не вернуть. */
export async function tellClosed(db: Db, tenantId: number, closed: ClosedDelivery): Promise<void> {
  const { order, courierId, back } = closed;
  const people = await listeners(db, tenantId, closed);

  // Заказ, от которого отказались целиком, — не «доставлен».
  const title = back === "all" ? { ru: "Магазин вернул заказ", uz: "Do'kon buyurtmani qaytardi" } : { ru: "Заказ доставлен", uz: "Buyurtma yetkazildi" };
  const message = { ru: `Заказ ${order.orderNumber} — ${ending(closed, "ru")}`, uz: `Buyurtma ${order.orderNumber} — ${ending(closed, "uz")}` };
  for (const userId of people) {
    await NotificationService.create(db, { tenantId, userId, type: "order", title, message, link: `/orders/${order.id}` });
    inBackground(sendPushToUser(userId, {
      title: title.ru,
      body: `${order.orderNumber} — ${ending(closed, "ru")}`,
      data: { type: "order.delivered", orderId: order.id },
    }).catch(() => {}));
  }

  /*
    И в Telegram — агенту магазина: это ЕГО заказ закрылся. Офису — по правилам
    событий, по умолчанию никому: полсотни закрытых заказов в день — это шум,
    директор видит их в вечерней сводке. После ответа: Telegram не на пути
    курьера. Заказ без агента — ни одному агенту: пустой agentOnly значит «всем».
  */
  inBackground((async () => {
    const [{ notifyEvent }, { tgMessages, fmtMoney }] = await Promise.all([import("./telegram-notify"), import("../lib/telegram")]);
    const [shop] = await db.select({ name: shops.name }).from(shops).where(and(eq(shops.id, order.shopId), eq(shops.tenantId, tenantId))).limit(1);
    const [courier] = await db.select({ name: users.name }).from(users).where(and(eq(users.id, courierId), eq(users.tenantId, tenantId))).limit(1);
    const about = { number: order.orderNumber, shop: shop?.name ?? "Магазин", total: fmtMoney(closed.total), courier: courier?.name };
    await notifyEvent({
      tenantId, event: "order.delivered", agentOnly: people.find(id => id === order.agentId) ?? 0,
      text: back === "all" ? tgMessages.orderReturned({ ...about, reason: handbackReason(closed.reason) }) : tgMessages.orderDelivered({
        ...about, result: phrase(settled(closed, "ru"), returned(closed, "ru")),
        paid: closed.taken > 0 ? fmtMoney(closed.taken) : null, debt: closed.debt > 0 ? fmtMoney(closed.debt) : null,
      }),
    });
  })().catch(e => logger.warn("order.delivered notify failed", { error: String(e) })));
}
