import { startOfMonth, startOfWeek, subDays } from "date-fns";
import { bizNow, format } from "@/lib/business-time";
import { dayText, rangeText } from "@/lib/date-range";
import { labelled, ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL } from "@/lib/entity-labels";
import type { OrderSortKey, OrderSortDir } from "@contracts/order-list";
import { CLOSED_ORDER_STATUSES, OPEN_ORDER_STATUSES } from "@contracts/constants";

/*
  Что показывает страница «Заказы» — один расчёт на таблицу, плитки,
  «По агентам» и выгрузки.

  ── Что было ────────────────────────────────────────────────────────────────

  Поле «с» стояло на первом числе месяца, и этот период уходил в КАЖДЫЙ запрос
  страницы: во «Активные», в очереди «Ожидает» и «Ждут расчёта», в их числа.
  С первого числа всё, что оформили в прошлом месяце и ещё не закрыли, молча
  пропадало из работы: вечерняя проверка по справке («Ожидает = 0», «Ждут
  расчёта = 0») показывала ложный ноль, а «Контроль» — деньги у курьеров.

  Выгрузки жили отдельной копией: брали только два поля дат и не знали ни
  вкладки, ни статуса, ни агента, ни поиска, ни чипов «Сегодня»/«Вчера» —
  таблица показывала одно, файл уносил другое. «Эта неделя» начиналась с
  воскресенья, «Вчера» захватывало и сегодня.

  ── Что теперь ──────────────────────────────────────────────────────────────

  Очередь — это работа, у неё нет периода: «Активные», «Ожидает», «Ждут
  расчёта» и прочие открытые статусы видны целиком, пока человек САМ не
  выбрал даты или чип. Период по умолчанию (месяц) остался там, где он
  отчёт: «Архив» и плитки «Всего», «Доставлены», «Отменены», сумма.
  Выгрузка берёт ровно те же условия, что таблица.

  С 29.09.2026 всё это живёт в адресе страницы (pages/Orders.tsx), а список
  ещё и сортируется по столбцу. Порядок — такая же часть «того, что на
  экране», как фильтр: файл, отсортированный иначе, чем таблица, заставляет
  человека искать в нём те же строки заново. Поэтому сортировка идёт сюда же,
  в list, и выгрузка получает её тем же путём, что и условия.
*/

export type OrdersView = {
  section: "active" | "archive";
  /** Статус с плитки или из выпадашки; "money" — очередь «Ждут расчёта». */
  status: string;
  chips: { datePreset?: string; status?: string; paymentMethod?: string };
  /** Даты, которые человек выбрал сам; "" — не выбирал. */
  dateFrom: string;
  dateTo: string;
  search: string;
  agentIds: number[];
  /** Курьер: вечерняя сдача — его заказы, ждущие расчёта (ссылка из «Контроля»). */
  courierId?: number;
  /** Столбец и направление; без них — как было: новые сверху. */
  sortBy?: OrderSortKey;
  sortDir?: OrderSortDir;
};

/*
  На какой вкладке лежат заказы с таким статусом.

  Вкладка сужает список на сервере: «Активные» — только незакрытые, «Архив» —
  только закрытые. Плитка «Доставлены 57», нажатая на «Активных», просила
  «незакрытые И доставленные» — и под числом 57 стояло «Нет заказов». Туда же
  вели строки «Статусы заказов» на Главной: ссылка без вкладки открывает
  «Активные». Статус теперь главнее: выбран закрытый — показывается архив,
  открытый — работа; снят — вкладка снова та, что выбрал человек.
*/
export function sectionFor(section: OrdersView["section"], status: string): OrdersView["section"] {
  if ((CLOSED_ORDER_STATUSES as readonly string[]).includes(status)) return "archive";
  if ((OPEN_ORDER_STATUSES as readonly string[]).includes(status)) return "active";
  return section;
}

type Period = { dateFrom?: string; dateTo?: string };
type ListStatus = "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned";
type PaymentMethod = "cash" | "card" | "transfer" | "debt";

const day = (d: Date) => format(d, "yyyy-MM-dd");

/** Отчётный период по умолчанию — с первого числа по сегодня. */
export function monthToDate(today: Date): Required<Period> {
  return { dateFrom: day(startOfMonth(today)), dateTo: day(today) };
}

/** Период чипа. Неделя — с понедельника: так её считают здесь все, кроме getDay(). */
export function presetPeriod(preset: string | undefined, today: Date): Required<Period> | null {
  switch (preset) {
    case "today": return { dateFrom: day(today), dateTo: day(today) };
    case "yesterday": { const y = day(subDays(today, 1)); return { dateFrom: y, dateTo: y }; }
    case "week": return { dateFrom: day(startOfWeek(today, { weekStartsOn: 1 })), dateTo: day(today) };
    case "month": return monthToDate(today);
    default: return null;
  }
}

/** Выбранное человеком поверх умолчания: пустое поле берёт своё из fallback. */
function withFallback(v: OrdersView, fallback: Period): Period {
  return { dateFrom: v.dateFrom || fallback.dateFrom, dateTo: v.dateTo || fallback.dateTo };
}

