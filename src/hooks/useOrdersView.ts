import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { ORDER_SORT_KEYS, ORDER_SORT_DIRS, ORDER_PAGE_SIZES, type OrderSortKey } from "@contracts/order-list";
import { useUrlState, urlString, urlPage, urlEnum, type UrlCodec } from "@/hooks/useUrlState";
import { rememberOrdersList } from "@/hooks/useBackToOrders";
import { ordersQuery, sectionFor } from "@/lib/orders-query";
import type { ActiveFilters } from "@/components/orders/OrderFilterChips";

/*
  Наборы допустимых значений адреса — вне компонента, как на «Магазинах»:
  иначе каждый рендер давал бы новый объект, и сеттеры useUrlState
  пересобирались бы без нужды. Чужое значение в адресе (ссылку поправили
  руками, статус переименовали) читается как «по умолчанию», а не уходит
  серверу и не открывает страницу отказа.
*/
const TAB_CODEC = urlEnum(["active", "archive"] as const, "active");
// "money" — очередь «Ждут расчёта»: плитка и ссылка из «Контроля».
const STATUS_CODEC = urlEnum<string>(["", "pending", "new", "processing", "shipped", "delivered", "money", "cancelled", "returned"], "");
const PERIOD_CODEC = urlEnum<string>(["", "today", "yesterday", "week", "month"], "");
const CHIP_STATUS_CODEC = urlEnum<string>(["", "new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"], "");
const PAY_CODEC = urlEnum<string>(["", "cash", "card", "transfer", "debt"], "");
const VIEW_CODEC = urlEnum(["table", "kanban", "agents"] as const, "table");
const SORT_CODEC = urlEnum<OrderSortKey>(ORDER_SORT_KEYS, "createdAt");
const DIR_CODEC = urlEnum(ORDER_SORT_DIRS, "desc");
// Размер страницы — только из списка: ?size=5000 в ссылке не должен
// превращать экран в выгрузку на пять тысяч строк.
const SIZE_CODEC = urlEnum<string>(ORDER_PAGE_SIZES.map(String), String(ORDER_PAGE_SIZES[0]));
/** Дата — только ГГГГ-ММ-ДД; иное — «не выбирал», а не ошибка базы. */
const DATE_CODEC: UrlCodec<string> = {
  parse: raw => (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : ""),
  format: v => v || null,
};
/** Агенты — номера через запятую; мусор отбрасывается, иначе сервер отказал бы всей странице. */
const agentIdsOnly = (raw: string) => raw.split(",").filter(s => /^\d+$/.test(s)).join(",");
const AGENTS_CODEC: UrlCodec<string> = {
  parse: agentIdsOnly,
  format: v => agentIdsOnly(v) || null,
};
/** Курьер — один номер; «courier=abc» или «courier=0» — «все курьеры», а не отказ сервера. */
const COURIER_CODEC: UrlCodec<string> = {
  parse: raw => (/^[1-9]\d*$/.test(raw) ? raw : ""),
  format: v => v || null,
};
/** Что переживает «Показать все»: это не отбор, а то, как человек смотрит на список. */
const NOT_A_FILTER = ["tab", "view", "size", "sort", "dir"];
/** Первое нажатие на заголовок: имена и статус — по алфавиту и ходу работы, числа и даты — крупные и свежие сверху. */
const FIRST_DIR: Record<OrderSortKey, "asc" | "desc"> = {
  createdAt: "desc", total: "desc", deliveredAt: "desc",
  shopName: "asc", courierName: "asc", status: "asc",
};

/**
 * Чем настроен список заказов: всё живёт в адресе страницы, а не в useState.
 *
 * С 18.09.2026 строка открывает карточку заказа на всю страницу. Список при
 * этом размонтируется, и всё, что лежало в его состоянии, пропадало: «Назад»
 * возвращал вкладку «Активные», пустой поиск, первую страницу. Оператор
 * открывает 60–100 карточек в день и настраивал список заново после каждой.
 *
 * Теперь «Назад» — шаг по истории к тому же адресу (hooks/useBackToOrders),
 * перезагрузка страницы ничего не сбрасывает, а отфильтрованный список можно
 * послать ссылкой. Несколько сеттеров подряд в одном обработчике друг друга
 * не затирают: см. hooks/useUrlState. Выделение строк — не адрес, а рабочая
 * пачка: hooks/useOrderSelection.
 */
