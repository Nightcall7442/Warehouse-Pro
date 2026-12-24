import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { keepPreviousData } from "@tanstack/react-query";
import { Archive, ClipboardList } from "lucide-react";
import { CLOSED_ORDER_STATUSES } from "@contracts/constants";
import { ORDER_PAGE_SIZES } from "@contracts/order-list";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { FROM_ORDERS_LIST } from "@/hooks/useBackToOrders";
import { useCan } from "@/hooks/useCan";
import { COMPLETION_STATUSES } from "@/hooks/useCompletionFlow";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet, useMedia } from "@/hooks/use-width";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useOrderColumns } from "@/hooks/useOrderColumns";
import { useOrderSelection } from "@/hooks/useOrderSelection";
import { useOrdersExport } from "@/hooks/useOrdersExport";
import { useOrdersView } from "@/hooks/useOrdersView";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { deleteOrderQuestion } from "@/lib/delete-order";
import { errorText } from "@/lib/error-text";
import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ConfirmDialog";
import { Pager } from "@/components/Pager";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import type { CompletionMode } from "@/components/orders/CompletionFlowModal";
import { LoadingListsModal } from "@/components/orders/LoadingListsModal";
import { OrderAgentGroups } from "@/components/orders/OrderAgentGroups";
import { OrderCompletion } from "@/components/orders/OrderCompletion";
import { OrderKanbanBoard } from "@/components/orders/OrderKanbanBoard";
import { OrderPhoneCard } from "@/components/orders/OrderPhoneCard";
import { OrderRowActions } from "@/components/orders/OrderRowActions";
import { OrdersBulk } from "@/components/orders/OrdersBulk";
import { OrdersTable, type OrderRow } from "@/components/orders/OrdersTable";
import { OrdersToolbar } from "@/components/orders/OrdersToolbar";
import { QuickOrderModal } from "@/components/orders/QuickOrderModal";
import AgentOrders from "./AgentOrders";

type OrderStatus = "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned";

/** Сколько карточек кладём на доску: страница в 25 строк показывала от работы кусок и молчала об этом. */
const BOARD_SIZE = 200;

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

/**
 * «Заказы» оператора: сама страница — запросы и сборка.
 *
 * Чем настроен список — hooks/useOrdersView (адрес страницы), отметки —
 * hooks/useOrderSelection, выгрузки — hooks/useOrdersExport, верх страницы —
 * OrdersToolbar, пачка — OrdersBulk.
 */
