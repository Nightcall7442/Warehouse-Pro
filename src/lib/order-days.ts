import { bizDay } from "@/lib/business-time";

/**
 * Заказы агента: наборы состояний для отбора и разбивка по дням.
 *
 * Те же слова, те же наборы и та же сумма дня, что в приложении на телефоне
 * (Warehouse-Pro-Mobile, src/lib/order-days.ts): агент с приложением и агент с
 * браузером говорят с офисом об одних и тех же числах.
 */
export const ORDER_FILTERS = ["all", "new", "hold", "work", "done", "off"] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

type OrderStatus = "new" | "pending" | "processing" | "shipped" | "delivered" | "cancelled" | "returned";

/** «В работе» — принят и едет: агенту эти два состояния говорят одно — ждать. */
export const FILTER_STATUSES: Record<Exclude<OrderFilter, "all">, OrderStatus[]> = {
  new: ["new"],
  hold: ["pending"],
  work: ["processing", "shipped"],
  done: ["delivered"],
  off: ["cancelled", "returned"],
};

interface Listed { status: string; total: string | number | null; createdAt: string | Date | null }

export interface OrderDay<T> {
  /** День по часам организации; пусто — у заказа нет даты. */
  day: string;
  items: T[];
  /** Отменённый и возвращённый — не деньги дня: их в сумме нет. */
  sum: number;
}

/**
 * Порядок берётся из самого списка: сервер уже отдал заказы от свежих к
 * старым, повторная сортировка разошлась бы с ним на заказах одной минуты.
 */
export function ordersByDay<T extends Listed>(orders: readonly T[]): OrderDay<T>[] {
  const days: OrderDay<T>[] = [];
  for (const order of orders) {
    const day = order.createdAt ? bizDay(order.createdAt) : "";
    let last = days[days.length - 1];
    if (last?.day !== day) days.push(last = { day, items: [], sum: 0 });
    last.items.push(order);
    if (!(FILTER_STATUSES.off as string[]).includes(order.status)) last.sum += Number(order.total) || 0;
  }
  return days;
}
