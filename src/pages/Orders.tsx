import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { useUrlState, urlString, urlPage, urlEnum, type UrlCodec } from "@/hooks/useUrlState";
import { FROM_ORDERS_LIST, rememberOrdersList } from "@/hooks/useBackToOrders";
import { ORDER_SORT_KEYS, ORDER_SORT_DIRS, ORDER_PAGE_SIZES, type OrderSortKey } from "@contracts/order-list";
import { useCan } from "@/hooks/useCan";
import { keepPreviousData } from "@tanstack/react-query";
import { useCurrency } from "@/hooks/useCurrency";
import { trpc } from "@/providers/trpc";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { useLocation, useNavigate, useNavigationType, useSearchParams } from "react-router";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import AgentOrders from "@/pages/AgentOrders";
import {
  Plus, FileDown, ChevronRight, Store, User,
  ShoppingCart, Clock, CheckCircle2, XCircle, DollarSign, Wallet,
  Trash2, RotateCcw, Printer,
  CheckSquare, Square, LayoutGrid, Table as TableIcon, Eye, Users,
  RefreshCw, Truck, ClipboardList, ArrowUp, ArrowDown, ArrowUpDown,
} from "lucide-react";
import { format } from "@/lib/business-time";
import { ordersQuery, exportTitle } from "@/lib/orders-query";
import { dateLocale } from "@/lib/date-locale";
import { exportToExcel, formatOrdersForExport } from "@/lib/excel";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { exportToPDF, escapeHtml } from "@/lib/export";
import { ORDER_STATUS_LABEL, DELIVERY_STATUS_LABEL, labelled } from "@/lib/entity-labels";
import { PremiumSelect } from "@/components/PremiumSelect";
import { ColumnSettings } from "@/components/orders/ColumnSettings";
import { useOrderColumns } from "@/hooks/useOrderColumns";
import type { ColumnId } from "@/components/orders/order-columns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirm } from "@/components/ConfirmDialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { OrderFilterChips, type ActiveFilters } from "@/components/orders/OrderFilterChips";
import { OrderBulkActions } from "@/components/orders/OrderBulkActions";
import { InvoicePrintModal } from "@/components/orders/InvoicePrintModal";
import { LoadingListModal } from "@/components/orders/LoadingListModal";
import { LoadingListsModal } from "@/components/orders/LoadingListsModal";
import { OrderKanbanBoard } from "@/components/orders/OrderKanbanBoard";
import { OrderAgentGroups } from "@/components/orders/OrderAgentGroups";
import { QuickOrderModal } from "@/components/orders/QuickOrderModal";
import { CompletionFlowModal } from "@/components/orders/CompletionFlowModal";
import { BulkCompletionModal } from "@/components/orders/BulkCompletionModal";
import { AcceptClaimedModal } from "@/components/orders/AcceptClaimedModal";
import type { BulkEntry } from "@/components/orders/BulkCompletionModal";
import type { CompletionData, CompletionMode } from "@/components/orders/CompletionFlowModal";
import { StatusBadge } from "@/components/orders/theme";
import { F, COLORS, SHADOW, OPEN_STATUSES, PAYMENT, STATUS } from "@/components/orders/theme-tokens";
import { colorMix } from "@/lib/color-mix";

import { SearchInput } from "@/components/SearchInput";
import { errorText } from "@/lib/error-text";
import { DateRangePicker } from "@/components/DateRangePicker";
/*
  Агенту — свой экран, всем остальным — этот.

  Страница ниже писалась для оператора и руководителя: выгрузки в Excel и PDF,
  диапазон дат, плитки со сводкой, массовые действия, смена статуса. Агент
  попадал сюда же, и на телефоне это выглядело так: два поля выбора дат,
  «Excel», «PDF», а под ними столбик плиток «ВСЕГО 0», «НОВЫЕ 0»,
  «В ОБРАБОТКЕ 0»... При нуле заказов страница занимала 1762 точки — полтора
  экрана нулей до первого заказа. Ничем из этого агент не пользуется:
  выгрузки делает офис, а сводка по своим заказам есть на «Дне».

  Разделено обёрткой, а не условиями внутри: у страницы больше десятка
  запросов, и агент грузил бы их все ради списка из пяти строк.
*/
export default function Orders() {
  const { user } = useAuth();
  if (user?.role === "agent" || user?.role === "merchandiser") return <AgentOrders />;
  return <OperatorOrders />;
}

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

/** Столбец таблицы → ключ сортировки сервера. Прочие столбцы не сортируются. */
const SORTABLE: Partial<Record<ColumnId, OrderSortKey>> = {
  createdAt: "createdAt", shopName: "shopName", total: "total",
  deliveredAt: "deliveredAt", courierName: "courierName", status: "status",
};
/** Первое нажатие: имена и статус — по алфавиту и ходу работы, числа и даты — крупные и свежие сверху. */
const FIRST_DIR: Record<OrderSortKey, "asc" | "desc"> = {
  createdAt: "desc", total: "desc", deliveredAt: "desc",
  shopName: "asc", courierName: "asc", status: "asc",
};

