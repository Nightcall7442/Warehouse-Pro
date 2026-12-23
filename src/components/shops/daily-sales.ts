import { shiftDay } from "@/lib/date-range";

export type DaySales = { date: string; revenue: number; orders: number };

/**
 * Продажи по дням подряд, день без продаж — ноль.
 *
 * Сервер отдаёт только дни с заказами. Магазин берёт товар раз в неделю, и
 * линия через четыре таких дня рисовала продажи каждый день месяца.
 */
export function dailySales(rows: DaySales[], today: string, days = 30): DaySales[] {
  const by = new Map(rows.map(r => [r.date, r]));
  // Край окна у сервера — «30 суток назад», то есть середина 31-го дня: его сумму не теряем.
  const first = rows.reduce((a, r) => (r.date < a ? r.date : a), shiftDay(today, 1 - days));
  const last = rows.reduce((a, r) => (r.date > a ? r.date : a), today);
  const out: DaySales[] = [];
  for (let day = first; day <= last; day = shiftDay(day, 1)) out.push(by.get(day) ?? { date: day, revenue: 0, orders: 0 });
  return out;
}