export function useOrdersView(phone: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();

  const [page, setPage] = useUrlState("page", 1, urlPage);
  const [sizeRaw, setSizeRaw] = useUrlState("size", String(ORDER_PAGE_SIZES[0]), SIZE_CODEC);
  // Строка поиска не хранится на странице: SearchInput держит её у себя и отдаёт
  // сюда, когда набор остановился, — иначе каждая буква перерисовывала бы таблицу.
  const [search, setSearchRaw] = useUrlState("search", "", urlString);
  // Пусто — человек даты не выбирал: работа без периода, архив — за месяц (lib/orders-query).
  const [dateFrom, setDateFrom] = useUrlState("from", "", DATE_CODEC);
  const [dateTo, setDateTo] = useUrlState("to", "", DATE_CODEC);
  // Ссылки с Главной и из «Контроля» приходят сюда же: ?status=money, ?status=new.
  const [status, setStatus] = useUrlState("status", "", STATUS_CODEC);
  // Несколько агентов сразу: оператор сравнивает работу территории, а не ищет одного.
  const [agentsRaw, setAgentsRaw] = useUrlState("agents", "", AGENTS_CODEC);
  // Курьер: вечерняя сдача — «Контроль» → «На руках» ведёт сюда с ?status=money&courier=<id>.
  const [courier, setCourierRaw] = useUrlState("courier", "", COURIER_CODEC);
  const [tab, setTab] = useUrlState("tab", "active", TAB_CODEC);
  const [sortBy, setSortBy] = useUrlState("sort", "createdAt", SORT_CODEC);
  const [sortDir, setSortDir] = useUrlState("dir", "desc", DIR_CODEC);
  const [viewRaw, setViewMode] = useUrlState("view", "table", VIEW_CODEC);
  // Чипы — три поля адреса; наружу (OrderFilterChips, сохранённые фильтры) — одним объектом.
  const [period, setPeriod] = useUrlState("period", "", PERIOD_CODEC);
  const [chipStatus, setChipStatus] = useUrlState("chipStatus", "", CHIP_STATUS_CODEC);
  const [chipPay, setChipPay] = useUrlState("pay", "", PAY_CODEC);

  /*
    Поле поиска берёт из адреса только начальное значение. Если адрес сменил не
    оно — пункт меню «Заказы» на этой же странице, шаг по истории, — поле
    пересоздаётся с тем, что теперь в адресе; иначе в нём осталась бы строка,
    которой таблица уже не ищет. Свои правки (replace — набор, фильтры) поле не
    пересоздают: сбросился бы курсор посреди слова.
  */
  const [searchFieldKey, setSearchFieldKey] = useState(location.key);
  if (navigationType !== "REPLACE" && searchFieldKey !== location.key) setSearchFieldKey(location.key);
  // Последний список этой вкладки — для «Назад» из карточки, открытой не отсюда.
  useEffect(() => { rememberOrdersList(location.search); }, [location.search]);

  const setSearch = useCallback((value: string) => { setSearchRaw(value); setPage(1); }, [setSearchRaw, setPage]);
  const agents = useMemo(() => (agentsRaw ? agentsRaw.split(",") : []), [agentsRaw]);
  const chips = useMemo<ActiveFilters>(() => ({
    datePreset: period || undefined, status: chipStatus || undefined, paymentMethod: chipPay || undefined,
  }), [period, chipStatus, chipPay]);
  // Сохранённый фильтр мог записать что угодно — через те же наборы допустимого.
  const setChips = useCallback((next: ActiveFilters) => {
    setPeriod(PERIOD_CODEC.parse(next.datePreset ?? ""));
    setChipStatus(CHIP_STATUS_CODEC.parse(next.status ?? ""));
    setChipPay(PAY_CODEC.parse(next.paymentMethod ?? ""));
    // Статус на экране один: выбранный в «Фильтрах» снимает плитку, иначе она горела бы над чужим списком.
    if (next.status) setStatus("");
    setPage(1);
  }, [setPeriod, setChipStatus, setChipPay, setStatus, setPage]);

  const section = sectionFor(tab, chipStatus || status);
  const view = useMemo(() => ({
    section, status, chips, dateFrom, dateTo, search, agentIds: agents.map(Number),
    courierId: courier ? Number(courier) : undefined, sortBy, sortDir,
  }), [section, status, chips, dateFrom, dateTo, search, agents, courier, sortBy, sortDir]);
  const q = useMemo(() => ordersQuery(view), [view]);

  /*
    Календарь показывает то, что применено к таблице. Выбрал в нём период —
    чип периода снимается: иначе на экране одни даты, а таблица по другим.
  */
  const pickDates = (from: string, to: string) => {
    setDateFrom(from);
    setDateTo(to);
    if (period) setPeriod("");
    setPage(1);
  };

  return {
    /** Условия списка одним объектом и собранные по ним запросы. */
    view, q,
    page, setPage, pageSize: Number(sizeRaw),
    setPageSize: (size: string) => { setSizeRaw(size); setPage(1); },
    search, setSearch, searchFieldKey,
    dateFrom, dateTo, pickDates, period,
    /** Статус, по которому отобран список, — с плитки или из «Фильтров». */
    status: chipStatus || status,
    setStatus: (next: string) => { setStatus(next); setChipStatus(""); setPage(1); },
    agents, setAgents: (ids: string[]) => { setAgentsRaw(ids.join(",")); setPage(1); },
    courier, setCourier: (id: string) => { setCourierRaw(id); setPage(1); },
    section,
    switchSection: (next: "active" | "archive") => { setTab(next); setStatus(""); setChipStatus(""); setPage(1); },
    sortBy, sortDir,
    /** Щелчок по заголовку: тот же столбец — обратный порядок, другой — его привычный. */
    sortByColumn: (key: OrderSortKey) => {
      if (sortBy === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
      else { setSortBy(key); setSortDir(FIRST_DIR[key]); }
      setPage(1);
    },
    // На телефоне только карточки: доски и групп по агентам там нет, и вид из
    // ссылки, присланной с большого экрана, не должен прятать список.
    viewMode: phone ? "table" as const : viewRaw, setViewMode,
    chips, setChips,
    /** Список сужен чем-то, кроме вкладки: пустой — предложим показать всё. */
    narrowed: !!(search || dateFrom || dateTo || status || agentsRaw || courier || period || chipStatus || chipPay),
    /*
      Шаг истории, а не правка адреса на месте: «Назад» возвращает отобранный
      список, а поле поиска пересоздаётся само — иначе в нём осталась бы
      строка, которой таблица уже не ищет.
    */
    reset: () => {
      const all = new URLSearchParams(location.search);
      const kept = new URLSearchParams([...all].filter(([key]) => NOT_A_FILTER.includes(key))).toString();
      void navigate({ search: kept && `?${kept}` });
    },
  };
}
export type OrdersViewState = ReturnType<typeof useOrdersView>;