function OperatorOrders() {
  /*
    Всё, чем настроен список, живёт в адресе страницы, а не в useState.

    С 18.09.2026 строка открывает карточку заказа на всю страницу. Список при
    этом размонтируется, и всё, что лежало в его состоянии, пропадало: «Назад»
    возвращал вкладку «Активные», пустой поиск, первую страницу. Оператор
    открывает 60–100 карточек в день и настраивал список заново после каждой.

    Теперь «Назад» — шаг по истории к тому же адресу (hooks/useBackToOrders),
    перезагрузка страницы ничего не сбрасывает, а отфильтрованный список можно
    послать ссылкой. Несколько сеттеров подряд в одном обработчике —
    setStatus(…); setPage(1) — друг друга не затирают: см. hooks/useUrlState.
    Выделение строк — не адрес, а рабочая пачка: оно по-прежнему в
    sessionStorage.
  */
  const [page, setPage]     = useUrlState("page", 1, urlPage);
  const [sizeRaw, setSizeRaw] = useUrlState("size", String(ORDER_PAGE_SIZES[0]), SIZE_CODEC);
  const pageSize            = Number(sizeRaw);
  // «Далее» стоит под таблицей: без этого вторая страница открывалась с того же места, где кончилась первая.
  const listRef = useRef<HTMLDivElement>(null);
  useScrollTopOnChange(page, listRef);
  const { fmt, symbol }     = useCurrency();
  const { lang }            = useLang();
  // Строка поиска НЕ хранится на этой странице. Компонент SearchInput держит её
  // у себя и отдаёт сюда, когда набор остановился: иначе каждая буква
  // перерисовывала бы страницу целиком — тысяча строк разметки и таблица на
  // полторы сотни заказов, — и между нажатиями появлялась ощутимая пауза.
  const [debouncedSearch, setDebouncedSearch] = useUrlState("search", "", urlString);
  const handleSearch = useCallback((value: string) => {
    setDebouncedSearch(value);
    setPage(1);
  }, [setDebouncedSearch, setPage]);
  // Пусто — человек даты не выбирал: работа без периода, архив — за месяц (lib/orders-query).
  const [dateFrom, setDateFrom] = useUrlState("from", "", DATE_CODEC);
  const [dateTo, setDateTo] = useUrlState("to", "", DATE_CODEC);
  const isMobile            = useIsMobile();
  const navigate            = useNavigate();
  const location            = useLocation();
  const navigationType      = useNavigationType();
  const [searchParams, setSearchParams] = useSearchParams();
  /*
    Поле поиска держит строку у себя (SearchInput) и берёт из адреса только
    начальное значение. Если адрес сменил не оно — пункт меню «Заказы» на этой
    же странице, шаг по истории, — поле пересоздаётся с тем, что теперь в
    адресе; иначе в нём осталась бы строка, которой таблица уже не ищет.
    Свои правки (replace — набор, фильтры) поле не пересоздают: сбросился бы
    курсор посреди слова.
  */
  const [searchFieldKey, setSearchFieldKey] = useState(location.key);
  if (navigationType !== "REPLACE" && searchFieldKey !== location.key) setSearchFieldKey(location.key);
  // Последний список этой вкладки — для «Назад» из карточки, открытой не отсюда.
  useEffect(() => { rememberOrdersList(location.search); }, [location.search]);
  const utils               = trpc.useUtils();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const { user }            = useAuth();
  const isCeo               = user?.role === "ceo";
  const isOperator          = user?.role === "operator";
  const isOperatorOrCeo     = isCeo || isOperator;
  /*
    Удаление заказа арендатор может закрыть оператору (Настройки → Права
    оператора). Кнопку тогда не рисуем: сервер всё равно откажет, а кнопка,
    существующая ради отказа, — худший вид интерфейса.
  */
  const can                 = useCan();
  const canDeleteOrders     = isOperatorOrCeo && can("orders.delete");
  // «Принять по заявленному» — то же право, что «Закрыть расчёт» в карточке.
  const canAcceptMoney      = isOperatorOrCeo && can("payments.accept");
  const [showAcceptClaimed, setShowAcceptClaimed] = useState(false);
  const cols                = useOrderColumns(user?.tenantId, user?.id);
  // Persist selection in sessionStorage so it survives navigation
  const [selected, setSelectedRaw] = useState<Set<number>>(() => {
    try {
      const saved = sessionStorage.getItem("order_selection");
      return saved ? new Set(JSON.parse(saved)) : new Set();
    } catch { return new Set(); }
  });
  const setSelected = useCallback((fn: Set<number> | ((prev: Set<number>) => Set<number>)) => {
    setSelectedRaw(prev => {
      const next = typeof fn === "function" ? fn(prev) : fn;
      // Хранилище может быть недоступно: приватное окно, запрет на данные
      // сайта, переполнение. Выделение строк — удобство, а не работа: терять
      // из-за него сам список нельзя.
      try { sessionStorage.setItem("order_selection", JSON.stringify([...next])); } catch { /* не сохранилось — не беда */ }
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => {
    setSelectedRaw(new Set());
    try { sessionStorage.removeItem("order_selection"); } catch { /* не удалилось — не беда */ }
  }, []);
  const { confirm, dialog } = useConfirm();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);

  // Ссылки с Главной и из «Контроля» приходят сюда же: ?status=money, ?status=new.
  const [status, setStatus] = useUrlState("status", "", STATUS_CODEC);
  // Several agents at once: the operators compare a territory's worth of work
  // side by side, and one-at-a-time meant re-picking the filter for each name.
  const [agentsRaw, setAgentsRaw] = useUrlState("agents", "", AGENTS_CODEC);
  const agentFilter = useMemo(() => (agentsRaw ? agentsRaw.split(",") : []), [agentsRaw]);
  // Курьер: вечерняя сдача — «Контроль» → «На руках» ведёт сюда с ?status=money&courier=<id>.
  const [courierRaw, setCourierRaw] = useUrlState("courier", "", COURIER_CODEC);
  const [section, setSection] = useUrlState("tab", "active", TAB_CODEC);
  const [sortBy, setSortBy] = useUrlState("sort", "createdAt", SORT_CODEC);
  const [sortDir, setSortDir] = useUrlState("dir", "desc", DIR_CODEC);
  /** Щелчок по заголовку: тот же столбец — обратный порядок, другой — его привычный. */
  const sortByColumn = (key: OrderSortKey) => {
    if (sortBy === key) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortBy(key); setSortDir(FIRST_DIR[key]); }
    setPage(1);
  };

  // ── New feature state ──
  // На телефоне только карточки: доски и групп по агентам там нет, и вид из
  // ссылки, присланной с большого экрана, не должен прятать список.
  const [viewFromUrl, setViewMode] = useUrlState("view", "table", VIEW_CODEC);
  const viewMode = isMobile ? "table" : viewFromUrl;
  // Only one agent's orders are loaded at a time — see OrderAgentGroups.
  const [expandedAgentId, setExpandedAgentId] = useState<number | null>(null);
  // Чипы — три поля адреса; наружу (OrderFilterChips, сохранённые фильтры) — прежним объектом.
  const [period, setPeriod] = useUrlState("period", "", PERIOD_CODEC);
  const [chipStatus, setChipStatus] = useUrlState("chipStatus", "", CHIP_STATUS_CODEC);
  const [chipPay, setChipPay] = useUrlState("pay", "", PAY_CODEC);
  const chipFilters = useMemo<ActiveFilters>(() => ({
    datePreset: period || undefined, status: chipStatus || undefined, paymentMethod: chipPay || undefined,
  }), [period, chipStatus, chipPay]);
  // Сохранённый фильтр мог записать что угодно — через те же наборы допустимого.
  const setChipFilters = useCallback((next: ActiveFilters) => {
    setPeriod(PERIOD_CODEC.parse(next.datePreset ?? ""));
    setChipStatus(CHIP_STATUS_CODEC.parse(next.status ?? ""));
    setChipPay(PAY_CODEC.parse(next.paymentMethod ?? ""));
    setPage(1);
  }, [setPeriod, setChipStatus, setChipPay, setPage]);
  // Заказ открывается страницей, не панелью сбоку: карточка — рабочее место
  // оператора (расчёт, состав, история), а панель справа резала её в узкую
  // колонку и дублировала экран (владелец, 18.09.2026). Пометка в переходе —
  // чтобы «Назад» в карточке знал, что за ним этот список.
  const openOrder = (id: number) => navigate(`/orders/${id}`, { state: FROM_ORDERS_LIST });
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showLoadingListModal, setShowLoadingListModal] = useState(false);
  // Список уже собранных листов: незакрытый держит свои заказы, и закрыть его
  // до сих пор было нечем — ручки были, экрана не было.
  const [showLoadingLists, setShowLoadingLists] = useState(false);
  // ?new=1 — с кнопки «Новый заказ» на главной: окно открыто сразу.
  const [showQuickOrder, setShowQuickOrder] = useState(searchParams.get("new") === "1");
  const setQuickOrderOpen = (open: boolean) => {
    setShowQuickOrder(open);
    // Закрыли — параметр уходит из адреса, иначе обновление страницы откроет окно снова.
    if (!open && searchParams.get("new")) {
      const next = new URLSearchParams(searchParams); next.delete("new");
      setSearchParams(next, { replace: true });
    }
  };

  const switchSection = useCallback((next: "active" | "archive") => {
    setSection(next);
    setStatus("");
    setChipStatus("");
    setPage(1);
  }, [setSection, setStatus, setChipStatus, setPage]);

  const { data: savedFilters } = trpc.order.listFilters.useQuery();
  const saveFilterMut = trpc.order.saveFilter.useMutation({
    onSuccess: () => { utils.order.listFilters.invalidate(); notify.success(t("Фильтр сохранён", "Filter saqlandi")); },
  });
  const deleteFilterMut = trpc.order.deleteFilter.useMutation({
    onSuccess: () => utils.order.listFilters.invalidate(),
  });
  const bulkUpdateStatus = trpc.order.bulkUpdateStatus.useMutation({
    onSuccess: (r) => {
      invalidateOrderCaches();
      clearSelection();
      if (r.failed.length === 0) {
        notify.success(t(`Обновлено: ${r.updated}`, `Yangilandi: ${r.updated}`));
      } else {
        notify.error(t(
          `Обновлено: ${r.updated}, не удалось: ${r.failed.length} (${r.failed.map(f => `#${f.orderId}: ${f.error}`).join("; ")})`,
          `Yangilandi: ${r.updated}, muvaffaqiyatsiz: ${r.failed.length} (${r.failed.map(f => `#${f.orderId}: ${f.error}`).join("; ")})`,
        ));
      }
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const bulkAssignAgent = trpc.order.bulkAssignAgent.useMutation({
    onSuccess: (r) => { invalidateOrderCaches(); clearSelection(); notify.success(t(`Назначено: ${r.updated}`, `Tayinlandi: ${r.updated}`)); },
    onError: (e) => notify.error(errorText(e)),
  });
  const bulkAssignCourier = trpc.order.bulkAssignCourier.useMutation({
    onSuccess: (r) => { invalidateOrderCaches(); clearSelection(); notify.success(t(`Курьер назначен: ${r.updated}`, `Kuryer tayinlandi: ${r.updated}`)); },
    onError: (e) => notify.error(errorText(e)),
  });
  // Оба списка нужны только панели массовых действий, а user.list открыт
  // руководителю и оператору: у супервайзера эти два запроса уходили в отказ
  // на каждом открытии страницы.
  const { data: agentsData } = trpc.user.list.useQuery({ role: "agent", pageSize: 200 }, { enabled: isOperatorOrCeo });
  const { data: couriersData } = trpc.user.list.useQuery({ role: "courier", pageSize: 100 }, { enabled: isOperatorOrCeo });

  // Одна сводка того, что выбрано на экране; запросы страницы строит lib/orders-query.
  const view = useMemo(() => ({
    section, status, chips: chipFilters, dateFrom, dateTo,
    search: debouncedSearch, agentIds: agentFilter.map(Number), courierId: courierRaw ? Number(courierRaw) : undefined, sortBy, sortDir,
  }), [section, status, chipFilters, dateFrom, dateTo, debouncedSearch, agentFilter, courierRaw, sortBy, sortDir]);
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

  const { data, isLoading, isLoadingError, refetch } = trpc.order.list.useQuery({
    page, pageSize,
    ...q.list,
  }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого
    // смена запроса обнуляет data, и страница падает в скелетон на каждый
    // ввод — именно это и выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });

  /*
    Выгрузка — те же условия, что у таблицы, и только по нажатию.

    Раньше отдельный запрос на 5000 строк знал лишь два поля дат: файл уносил
    месяц, пока таблица показывала «Сегодня», «Ждут расчёта» или одного агента.
    Удалённые заказы в архиве видны строкой-призраком, но в бумагу не идут:
    итог по ним — выдумка (так было и прежде).
  */
  const fetchShown = useCallback(async () => {
    const r = await utils.client.order.list.query({ ...q.list, page: 1, pageSize: 5000 });
    return r.data.filter(o => !o.deletedAt);
  }, [utils, q.list]);
  /*
    Отмеченные галочками — по номерам, где бы они ни были: на другой странице,
    за другим периодом. Порядок — как у таблицы: «Excel по выбранным» тоже
    выгрузка, и отмеченные с разных страниц идут в файл так, как стоят на
    экране, а не по дате создания.
  */
  const fetchSelected = useCallback(async (ids: number[]) => {
    const r = await utils.client.order.list.query({
      ids, page: 1, pageSize: Math.min(ids.length, 5000), sortBy: q.list.sortBy, sortDir: q.list.sortDir,
    });
    return r.data;
  }, [utils, q.list.sortBy, q.list.sortDir]);

  // ── "By agent" view ────────────────────────────────────────────────────────
  // Both queries share the page's own date/section filters so the grouping
  // always describes the same slice of work the other views show.
  const { data: agentSummary, isLoading: agentsLoading } = trpc.order.agentSummary.useQuery(
    q.agentSummary,
    // Also feeds the "Агент" filter in the toolbar, so it stays loaded in
    // every view — not just the by-agent one.
    { enabled: isOperatorOrCeo },
  );

  const agentFilterOptions = useMemo(
    () => (agentSummary ?? [])
      .filter(a => a.orderCount > 0)
      .map(a => ({ value: String(a.agentId), label: `${a.agentName.trim()} (${a.orderCount})` })),
    [agentSummary],
  );

  const { data: expandedAgentOrders, isLoading: expandedOrdersLoading } = trpc.order.list.useQuery(
    {
      page: 1,
      pageSize: 200,
      agentId: expandedAgentId ?? undefined,
      ...q.agentSummary,
    },
    { enabled: viewMode === "agents" && expandedAgentId !== null },
  );

  const updateStatus = trpc.order.updateStatus.useMutation({
    onSuccess: () => { invalidateOrderCaches(); notify.success(t("Заказ обновлён", "Buyurtma yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  // ── Массовое завершение: своя оплата и свой возврат по каждому заказу ──
  const [showBulkCompletion, setShowBulkCompletion] = useState(false);

  const bulkCompletionIds = useMemo(() => Array.from(selected), [selected]);
  const { data: bulkCompletionOrders, isLoading: bulkCompletionLoading } =
    trpc.order.getManyForCompletion.useQuery(
      { orderIds: bulkCompletionIds },
      { enabled: showBulkCompletion && bulkCompletionIds.length > 0 },
    );

  const bulkCompleteDetailed = trpc.order.bulkCompleteDetailed.useMutation({
    onSuccess: (r) => {
      invalidateOrderCaches();
      clearSelection();
      setShowBulkCompletion(false);
      if (r.failed.length === 0) {
        notify.success(t(`Записано заказов: ${r.updated}`, `Yozildi: ${r.updated} ta`));
      } else {
        // Что не прошло — называем поимённо: остальное уже записано, и человек
        // должен видеть, к чему вернуться, а не гадать, какая часть пачки легла.
        notify.error(t(
          `Записано: ${r.updated}, не удалось: ${r.failed.length} (${r.failed.map(f => `#${f.orderId}: ${f.error}`).join("; ")})`,
          `Yozildi: ${r.updated}, muvaffaqiyatsiz: ${r.failed.length} (${r.failed.map(f => `#${f.orderId}: ${f.error}`).join("; ")})`,
        ));
      }
    },
    onError: (e) => notify.error(errorText(e)),
  });

  // ── Completion flow for status changes ─────────────────────────────────
  const [showCompletion, setShowCompletion] = useState(false);
  const [completionMode, setCompletionMode] = useState<CompletionMode>("partial_return");
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);
  const [completionOrderId, setCompletionOrderId] = useState<number | null>(null);

  const { data: completionOrderData } = trpc.order.getById.useQuery(
    { id: completionOrderId! },
    { enabled: !!completionOrderId && showCompletion },
  );

  const COMPLETION_STATUSES: Record<string, CompletionMode> = {
    delivered: "partial_payment",
  };

  const recordPartialDelivery = trpc.order.recordPartialDelivery.useMutation({
    onSuccess: () => { invalidateOrderCaches(); },
    onError: (e) => notify.error(errorText(e)),
  });

  const recordDeliveryAndPayment = trpc.order.recordDeliveryAndPayment.useMutation({
    onSuccess: () => { invalidateOrderCaches(); },
    onError: (e) => notify.error(errorText(e)),
  });

  const completionSaving = recordPartialDelivery.isPending || recordDeliveryAndPayment.isPending || updateStatus.isPending;

  function handleStatusChange(orderId: number, newStatus: string) {
    const mode = COMPLETION_STATUSES[newStatus];
    if (mode) {
      setCompletionMode(mode);
      setPendingStatus(newStatus);
      setCompletionOrderId(orderId);
      setShowCompletion(true);
      return;
    }
    updateStatus.mutate({ id: orderId, status: newStatus as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned" });
  }

  async function handleCompletionSave(data: CompletionData) {
    if (!completionOrderId || !completionOrderData) return;
    const hasReturns = data.items.some(it => it.deliveredQuantity === 0 || it.returnReason);
    const hasPayment = data.paidAmount && Number(data.paidAmount) > 0;

    try {
      if (hasReturns && hasPayment) {
        await recordDeliveryAndPayment.mutateAsync({
          orderId: completionOrderId,
          deliveredItems: data.items,
          payment: { paidAmount: data.paidAmount!, method: data.paymentMethod || "cash", notes: data.notes },
        });
      } else if (hasReturns) {
        await recordPartialDelivery.mutateAsync({ orderId: completionOrderId, items: data.items });
      } else if (hasPayment) {
        await recordDeliveryAndPayment.mutateAsync({
          orderId: completionOrderId,
          deliveredItems: data.items,
          payment: { paidAmount: data.paidAmount!, method: data.paymentMethod || "cash", notes: data.notes },
        });
      }

      if (pendingStatus) {
        await updateStatus.mutateAsync({
          id: completionOrderId,
          status: pendingStatus as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned",
        });
      }

      notify.success(t("Заказ завершён", "Buyurtma yakunlandi"));
      setShowCompletion(false);
      setPendingStatus(null);
      setCompletionOrderId(null);
    } catch {
      // errors handled by individual mutations
    }
  }

  const deleteOrder = trpc.order.delete.useMutation({
    onSuccess: () => { invalidateOrderCaches(); notify.success(t("Заказ удалён", "Buyurtma o'chirildi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  const restoreOrder = trpc.order.restore.useMutation({
    onSuccess: () => { invalidateOrderCaches(); notify.success(t("Заказ восстановлен", "Buyurtma tiklandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  const handleExport = useCallback(async () => {
    const rows = await fetchShown();
    // Пустой набор уходит в выгрузку, а не отсекается здесь: она называет его
    // отказом словами, а тихий выход неотличим от сломанной кнопки.
    await exportToExcel(formatOrdersForExport(rows), `orders-${q.shown.dateFrom || "all"}-${q.shown.dateTo || "now"}`, "Заказы", exportTitle(view, q.list));
  }, [fetchShown, view, q]);

  const handleExportPDF = useCallback(async () => {
    const rows = await fetchShown();
    const title = exportTitle(view, q.list);
    const fmtNum = (n: number) => n.toLocaleString("ru");
    /*
      Три вещи, из-за которых эту выгрузку нельзя было никому отдать.

      Статус печатался значением колонки: «new», «processing», «delivered» —
      посреди русского отчёта. Словарь подписей лежит в src/lib/entity-labels.

      Названия магазинов и имена агентов заводят руками и подставлялись как
      есть: скобка в названии ломала разметку.

      Валюта была вписана словом «сум», при том что символ из настроек
      организации берётся тут же, в этом компоненте. Стоит он в заголовке
      колонки, а не у каждого числа.
    */
    const cur = escapeHtml(symbol);
    let html = `<div class="section"><h2>${escapeHtml(title)}</h2>
      <table><thead><tr><th>№</th><th>Дата</th><th>Магазин</th><th>Агент</th><th>Статус</th><th class="right">Сумма, ${cur}</th></tr></thead><tbody>`;
    for (const o of rows) {
      const dateStr = o.createdAt ? format(new Date(o.createdAt), "dd.MM.yyyy") : "—";
      html += `<tr><td>${escapeHtml(o.orderNumber)}</td><td>${dateStr}</td><td>${escapeHtml(o.shopName ?? "—")}</td><td>${escapeHtml(o.agentName ?? "—")}</td><td>${escapeHtml(labelled(ORDER_STATUS_LABEL, o.status))}</td><td class="right bold">${fmtNum(Number(o.total ?? 0))}</td></tr>`;
    }
    html += `</tbody></table></div>`;
    const total = rows.reduce((s: number, o: { total?: string | null }) => s + Number(o.total ?? 0), 0);
    html += `<div style="margin-top:16px;text-align:right;font-size:14px;font-weight:700">Итого: ${fmtNum(total)} ${cur} · ${rows.length} заказов</div>`;
    exportToPDF(title, html);
  }, [fetchShown, view, q.list, symbol]);

  const allVisibleIds = useMemo(() => (data?.data ?? []).map(o => o.id as number), [data]);
  const allSelected = allVisibleIds.length > 0 && allVisibleIds.every(id => selected.has(id));

  const toggleSelect = useCallback((id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, [setSelected]);

  const toggleSelectAll = useCallback(() => {
    setSelected(prev => {
      const next = new Set(prev);
      if (allSelected) {
        // Deselect only current page items
        for (const id of allVisibleIds) next.delete(id);
      } else {
        // Select all current page items (preserving other pages)
        for (const id of allVisibleIds) next.add(id);
      }
      return next;
    });
  }, [allSelected, allVisibleIds, setSelected]);

  const handleExportSelected = useCallback(async () => {
    if (selected.size === 0) return;
    const rows = await fetchSelected([...selected]);
    if (rows.length === 0) return;
    await exportToExcel(formatOrdersForExport(rows), `orders-selected`, "Заказы", `Выбранные заказы`);
  }, [fetchSelected, selected]);

  /* ─── Server-side KPI stats (all orders matching filters) ─── */
  // The tiles have to describe the same slice the table below them shows —
  // agent filter, search and payment chip included. Очереди и отчёт — два
  // запроса: у очереди нет периода по умолчанию, у отчёта он есть. Выбран
  // период явно — входы совпадают, и запрос уходит один.
  const { data: stats } = trpc.order.stats.useQuery(q.reportStats);
  const { data: queue } = trpc.order.stats.useQuery(q.queueStats);

  /**
   * Cells whose own controls must not also open the order page.
   *
   * The row is clickable; a select or a delete button inside it is not a place
   * where "open the order" is the intended outcome.
   */
  const CELL_STOPS_ROW_CLICK = new Set<ColumnId>(["status", "actions"]);

  /** A row exactly as orders.list returns it — no parallel type to drift. */
  type OrderRow = NonNullable<typeof data>["data"][number];

  const dateOnly = (v: unknown) => (v ? format(new Date(v as string), "dd.MM.yyyy") : "—");
  const dateTime = (v: unknown) => (v ? format(new Date(v as string), "dd.MM.yyyy HH:mm") : "—");

  const PRIORITY: Record<string, { ru: string; uz: string; color: string }> = {
    low:    { ru: "Низкий",  uz: "Past",   color: COLORS.textTertiary },
    normal: { ru: "Обычный", uz: "Oddiy",  color: COLORS.textSecondary },
    high:   { ru: "Высокий", uz: "Yuqori", color: COLORS.danger },
  };

  /**
   * One cell, chosen by column id.
   *
   * Lives beside the header rather than in the column config so it can reach
   * the page's own handlers and mutations; both are driven by the same
   * `cols.columns` array, which is what stops a header and its cell from ever
   * drifting apart.
   */
  const renderCell = (id: ColumnId, o: OrderRow) => {
    const row = o as unknown as Record<string, unknown>;
    switch (id) {
      case "orderNumber":
        return (
          <span className="flex items-center gap-1" style={{ fontFamily: F.display, fontWeight: 600, color: COLORS.primaryText }}>
            {o.orderNumber}
            {o.status === "delivered" && !o.closedAt && <Wallet size={12} aria-label={t("ждёт расчёта", "hisob-kitob kutmoqda")} style={{ color: "var(--color-warning-text)" }} />}
            <Eye className="h-3 w-3 opacity-0 group-hover:opacity-50" />
          </span>
        );
      case "createdAt":
        return dateOnly(o.createdAt);
      case "shopName":
        return <span style={{ color: COLORS.textPrimary }}>{o.shopName ?? "—"}</span>;
      case "agentName":
        return o.agentName ?? "—";
      case "territoryName":
        return <span style={{ fontSize: "12px", color: COLORS.textTertiary }}>{(row.territoryName as string) ?? "—"}</span>;
      case "paymentMethod":
        return o.paymentMethod && PAYMENT[o.paymentMethod] ? (
          <span style={{
            display: "inline-flex", alignItems: "center", gap: "4px",
            fontSize: "11px", fontWeight: 600, color: PAYMENT[o.paymentMethod].color,
            background: colorMix(PAYMENT[o.paymentMethod].color, 7),
            padding: "3px 8px", borderRadius: "6px",
          }}>
            {PAYMENT[o.paymentMethod][lang]}
          </span>
        ) : "—";
      case "total":
        return <span style={{ fontFamily: F.display, fontWeight: 600, color: COLORS.textPrimary }}>{fmt(o.total)}</span>;
      case "subtotal":
        return <span style={{ fontFamily: F.display }}>{fmt(row.subtotal as string)}</span>;
      case "discount":
        return Number(row.discount ?? 0) > 0
          ? <span style={{ fontFamily: F.display, color: COLORS.warning }}>{fmt(row.discount as string)}</span>
          : "—";
      case "itemCount":
        return <span style={{ fontFamily: F.display }}>{Number(row.itemCount ?? 0)}</span>;
      case "priority": {
        const p = PRIORITY[String(row.priority ?? "normal")];
        return p ? <span style={{ fontSize: "12px", color: p.color }}>{lang === "uz" ? p.uz : p.ru}</span> : "—";
      }
      case "deliveryStatus": {
        const d = DELIVERY_STATUS_LABEL[row.deliveryStatus as keyof typeof DELIVERY_STATUS_LABEL];
        return d ? <span style={{ fontSize: "12px" }}>{lang === "uz" ? d.uz : d.ru}</span> : "—";
      }
      case "courierName":
        return (row.courierName as string) ?? "—";
      case "deliveredAt":
        return dateTime(row.deliveredAt);
      case "updatedAt":
        return dateTime(row.updatedAt);
      case "notes":
        return row.notes
          ? <span title={String(row.notes)} style={{ display: "inline-block", maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{String(row.notes)}</span>
          : "—";
      case "status":
        return isOperatorOrCeo && !o.deletedAt ? (
          <Select value={o.status} onValueChange={(newStatus) => {
            if (newStatus !== o.status) handleStatusChange(o.id, newStatus);
          }}>
            <SelectTrigger style={{
              height: "28px", padding: "0 8px", fontSize: "11px", fontWeight: 600,
              borderRadius: "9999px", border: "none", width: "auto",
              // Запасной цвет — из палитры: литерал #5b6d8a равен светлому
              // фирменному и в тёмной теме остался бы синим на золотом экране.
              background: colorMix(STATUS[o.status]?.dot ?? COLORS.textTertiary, 8),
              color: STATUS[o.status]?.dot ?? COLORS.textTertiary,
            }}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(STATUS).map(([key, val]) => (
                <SelectItem key={key} value={key} style={{ fontSize: "12px" }}>
                  {lang === "uz" ? val.uz : val.ru}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <StatusBadge status={o.status} lang={lang} />
        );
      case "actions":
        return renderActions(o);
      default:
        return "—";
    }
  };

  const askDelete = async (id: number) => {
    const ok = await confirm({
      title: t("Удалить заказ?", "Buyurtmani o'chirish?"),
      message: t("Это действие нельзя отменить", "Bu amalni qaytarib bo'lmaydi"),
      danger: true,
      confirmText: t("Удалить", "O'chirish"),
    });
    if (ok) deleteOrder.mutate({ id });
  };

  const deleteButton = (id: number) => (
    <button
      onClick={() => askDelete(id)}
      style={{
        display: "flex", alignItems: "center", gap: "4px",
        padding: "4px 10px", fontSize: "11px", fontWeight: 500, fontFamily: F.body,
        borderRadius: "8px", border: `1px solid ${colorMix(COLORS.danger, 25)}`, cursor: "pointer",
        background: colorMix(COLORS.danger, 6), color: COLORS.danger,
      }}
    >
      <Trash2 size={11} />
    </button>
  );

  const renderActions = (o: OrderRow) => {
    if (o.deletedAt) {
      return canDeleteOrders ? (
        <button
          onClick={() => restoreOrder.mutate({ id: o.id })}
          style={{
            display: "flex", alignItems: "center", gap: "4px",
            padding: "4px 10px", fontSize: "11px", fontWeight: 500, fontFamily: F.body,
            borderRadius: "8px", border: `1px solid ${colorMix(COLORS.success, 25)}`, cursor: "pointer",
            background: colorMix(COLORS.success, 8), color: COLORS.success,
          }}
        >
          <RotateCcw size={11} />
          {t("Восстановить", "Tiklash")}
        </button>
      ) : null;
    }

    if (OPEN_STATUSES.includes(o.status)) {
      /*
        «В работу» и «Выполнен» меняют статус, а order.updateStatus —
        operatorQuery. Супервайзер видел обе кнопки и получал отказ: первая
        сразу, вторая — уже после заполнения окна приёмки.
      */
      if (!isOperatorOrCeo) return null;
      return (
        <div style={{ display: "flex", gap: "6px" }}>
          {o.status === "new" && (
            <button
              onClick={() => updateStatus.mutate({ id: o.id, status: "processing" })}
              style={{
                padding: "4px 10px", fontSize: "11px", fontWeight: 500, fontFamily: F.body,
                borderRadius: "8px", border: `1px solid ${COLORS.border}`, cursor: "pointer",
                background: COLORS.surface, color: COLORS.textSecondary,
              }}
            >
              {t("В работу", "Jarayonga")}
            </button>
          )}
          <button
            onClick={() => handleStatusChange(o.id, "delivered")}
            style={{
              padding: "4px 10px", fontSize: "11px", fontWeight: 600, fontFamily: F.body,
              borderRadius: "8px", border: "none", cursor: "pointer",
              background: "var(--color-primary)", color: "var(--color-on-primary)",
            }}
          >
            {t("Выполнен", "Bajarildi")}
          </button>
          {canDeleteOrders && deleteButton(o.id)}
        </div>
      );
    }

    const deletable = o.status === "new" || o.status === "processing" || o.status === "cancelled";
    return deletable && canDeleteOrders ? deleteButton(o.id) : null;
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  return (
    <>
    {/* Extra bottom space while the floating bulk-actions bar is up, so it
        doesn't sit on top of the very rows it's acting on — the bar is
        position:fixed and otherwise overlaps whatever the page scrolls under it. */}
    <div style={{ display: "flex", flexDirection: "column", gap: "24px", paddingBottom: selected.size > 0 ? "88px" : undefined }}>
      {/* ─── Header ─── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <h1 style={{ fontFamily: F.display, fontSize: "24px", fontWeight: 700, color: COLORS.textPrimary, letterSpacing: "-0.025em", margin: 0 }}>
            {t("Заказы", "Buyurtmalar")}
          </h1>
          <p style={{ fontSize: "13px", color: COLORS.textSecondary, margin: "4px 0 0" }}>
            {t("Управление заказами и отслеживание статусов", "Buyurtmalarni boshqarish va holatni kuzatish")}
            {data && (
              <span style={{ marginLeft: "8px", fontSize: "12px", color: COLORS.textTertiary }}>
                {data.total} {q.list.dateFrom || q.list.dateTo ? t("за период", "davr uchun") : t("в работе", "ishda")}
              </span>
            )}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          {/* Пустой период — «в работе», без отбора по датам: потому «Сбросить». */}
          <DateRangePicker
            from={q.shown.dateFrom}
            to={q.shown.dateTo}
            onChange={pickDates}
            onClear={() => pickDates("", "")}
            placeholder={t("Все даты", "Barcha sanalar")}
            active={!!(dateFrom || dateTo)}
            aria-label={t("Период", "Davr")}
            testId="orders-range"
          />
          <button onClick={handleExport} style={{
            display: "flex", alignItems: "center", gap: "6px", padding: "8px 14px",
            fontSize: "13px", fontWeight: 500, fontFamily: F.body, borderRadius: "10px",
            border: `1px solid ${COLORS.border}`, cursor: "pointer",
            background: COLORS.surface, color: COLORS.textSecondary,
          }}>
            <FileDown size={14} /> Excel
          </button>
          <button onClick={handleExportPDF} style={{
            display: "flex", alignItems: "center", gap: "6px", padding: "8px 14px",
            fontSize: "13px", fontWeight: 500, fontFamily: F.body, borderRadius: "10px",
            border: `1px solid ${COLORS.border}`, cursor: "pointer",
            background: COLORS.surface, color: COLORS.textSecondary,
          }}>
            <Printer size={14} /> PDF
          </button>
          {/* Погрузочные листы. Незакрытый лист держит свои заказы, и до сих
              пор попасть к нему было НЕОТКУДА: ручки были написаны, экрана не
              было, и сообщение «закройте прежний лист» вело в никуда. */}
          <button onClick={() => setShowLoadingLists(true)} className="neo-btn neo-btn-sm">
            <ClipboardList size={15} />
            <span>{t("Погрузочные листы", "Yuklash varaqalari")}</span>
          </button>
          <button onClick={() => setShowQuickOrder(true)} className="neo-btn-primary neo-btn-sm">
            <Plus size={16} />
            <span>{t("Новый заказ", "Yangi buyurtma")}</span>
          </button>
        </div>
      </div>

      {/* ─── Active / Archive ─── */}
      <div style={{ display: "inline-flex", borderRadius: "10px", overflow: "hidden", border: `1px solid ${COLORS.border}`, width: "fit-content" }}>
        <button onClick={() => switchSection("active")}
          style={{
            padding: "8px 16px", fontSize: "13px", fontWeight: 600, fontFamily: F.body, border: "none", cursor: "pointer",
            background: section === "active" ? COLORS.primary : COLORS.surface,
            color: section === "active" ? COLORS.onPrimary : COLORS.textSecondary,
            transition: "all 0.2s",
          }}>
          {t("Активные", "Faol")}
        </button>
        <button onClick={() => switchSection("archive")}
          style={{
            padding: "8px 16px", fontSize: "13px", fontWeight: 600, fontFamily: F.body, border: "none", cursor: "pointer",
            background: section === "archive" ? COLORS.primary : COLORS.surface,
            color: section === "archive" ? COLORS.onPrimary : COLORS.textSecondary,
            transition: "all 0.2s",
          }}>
          {t("Архив", "Arxiv")}
        </button>
      </div>

      {/*
        Сводка — одной строкой, а не семью плитками.

        Оператор открывает этот экран сто раз в день ради строк таблицы, а
        плитки занимали первый экран (на 1366px — два ряда), и таблица
        начиналась за прокруткой. Числа остались, но стали фильтрами: клик по
        «Новые» показывает новые. «Ожидает» — заказы, которые ждут решения
        офиса; раньше их не было ни в плитках, ни в чипах, и оператор о них не
        знал, пока агент не звонил.
      */}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
        {([
          { key: "", n: stats?.total ?? 0, ru: "Всего", uz: "Jami", icon: <ShoppingCart size={13} />, tone: undefined },
          { key: "pending", n: queue?.pendingCount ?? 0, ru: "Ожидает", uz: "Kutishda", icon: <Clock size={13} />, tone: (queue?.pendingCount ?? 0) > 0 ? "warning" : undefined },
          { key: "new", n: queue?.newCount ?? 0, ru: "Новые", uz: "Yangi", icon: <Clock size={13} />, tone: undefined },
          { key: "processing", n: queue?.processingCount ?? 0, ru: "В обработке", uz: "Jarayonda", icon: <RefreshCw size={13} />, tone: undefined },
          { key: "shipped", n: queue?.shippedCount ?? 0, ru: "Отгружены", uz: "Yuklandi", icon: <Truck size={13} />, tone: undefined },
          { key: "delivered", n: stats?.deliveredCount ?? 0, ru: "Доставлены", uz: "Yetkazildi", icon: <CheckCircle2 size={13} />, tone: undefined },
          { key: "money", n: queue?.awaitingMoneyCount ?? 0, ru: "Ждут расчёта", uz: "Hisob-kitob kutmoqda", icon: <Wallet size={13} />, tone: (queue?.awaitingMoneyCount ?? 0) > 0 ? "warning" : undefined },
          { key: "cancelled", n: stats?.cancelledCount ?? 0, ru: "Отменены", uz: "Bekor", icon: <XCircle size={13} />, tone: undefined },
        ] as const).map(s => {
          const active = status === s.key;
          const warn = s.tone === "warning";
          return (
            <button
              key={s.key || "all"}
              type="button"
              onClick={() => { setStatus(active ? "" : s.key); setPage(1); }}
              className="neo-btn"
              aria-pressed={active}
              style={{
                fontSize: "12px", padding: "6px 10px", gap: "6px",
                color: active ? COLORS.onPrimary : warn ? "var(--color-warning-text)" : COLORS.textSecondary,
                background: active ? "var(--color-primary)" : warn ? "var(--color-warning-subtle)" : undefined,
              }}
            >
              {s.icon}
              <span className="font-data" style={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{s.n.toLocaleString()}</span>
              <span>{t(s.ru, s.uz)}</span>
            </button>
          );
        })}
        <span style={{ marginLeft: "auto", fontSize: "12px", color: COLORS.textSecondary, display: "flex", alignItems: "center", gap: "6px" }}>
          <DollarSign size={13} />
          <span>{t("на сумму", "summasi")}</span>
          <span className="font-data" style={{ fontWeight: 700 }}>{fmt(stats?.totalRevenue ?? 0)}</span>
          {(stats?.cancelledCount ?? 0) > 0 && (stats?.cancelledCount ?? 0) < (stats?.total ?? 0) && <span style={{ color: COLORS.textTertiary }}>{t("без отменённых", "bekor qilinganlarsiz")}</span>}
        </span>
      </div>

      {/* ─── View Mode Toggle + Filter Chips ─── */}
      {!isMobile && (
        <div className="flex items-center justify-between">
          <OrderFilterChips
            filters={chipFilters}
            onChange={setChipFilters}
            savedFilters={savedFilters?.map(f => ({ id: f.id, name: f.name, filterConfig: f.filterConfig }))}
            onSave={(name, config) => saveFilterMut.mutate({ name, config: config as Record<string, unknown> })}
            onDelete={(id) => deleteFilterMut.mutate({ id })}
            onLoad={setChipFilters}
          />
          <Tabs value={viewMode} onValueChange={v => setViewMode(v as typeof viewMode)}>
            <TabsList className="h-8">
              <TabsTrigger value="table" className="px-2.5 h-6 text-xs" title={t("Таблица", "Jadval")}><TableIcon className="h-3.5 w-3.5" /></TabsTrigger>
              <TabsTrigger value="kanban" className="px-2.5 h-6 text-xs" title={t("Доска", "Doska")}><LayoutGrid className="h-3.5 w-3.5" /></TabsTrigger>
              {isOperatorOrCeo && (
                <TabsTrigger value="agents" className="px-2.5 h-6 text-xs" title={t("По агентам", "Agentlar bo'yicha")}><Users className="h-3.5 w-3.5" /></TabsTrigger>
              )}
            </TabsList>
          </Tabs>
        </div>
      )}

      {/* ─── Filters ─── */}
      <div style={{
        display: "flex", gap: "12px", flexWrap: "wrap",
        background: COLORS.surface, borderRadius: "16px", padding: "16px 20px",
        boxShadow: SHADOW,
      }}>
        <SearchInput
          key={searchFieldKey}
          // Начало подсказки прежнее: по нему поле находит съёмка справки (scripts/screenshots.mjs).
          placeholder={t("Поиск заказов: номер, магазин, владелец, телефон…", "Buyurtma qidirish: raqam, do'kon, egasi, telefon…")}
          initialValue={debouncedSearch}
          onSearch={handleSearch}
          style={{ flex: "1 1 160px" }}
        />
        <PremiumSelect value={status} onChange={v => { setStatus(v); setPage(1); }}
          options={[{value:"",label:t("Все статусы","Barcha holatlar")},...Object.entries(STATUS).map(([k,v])=>({value:k,label:lang==="uz"?v.uz:v.ru}))]}
          width="180px" />
        {isOperatorOrCeo && (
          <PremiumSelect
            multiple
            value={agentFilter}
            onChange={v => { setAgentsRaw(v.join(",")); setPage(1); }}
            aria-label={t("Агент", "Agent")}
            placeholder={t("Все агенты", "Barcha agentlar")}
            summarize={n => t(`Агентов: ${n}`, `Agentlar: ${n}`)}
            options={[
              { value: "", label: t("Все агенты", "Barcha agentlar") },
              // Sourced from the same rollup the by-agent view uses, so the
              // list covers everyone who actually placed an order — including
              // an operator or CEO who entered one directly, or a since-
              // deactivated agent. A plain role='agent' list would quietly
              // offer no way to filter to those orders.
              ...agentFilterOptions,
            ]}
            width="200px" />
        )}
        {isOperatorOrCeo && (
          <PremiumSelect
            value={courierRaw}
            onChange={v => { setCourierRaw(v); setPage(1); }}
            aria-label={t("Курьер", "Kuryer")}
            options={[
              { value: "", label: t("Все курьеры", "Barcha kuryerlar") },
              ...(couriersData?.data ?? []).map(c => ({ value: String(c.id), label: c.name })),
              // Пришли по ссылке с курьером, которого нет в списке (уволен, сотый) — фильтр виден, а не пуст.
              ...(courierRaw && !(couriersData?.data ?? []).some(c => String(c.id) === courierRaw) ? [{ value: courierRaw, label: t(`Курьер №${courierRaw}`, `Kuryer №${courierRaw}`) }] : []),
            ]}
            width="180px" />
        )}

        {/* Only the desktop table has columns to configure; the card and kanban
            views have no such thing, so the control follows the table. */}
        {viewMode === "table" && (
          <ColumnSettings
            all={cols.all}
            hidden={cols.layout.hidden}
            onToggle={cols.toggle}
            onMove={cols.move}
            onReset={cols.reset}
            isCustomised={cols.isCustomised}
            t={t}
            lang={lang}
          />
        )}
      </div>

      {/* By-agent view */}
      {viewMode === "agents" && isOperatorOrCeo && (
        agentsLoading ? (
          <div style={{
            background: COLORS.surface, borderRadius: "16px", padding: "48px",
            textAlign: "center", boxShadow: SHADOW,
            fontFamily: F.body, fontSize: "13px", color: COLORS.textTertiary,
          }}>
            {t("Загрузка…", "Yuklanmoqda…")}
          </div>
        ) : (
          <OrderAgentGroups
            agents={agentSummary ?? []}
            expandedAgentId={expandedAgentId}
            expandedOrders={(expandedAgentOrders?.data ?? []).map(o => ({
              id: o.id as number,
              orderNumber: o.orderNumber,
              status: o.status,
              total: o.total ?? "0",
              shopName: o.shopName ?? null,
              paymentMethod: o.paymentMethod ?? "cash",
              createdAt: o.createdAt as string | Date,
            }))}
            expandedLoading={expandedOrdersLoading}
            // Collapsing clears the selection: those orders are no longer on
            // screen, and acting on an invisible selection is how an operator
            // ends up changing something they didn't mean to.
            onToggleAgent={(agentId) => {
              setExpandedAgentId(prev => (prev === agentId ? null : agentId));
              clearSelection();
            }}
            selected={selected}
            onToggleOrder={toggleSelect}
            onToggleAllForAgent={(ids) => {
              const allOn = ids.length > 0 && ids.every(id => selected.has(id));
              setSelected(prev => {
                const next = new Set(prev);
                // Было тернарником в позиции выражения: значение никуда не
                // шло, а читалось как «вычисляем и выбрасываем».
                for (const id of ids) {
                  if (allOn) next.delete(id);
                  else next.add(id);
                }
                return next;
              });
            }}
            onOrderClick={openOrder}
            fmt={fmt}
            t={t}
            lang={lang}
          />
        )
      )}

      {/* Kanban view */}
      {viewMode === "kanban" && !isMobile && (
        <OrderKanbanBoard
          orders={(data?.data ?? []).map(o => ({
            id: o.id as number,
            orderNumber: o.orderNumber,
            status: o.status,
            total: o.total ?? "0",
            shopName: o.shopName,
            agentName: o.agentName,
            territoryName: (o as Record<string, unknown>).territoryName as string | null,
            paymentMethod: o.paymentMethod ?? "cash",
          }))}
          onOrderClick={openOrder}
          // Доску супервайзер смотрит, но карточки не двигает: смена статуса
          // — operatorQuery, и перетаскивание кончалось бы отказом.
          onStatusChange={isOperatorOrCeo ? (orderId, newStatus) => handleStatusChange(orderId, newStatus) : undefined}
          currency={symbol}
        />
      )}

      {/* ─── Mobile Cards ─── */}
      {isMobile ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {isLoading
            ? Array.from({ length: 5 }).map((_, i) => (
                <div key={i} style={{ height: "88px", borderRadius: "16px", background: COLORS.surfaceLight, animation: `slideUp ${0.4 + i * 0.05}s ease` }} />
              ))
            : data?.data.length === 0
            ? <p style={{ textAlign: "center", color: COLORS.textSecondary, padding: "56px 0", fontSize: "13px", fontFamily: F.body }}>{t("Нет заказов", "Buyurtma yo'q")}</p>
            : data?.data.map(o => {
                // Неизвестное состояние — кодом и серым, а не «Новым»: см. theme.tsx.
                const s = STATUS[o.status] ?? { ru: o.status, uz: o.status, dot: COLORS.textTertiary };
                return (
                  <div
                    key={o.id}
                    style={{
                      background: COLORS.surface, borderRadius: "16px", overflow: "hidden",
                      cursor: "pointer", boxShadow: SHADOW, transition: "transform 0.15s",
                      animation: `slideUp ${0.4 + 0.02}s ease`,
                    }}
                    onClick={() => openOrder(o.id as number)}
                  >
                    <div style={{ display: "flex" }}>
                      <div style={{ width: "4px", flexShrink: 0, borderRadius: "16px 0 0 16px", background: s.dot }} />
                      {isOperatorOrCeo && (
                        <div
                          className="tap"
                          style={{ display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}
                          onClick={e => e.stopPropagation()}
                        >
                          <button onClick={() => toggleSelect(o.id as number)}
                            style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                            {selected.has(o.id as number)
                              ? <CheckSquare size={18} style={{ color: COLORS.primaryText }} />
                              : <Square size={18} style={{ color: COLORS.textTertiary }} />
                            }
                          </button>
                        </div>
                      )}
                      <div style={{ flex: 1, padding: "14px 16px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                          <span style={{ fontFamily: F.display, fontSize: "14px", fontWeight: 600, color: COLORS.textPrimary }}>
                            {o.orderNumber}
                          </span>
                          <StatusBadge status={o.status} lang={lang} />
                        </div>
                        <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: "8px" }}>
                          <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                              <Store size={12} style={{ color: COLORS.textSecondary, flexShrink: 0 }} />
                              <span style={{ fontSize: "13px", color: COLORS.textPrimary, maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {o.shopName ?? "—"}
                              </span>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                              <User size={12} style={{ color: COLORS.textSecondary, flexShrink: 0 }} />
                              <span style={{ fontSize: "12px", color: COLORS.textSecondary }}>
                                {o.agentName ?? "—"} · {o.createdAt ? format(new Date(o.createdAt), "d MMM", { locale: dateLocale(lang) }) : ""}
                              </span>
                            </div>
                            {o.paymentMethod && PAYMENT[o.paymentMethod] && (
                              <span style={{
                                display: "inline-flex", alignItems: "center", gap: "4px", marginTop: "4px",
                                fontSize: "10px", fontWeight: 600, color: PAYMENT[o.paymentMethod].color,
                                background: colorMix(PAYMENT[o.paymentMethod].color, 7),
                                padding: "2px 6px", borderRadius: "4px",
                              }}>
                                {PAYMENT[o.paymentMethod][lang]}
                              </span>
                            )}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                            <span data-testid="order-card-total" style={{ fontFamily: F.display, fontSize: "16px", fontWeight: 700, color: COLORS.textPrimary, whiteSpace: "nowrap" }}>
                              {fmt(o.total)}
                            </span>
                            <ChevronRight size={15} style={{ color: COLORS.textSecondary }} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
        </div>
      ) : viewMode === "kanban" || viewMode === "agents" ? null : (
        /* ─── Desktop Table ─── */
        <div ref={listRef} style={{
          background: COLORS.surface, borderRadius: "24px", overflow: "hidden",
          boxShadow: SHADOW,
        }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: COLORS.surfaceLight }}>
                {/* Выделение нужно только для массовых действий, а они все
                    operatorQuery. Тому, у кого панели нет, галочки только
                    обещают то, чего не будет. */}
                {isOperatorOrCeo && (
                <th style={{ width: "40px", padding: "12px 8px 12px 16px", textAlign: "center" }}>
                  <button onClick={toggleSelectAll} style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {allSelected
                      ? <CheckSquare size={16} style={{ color: COLORS.primaryText }} />
                      : <Square size={16} style={{ color: COLORS.textTertiary }} />
                    }
                  </button>
                </th>
                )}
                {cols.columns.map(c => {
                  /*
                    Сортирует сервер, по всему списку, а не по видимым строкам:
                    крупный заказ со второй страницы должен встать на первую.
                    Порядок уходит в адрес и в выгрузку — файл идёт так же, как
                    таблица.
                  */
                  const key = SORTABLE[c.id];
                  const sorted = key !== undefined && sortBy === key;
                  const label = lang === "uz" ? c.label.uz : c.label.ru;
                  return (
                    <th key={c.id}
                      aria-sort={sorted ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                      style={{
                        textAlign: c.align === "right" ? "right" : "left", padding: "12px 16px",
                        fontFamily: F.display, fontSize: "10px", fontWeight: 600,
                        textTransform: "uppercase", letterSpacing: "0.08em",
                        color: COLORS.textTertiary, borderBottom: `1px solid ${COLORS.border}`,
                      }}>
                      {key ? (
                        <button type="button" onClick={() => sortByColumn(key)}
                          title={t("Сортировать", "Saralash")}
                          style={{
                            display: "inline-flex", alignItems: "center", gap: "4px",
                            background: "none", border: "none", padding: 0, cursor: "pointer",
                            font: "inherit", letterSpacing: "inherit", textTransform: "inherit",
                            color: sorted ? COLORS.primaryText : "inherit",
                          }}>
                          {label}
                          {sorted
                            ? (sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />)
                            : <ArrowUpDown size={11} style={{ opacity: 0.35 }} />}
                        </button>
                      ) : label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {isLoading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i} style={{ borderBottom: `1px solid ${COLORS.border}` }}>
                      <td colSpan={cols.columns.length + 1} style={{ padding: "16px" }}>
                        <div style={{ height: "16px", borderRadius: "6px", background: COLORS.surfaceLight, animation: `slideUp ${0.4 + i * 0.05}s ease` }} />
                      </td>
                    </tr>
                  ))
                : data?.data.length === 0
                ? <tr><td colSpan={cols.columns.length + 1} style={{ padding: "56px 16px", textAlign: "center", color: COLORS.textSecondary, fontSize: "13px", fontFamily: F.body }}>{t("Нет заказов", "Buyurtma yo'q")}</td></tr>
                : data?.data.map(o => (
                    <tr
                      key={o.id}
                      style={{
                        borderBottom: `1px solid ${COLORS.border}`,
                        cursor: "pointer", transition: "background 0.15s",
                        opacity: o.deletedAt ? 0.5 : 1,
                        background: o.deletedAt ? colorMix(COLORS.danger, 3) : "transparent",
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = colorMix(COLORS.surfaceLight, 50))}
                      onMouseLeave={e => (e.currentTarget.style.background = o.deletedAt ? colorMix(COLORS.danger, 3) : "transparent")}
                      onClick={() => openOrder(o.id as number)}
                    >
                      {isOperatorOrCeo && (
                      <td style={{ padding: "14px 8px 14px 16px", textAlign: "center" }} onClick={e => e.stopPropagation()}>
                        <button onClick={() => toggleSelect(o.id as number)}
                          style={{ background: "none", border: "none", cursor: "pointer", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                          {selected.has(o.id as number)
                            ? <CheckSquare size={16} style={{ color: COLORS.primaryText }} />
                            : <Square size={16} style={{ color: COLORS.textTertiary }} />
                          }
                        </button>
                      </td>
                      )}
                      {cols.columns.map(c => (
                        <td
                          key={c.id}
                          style={{
                            padding: "14px 16px",
                            textAlign: c.align === "right" ? "right" : "left",
                            fontSize: "13px",
                            color: COLORS.textSecondary,
                          }}
                          onClick={CELL_STOPS_ROW_CLICK.has(c.id) ? (e => e.stopPropagation()) : undefined}
                        >
                          {renderCell(c.id, o)}
                        </td>
                      ))}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ─── Pagination ─── */}
      {/* Paging belongs to the flat list; the agent view pages within each
          expanded agent instead, and the board shows the current page as-is. */}
      {/* Выбор размера виден, пока список длиннее самой короткой страницы:
          иначе, выбрав 100 на длинном списке, к 25 было бы уже не вернуться. */}
      {viewMode === "table" && data && data.total > ORDER_PAGE_SIZES[0] && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
          <span style={{ fontSize: "13px", color: COLORS.textSecondary, fontFamily: F.body }}>{data.total} {t("всего", "jami")}</span>
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <PremiumSelect
              aria-label={t("Строк на странице", "Sahifadagi qatorlar")}
              value={String(pageSize)}
              onChange={v => { setSizeRaw(v); setPage(1); }}
              options={ORDER_PAGE_SIZES.map(n => ({ value: String(n), label: t(`По ${n}`, `${n} tadan`) }))}
              width="110px" />
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} style={{
              padding: "6px 12px", fontSize: "13px", fontFamily: F.body, borderRadius: "8px",
              border: `1px solid ${COLORS.border}`, cursor: "pointer",
              background: COLORS.surface, color: COLORS.textSecondary,
              opacity: page === 1 ? 0.4 : 1,
            }}>
              {t("Назад", "Orqaga")}
            </button>
            <button onClick={() => setPage(p => p + 1)} disabled={page * pageSize >= data.total} style={{
              padding: "6px 12px", fontSize: "13px", fontFamily: F.body, borderRadius: "8px",
              border: `1px solid ${COLORS.border}`, cursor: "pointer",
              background: COLORS.surface, color: COLORS.textSecondary,
              opacity: page * pageSize >= data.total ? 0.4 : 1,
            }}>
              {t("Далее", "Keyingi")}
            </button>
          </div>
        </div>
      )}
    </div>
    {/* ── Bulk Actions Bar ── */}
    {/* Все действия панели — operatorQuery: массовая смена статуса,
        назначение агента и курьера, накладные, лист загрузки. */}
    {isOperatorOrCeo && (
    <OrderBulkActions
      selectedCount={selected.size}
      onClearSelection={() => clearSelection()}
      /*
        Порядок в Set — порядок добавления, поэтому «первые 50» это первые
        отмеченные, а не случайные. Человек снимает лишнее одним нажатием и
        продолжает с тем, что уже отобрал.
      */
      onTrimSelection={() => setSelected(prev => new Set(Array.from(prev).slice(0, 50)))}
      onPrintInvoices={() => setShowInvoiceModal(true)}
      onCreateLoadingList={() => setShowLoadingListModal(true)}
      onChangeStatus={async (newStatus) => {
        const ids = Array.from(selected);
        /*
          Селект менял статус у всей пачки без вопроса, а «Выполнить» рядом —
          с подтверждением. Один промах по списку — и пятьдесят заказов
          отменены. Теперь тот же вопрос: сколько заказов и куда.
        */
        const label = labelled(ORDER_STATUS_LABEL, newStatus, lang);
        const ok = await confirm({
          title: t(`Перевести ${ids.length} заказ(ов) в «${label}»?`, `${ids.length} ta buyurtma «${label}» holatiga o'tkazilsinmi?`),
          message: t("Статус изменится у всех выбранных заказов.", "Holat barcha tanlangan buyurtmalarda o'zgaradi."),
          confirmText: t("Перевести", "O'tkazish"),
          danger: newStatus === "cancelled" || newStatus === "returned",
        });
        if (ok) bulkUpdateStatus.mutate({ orderIds: ids, status: newStatus as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned" });
      }}
      onComplete={async () => {
        const ids = Array.from(selected);
        // Bulk completion only marks the goods as handed over — it deliberately
        // records no payment, since the amount differs per order. Money is
        // settled per order via the completion modal or "Новый долг".
        // Orders placed on credit ("Долг") had their full total booked to the
        // shop's debt the moment they were created — completing them here
        // doesn't add to that debt, but it doesn't clear it either, so the
        // operator needs to know which of their selection will still be owed.
        const selectedRows = await fetchSelected(ids);
        const debtRows = selectedRows.filter((o: { paymentMethod?: string }) => o.paymentMethod === "debt");
        const debtTotal = debtRows.reduce((s: number, o: { total: string }) => s + Number(o.total), 0);

        const baseMessage = t(
          "Заказы получат статус «Доставлен», товар спишется со склада. Оплата не записывается.",
          "Buyurtmalar «Yetkazildi» holatini oladi, tovar omboridan yechiladi. To'lov yozilmaydi.",
        );
        const debtWarning = debtRows.length > 0
          ? t(
              ` Из них ${debtRows.length} в долг (${fmt(debtTotal)}) — после выполнения долг магазинов за них останется, оплату нужно записать отдельно.`,
              ` Ulardan ${debtRows.length} tasi qarzga (${fmt(debtTotal)}) — bajarilgandan keyin ham do'konlar qarzi saqlanadi, to'lovni alohida yozib qo'ying.`,
            )
          : "";

        const ok = await confirm({
          title: t(`Выполнить ${ids.length} заказ(ов)?`, `${ids.length} ta buyurtma bajarilsinmi?`),
          message: baseMessage + debtWarning,
          confirmText: t("Выполнить", "Bajarish"),
        });
        if (ok) bulkUpdateStatus.mutate({ orderIds: ids, status: "delivered" });
      }}
      onCompleteWithPayment={() => {
        // Раньше здесь было подтверждение, после которого КАЖДЫЙ заказ
        // записывался оплаченным на полную сумму. Частичной оплаты и
        // частичного возврата пачкой не было вовсе, хотя именно так чаще
        // всего и происходит: часть денег принесли, часть товара вернули.
        // Теперь открывается таблица, где сумма правится по каждому заказу,
        // а итог виден до нажатия.
        setShowBulkCompletion(true);
      }}
      onAssignAgent={(agentId) => {
        const ids = Array.from(selected);
        bulkAssignAgent.mutate({ orderIds: ids, agentId });
      }}
      onAssignCourier={(courierId) => {
        const ids = Array.from(selected);
        bulkAssignCourier.mutate({ orderIds: ids, courierId });
      }}
      onExportExcel={handleExportSelected}
      onAcceptClaimed={canAcceptMoney ? () => setShowAcceptClaimed(true) : undefined}
      acceptClaimedFirst={status === "money"}
      agents={agentsData?.data?.map(a => ({ id: a.id, name: a.name }))}
      couriers={couriersData?.data?.map(c => ({ id: c.id, name: c.name }))}
    />
    )}

    {/* ── Вечерняя сдача курьера: «Принять по заявленному» ── */}
    {canAcceptMoney && (
      <AcceptClaimedModal
        open={showAcceptClaimed}
        orderIds={Array.from(selected)}
        onClose={() => setShowAcceptClaimed(false)}
        onDone={clearSelection}
      />
    )}

    {/* ── Invoice Print Modal ── */}
    <InvoicePrintModal
      open={showInvoiceModal}
      onOpenChange={setShowInvoiceModal}
      orderIds={Array.from(selected)}
      onDone={() => { invalidateOrderCaches(); }}
    />

    {/* ── Loading List Modal ── */}
    <LoadingListsModal open={showLoadingLists} onOpenChange={setShowLoadingLists} />

    <LoadingListModal
      open={showLoadingListModal}
      onOpenChange={setShowLoadingListModal}
      orderIds={Array.from(selected)}
      onDone={() => { invalidateOrderCaches(); }}
    />

    {/* ── Quick Order Modal ── */}
    <QuickOrderModal
      open={showQuickOrder}
      onOpenChange={setQuickOrderOpen}
      onCreated={() => { invalidateOrderCaches(); }}
    />

    {dialog}

    {/* ── Массовое завершение с таблицей ── */}
    {showBulkCompletion && !bulkCompletionLoading && (
      <BulkCompletionModal
        open={showBulkCompletion}
        onClose={() => setShowBulkCompletion(false)}
        orders={bulkCompletionOrders ?? []}
        currency={symbol}
        saving={bulkCompleteDetailed.isPending}
        onSave={(entries: BulkEntry[]) => bulkCompleteDetailed.mutate({ entries })}
      />
    )}

    {/* ── Completion Flow Modal ── */}
    {completionOrderData && (
      <CompletionFlowModal
        open={showCompletion}
        onClose={() => { setShowCompletion(false); setPendingStatus(null); setCompletionOrderId(null); }}
        mode={completionMode}
        orderNumber={completionOrderData.orderNumber}
        orderTotal={completionOrderData.total}
        items={(completionOrderData.items ?? []).map(i => ({
          id: i.id,
          productName: i.productName ?? "",
          productCode: i.productCode ?? undefined,
          quantity: Number(i.quantity),
          unitPrice: i.unitPrice,
          unit: i.unit ?? undefined,
          subtotal: i.subtotal,
          deliveredQuantity: i.deliveredQuantity === null ? null : Number(i.deliveredQuantity),
          returnReason: i.returnReason,
        }))}
        currency={symbol}
        saving={completionSaving}
        onSave={handleCompletionSave}
      />
    )}
    </>
  );
}