function OperatorOrders() {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const stacked = useMedia("(max-width: 1599.98px)");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const isOperatorOrCeo = user?.role === "ceo" || user?.role === "operator";
  /*
    Удаление заказа арендатор может закрыть оператору (Настройки → Права
    оператора). Кнопку тогда не рисуем: сервер всё равно откажет, а кнопка,
    существующая ради отказа, — худший вид интерфейса.
  */
  const can = useCan();
  const canDeleteOrders = isOperatorOrCeo && can("orders.delete");
  // «Принять по заявленному» и «Выполнить с оплатой» — то же право, что «Закрыть расчёт» в карточке.
  const canAcceptMoney = isOperatorOrCeo && can("payments.accept");
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const { confirm, dialog } = useConfirm();

  const v = useOrdersView(phone);
  const pick = useOrderSelection();
  const out = useOrdersExport(v);
  const cols = useOrderColumns(user?.tenantId, user?.id);
  // Вида «По агентам» у супервайзера нет: ссылка на него открывала пустую страницу.
  const viewMode = v.viewMode === "agents" && !isOperatorOrCeo ? "table" : v.viewMode;
  const board = viewMode === "kanban";
  // «Далее» стоит под таблицей: без этого вторая страница открывалась с того же места, где кончилась первая.
  const listRef = useRef<HTMLDivElement>(null);
  useScrollTopOnChange(v.page, listRef);

  // Заказ открывается страницей, не панелью сбоку: карточка — рабочее место
  // оператора (расчёт, состав, история), а панель справа резала её в узкую
  // колонку и дублировала экран (владелец, 18.09.2026). Пометка в переходе —
  // чтобы «Назад» в карточке знал, что за ним этот список.
  const openOrder = (id: number) => navigate(`/orders/${id}`, { state: FROM_ORDERS_LIST });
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

  // Оба списка нужны только панели массовых действий, а user.list открыт
  // руководителю и оператору: у супервайзера эти два запроса уходили в отказ
  // на каждом открытии страницы.
  const { data: agentsData } = trpc.user.list.useQuery({ role: "agent", pageSize: 200 }, { enabled: isOperatorOrCeo });
  const { data: couriersData } = trpc.user.list.useQuery({ role: "courier", pageSize: 100 }, { enabled: isOperatorOrCeo });
  const couriers = couriersData?.data?.map(c => ({ id: c.id, name: c.name }));

  const { data, isLoading, isLoadingError, isPlaceholderData, refetch } = trpc.order.list.useQuery({
    page: board ? 1 : v.page, pageSize: board ? BOARD_SIZE : v.pageSize,
    ...v.q.list,
  }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого
    // смена запроса обнуляет data, и страница падает в скелетон на каждый
    // ввод — именно это и выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const lastPage = data ? Math.max(1, Math.ceil(data.total / v.pageSize)) : undefined;
  const { page, setPage } = v;
  useEffect(() => {
    // Последнюю страницу разобрали пачкой — показываем ту, что стала последней.
    // Стояло «Нет заказов», хотя впереди было ещё три страницы работы.
    if (lastPage !== undefined && !isPlaceholderData && !board && page > lastPage) setPage(lastPage);
  }, [lastPage, isPlaceholderData, board, page, setPage]);

  // Плитки описывают тот же срез, что и таблица под ними. Очереди и отчёт —
  // два запроса: у очереди нет периода по умолчанию, у отчёта он есть. Выбран
  // период явно — входы совпадают, и запрос уходит один.
  const { data: report, isLoadingError: reportFailed } = trpc.order.stats.useQuery(v.q.reportStats);
  const { data: queue, isLoadingError: queueFailed } = trpc.order.stats.useQuery(v.q.queueStats);
  // Нужна и виду «По агентам», и списку агентов в панели — поэтому грузится всегда.
  const { data: agentRows, isLoadingError: agentsFailed, refetch: refetchAgents } = trpc.order.agentSummary.useQuery(v.q.agentSummary, { enabled: isOperatorOrCeo });

  const updateStatus = trpc.order.updateStatus.useMutation({
    onSuccess: (_, sent) => {
      invalidateOrderCaches();
      if ((CLOSED_ORDER_STATUSES as readonly string[]).includes(sent.status)) pick.drop(sent.id);
      notify.success(t("Заказ обновлён", "Buyurtma yangilandi"));
    },
    onError: e => notify.error(errorText(e)),
  });
  const deleteOrder = trpc.order.delete.useMutation({
    onSuccess: (_, sent) => { invalidateOrderCaches(); pick.drop(sent.id); notify.success(t("Заказ в архиве", "Buyurtma arxivda")); },
    onError: e => notify.error(errorText(e)),
  });
  const restoreOrder = trpc.order.restore.useMutation({
    onSuccess: () => { invalidateOrderCaches(); notify.success(t("Заказ восстановлен", "Buyurtma tiklandi")); },
    onError: e => notify.error(errorText(e)),
  });
  const isBusy = (id: number) => [updateStatus, deleteOrder, restoreOrder].some(m => m.isPending && m.variables?.id === id);

  const [completing, setCompleting] = useState<{ id: number; status: string; mode: CompletionMode } | null>(null);
  const changeStatus = async (id: number, next: string) => {
    // «Доставлен» — это ещё и деньги: сначала окно завершения.
    const mode = COMPLETION_STATUSES[next];
    if (mode) { setCompleting({ id, status: next, mode }); return; }
    if (next === "cancelled" || next === "returned") {
      /*
        Остальные статусы меняются в строке сразу, эти два — с вопросом: они
        отпускают товар и снимают долг магазина, а стоят в списке рядом с
        «Доставлен». Пачка об этом спрашивала, одна строка — нет.
      */
      const number = rows.find(o => o.id === id)?.orderNumber ?? `№${id}`;
      const ok = await confirm({
        title: next === "cancelled" ? t(`Отменить заказ ${number}?`, `${number} buyurtmasi bekor qilinsinmi?`) : t(`Оформить возврат по заказу ${number}?`, `${number} buyurtmasi qaytarilsinmi?`),
        message: t(
          "Товар под заказ больше не держится, его сумма уходит из долга магазина. Вернуть заказ в работу можно, если товара на складе ещё хватит.",
          "Tovar buyurtma uchun band bo'lib turmaydi, summasi do'kon qarzidan chiqadi. Omborda tovar yetsa, buyurtmani ishga qaytarish mumkin.",
        ),
        confirmText: next === "cancelled" ? t("Отменить заказ", "Bekor qilish") : t("Вернуть", "Qaytarish"),
        danger: true,
      });
      if (!ok) return;
    }
    updateStatus.mutate({ id, status: next as OrderStatus });
  };
  const askDelete = async (o: OrderRow) => {
    if (await confirm(deleteOrderQuestion(t, o.orderNumber))) deleteOrder.mutate({ id: o.id });
  };

  const archive = v.section === "archive";
  const Nothing = archive ? Archive : ClipboardList;
  const empty = (
    <div className="empty-inline">
      <Nothing size={26} aria-hidden />
      <p>{v.narrowed ? t("Таких заказов нет", "Bunday buyurtma yo'q") : archive ? t("В этом месяце закрытых заказов нет", "Bu oyda yopilgan buyurtma yo'q") : t("Незакрытых заказов нет", "Ochiq buyurtma yo'q")}</p>
      {v.narrowed
        ? <button type="button" className="neo-btn" onClick={v.reset}>{t("Показать все", "Hammasini ko'rsatish")}</button>
        : <small>{archive ? t("Раньше — выберите период.", "Avvalgilari uchun davrni tanlang.") : t("Доставленные и отменённые лежат в «Архиве».", "Yetkazilgan va bekor qilinganlari «Arxiv»da.")}</small>}
    </div>
  );

  return (
    <>
      {/* Пока внизу висит панель пачки, под списком остаётся место: иначе она закрывала бы те самые строки, над которыми работает. */}
      <div className="page-stack" data-picked={pick.selected.size > 0 || undefined}>
        <OrdersToolbar
          v={v} out={out} cols={cols} viewMode={viewMode}
          total={data?.total} report={report} queue={queue} totalsFailed={reportFailed || queueFailed}
          phone={phone} tablet={tablet} stacked={stacked}
          isOperatorOrCeo={isOperatorOrCeo} agentRows={agentRows ?? []} couriers={couriers}
          onNew={() => setShowQuickOrder(true)} onLists={() => setShowLoadingLists(true)}
        />

        {viewMode === "agents" ? (
          <OrderAgentGroups v={v} rows={agentRows ?? []} waiting={!agentRows} failed={agentsFailed} onRetry={() => void refetchAgents()} pick={pick} onOpen={openOrder} />
        ) : isLoadingError ? (
          // Панель остаётся: отказал список, а не страница, — и отбор, из-за которого он отказал, можно снять.
          <QueryErrorFallback onRetry={() => void refetch()} />
        ) : board ? (
          isLoading ? <div className="rows-wait" aria-busy><i /><i /><i /><i /></div> : (
            <>
              <OrderKanbanBoard
                orders={rows}
                onOrderClick={openOrder}
                // Доску супервайзер смотрит, но карточки не двигает: смена статуса
                // — operatorQuery, и перетаскивание кончалось бы отказом.
                onStatusChange={isOperatorOrCeo ? (id, next) => void changeStatus(id, next) : undefined}
              />
              {data && data.total > rows.length && (
                <p className="board-rest">{t(`На доске первые ${rows.length} из ${data.total.toLocaleString("ru-RU")}. Остальные — в таблице или после отбора.`, `Doskada ${data.total.toLocaleString("ru-RU")} tadan birinchi ${rows.length} tasi. Qolganlari — jadvalda yoki saralashdan keyin.`)}</p>
              )}
            </>
          )
        ) : phone ? (
          <div ref={listRef}>
            {isLoading ? <div className="rows-wait" aria-busy><i /><i /><i /><i /><i /></div> : rows.length === 0 ? empty : (
              <div className="list-stack">
                {rows.map(o => (
                  <OrderPhoneCard
                    key={o.id}
                    order={o}
                    lang={lang}
                    total={fmt(o.total)}
                    selected={pick.selected.has(o.id)}
                    onToggle={isOperatorOrCeo ? () => pick.toggle(o.id) : undefined}
                    onOpen={() => openOrder(o.id)}
                    selectLabel={t(`Отметить заказ ${o.orderNumber}`, `${o.orderNumber} buyurtmasini belgilash`)}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div ref={listRef}>
            <OrdersTable
              rows={rows} waiting={isLoading} columns={cols.columns} stacked={stacked} tablet={tablet}
              isOperatorOrCeo={isOperatorOrCeo} pick={pick}
              sortBy={v.sortBy} sortDir={v.sortDir} onSort={v.sortByColumn}
              onOpen={openOrder} onStatus={(id, next) => void changeStatus(id, next)}
              empty={empty}
              renderActions={o => (
                <OrderRowActions
                  order={o} isOperatorOrCeo={isOperatorOrCeo} canDelete={canDeleteOrders} compact={tablet} busy={isBusy(o.id)}
                  onStart={() => updateStatus.mutate({ id: o.id, status: "processing" })}
                  onComplete={() => void changeStatus(o.id, "delivered")}
                  onDelete={() => void askDelete(o)}
                  onRestore={() => restoreOrder.mutate({ id: o.id })}
                />
              )}
            />
          </div>
        )}

        {/* Листается только список: в группах заказы свои у каждого агента, доска показывает всё разом. */}
        {viewMode === "table" && !isLoadingError && data && (
          <Pager page={v.page} pageSize={v.pageSize} total={data.total} onPage={v.setPage} sizes={{ options: ORDER_PAGE_SIZES, onPick: v.setPageSize }} testId="orders-pager" />
        )}
      </div>

      {/* Все действия пачки — operatorQuery: статус, агент, курьер, накладные, лист загрузки. */}
      {isOperatorOrCeo && <OrdersBulk pick={pick} out={out} acceptFirst={v.status === "money"} canAcceptMoney={canAcceptMoney} agents={agentsData?.data?.map(a => ({ id: a.id, name: a.name }))} couriers={couriers} />}
      <LoadingListsModal open={showLoadingLists} onOpenChange={setShowLoadingLists} />
      <QuickOrderModal open={showQuickOrder} onOpenChange={setQuickOrderOpen} onCreated={invalidateOrderCaches} />
      {completing && <OrderCompletion orderId={completing.id} status={completing.status} mode={completing.mode} onClose={() => setCompleting(null)} onDone={() => pick.drop(completing.id)} />}
      {dialog}
    </>
  );
}