/** `today` — «сейчас» по Ташкенту: чипы и месяц считаются от его полуночи, а не от часов устройства. */
export function ordersQuery(v: OrdersView, today: Date = bizNow()) {
  const preset = presetPeriod(v.chips.datePreset, today);
  const awaitingMoney = v.status === "money";
  const status = (v.chips.status ?? (awaitingMoney ? "" : v.status)) || undefined;
  // Очередь «Ждут расчёта» и вкладка «Активные» — работа: без периода по умолчанию.
  const isQueue = awaitingMoney || v.section === "active";
  const period = preset ?? withFallback(v, isQueue ? {} : monthToDate(today));
  const narrow = {
    search: v.search || undefined,
    agentIds: v.agentIds.length > 0 ? v.agentIds : undefined,
    courierId: v.courierId,
    paymentMethod: v.chips.paymentMethod as PaymentMethod | undefined,
  };
  const list = {
    ...narrow,
    ...period,
    status: status as ListStatus | undefined,
    // Вкладка сужает статус, а не заменяет: см. OrderService.list.
    archived: v.section === "archive",
    awaitingMoney: awaitingMoney || undefined,
    sortBy: v.sortBy,
    sortDir: v.sortDir,
  };
  return {
    /** Таблица, доска — и Excel/PDF: выгрузка обязана унести то, что на экране. */
    list,
    /*
      Плитки-отчёт: «Всего», «Доставлены», «Отменены» — всегда за период.
      Выбранный статус сюда не идёт: плитки — это выбор между статусами, а с
      ним сервер считал один, и после нажатия на «Новые» у всех остальных
      стоял ноль — «В обработке 0», хотя работа там есть.
    */
    reportStats: { ...narrow, ...(preset ?? withFallback(v, monthToDate(today))) },
    /** Плитки-очереди: «Ожидает», «Новые», «В обработке», «Отгружены», «Ждут расчёта». */
    queueStats: { ...narrow, ...(preset ?? withFallback(v, {})) },
    /*
      «По агентам» и выпадашка агентов — тот же срез, что таблица, кроме самих
      агентов: иначе из выпадашки нельзя было бы выбрать второго. Плитки,
      оплата и курьер сюда не доходили: нажато «Новые», а у агентов стояли
      все заказы вкладки.
    */
    agentSummary: {
      ...period, archived: v.section === "archive", search: narrow.search,
      status: status as ListStatus | undefined, paymentMethod: narrow.paymentMethod,
      courierId: narrow.courierId, awaitingMoney: awaitingMoney || undefined,
    },
    /** Что стоит в полях дат: то, что применено к таблице. */
    shown: { dateFrom: period.dateFrom ?? "", dateTo: period.dateTo ?? "" },
  };
}

type Totals = {
  sumByStatus?: Record<string, number>; awaitingMoneySum?: number;
  deliveredCount?: number; cancelledCount?: number; returnedCount?: number;
};

/**
 * На какую сумму заказы, что стоят в таблице.
 *
 * Рядом с «87 в работе» стояла сумма всех заказов месяца: число из одного
 * набора, деньги из другого. Отменённые и удалённые в сумму не входят — по ним
 * денег не будет; сколько их среди показанных, говорим отдельно. Удалённых
 * сервер не считает вовсе: это то, на что список архива длиннее сводки.
 */
export function shownMoney(v: OrdersView, report?: Totals, queue?: Totals, total = 0): { sum: number; cancelled: number; deleted: number } | null {
  const awaitingMoney = v.status === "money";
  const from = awaitingMoney || v.section === "active" ? queue : report;
  if (!from?.sumByStatus) return null;
  const asked = v.chips.status || (awaitingMoney ? "" : v.status);
  if (awaitingMoney && !asked) return { sum: from.awaitingMoneySum ?? 0, cancelled: 0, deleted: 0 };
  if (asked) return { sum: from.sumByStatus[asked] ?? 0, cancelled: 0, deleted: 0 };
  const archive = v.section === "archive";
  const statuses: readonly string[] = archive ? CLOSED_ORDER_STATUSES : OPEN_ORDER_STATUSES;
  const sum = statuses.reduce((s, x) => (x === "cancelled" ? s : s + (from.sumByStatus?.[x] ?? 0)), 0);
  if (!archive) return { sum, cancelled: 0, deleted: 0 };
  const { deliveredCount = 0, cancelledCount = 0, returnedCount = 0 } = from;
  return { sum, cancelled: cancelledCount, deleted: Math.max(0, total - deliveredCount - cancelledCount - returnedCount) };
}

/**
 * Заголовок выгрузки — по-русски, это бумага.
 *
 * Говорит всё, чем сужена таблица: файл одного агента или одних «Новых»
 * назывался «Активные заказы · без периода», и его пересылали как все заказы.
 * Имена берутся из самих строк: в условиях лежат только номера.
 */
export function exportTitle(v: OrdersView, list: ReturnType<typeof ordersQuery>["list"], rows: { agentName?: string | null; courierName?: string | null }[] = []): string {
  const names = (key: "agentName" | "courierName") => [...new Set(rows.map(r => r[key]).filter(Boolean))].join(", ");
  const { dateFrom: from, dateTo: to } = list;
  return [
    v.status === "money" ? "Ждут расчёта" : v.section === "archive" ? "Архив заказов" : "Активные заказы",
    list.status && labelled(ORDER_STATUS_LABEL, list.status),
    list.paymentMethod && labelled(PAYMENT_METHOD_LABEL, list.paymentMethod),
    list.agentIds && names("agentName"),
    list.courierId && names("courierName"),
    list.search && `поиск «${list.search}»`,
    from && to ? rangeText(from, to) : from ? `с ${dayText(from)}` : to ? `по ${dayText(to)}` : "без периода",
  ].filter(Boolean).join(" · ");
}
