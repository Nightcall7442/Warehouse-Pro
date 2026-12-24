import { useState, useCallback, type CSSProperties } from "react";
import { Link, useParams, useNavigate } from "react-router";
import { CheckCircle2, FileDown, Pencil, Printer, ShieldAlert, ShieldCheck, StickyNote, Trash2, Truck } from "lucide-react";
import { FIELD_EDITABLE_ORDER_STATUSES } from "@contracts/constants";
import { ActionBar } from "@/components/ActionBar";
import { ActionMenu } from "@/components/ActionMenu";
import { useConfirm } from "@/components/ConfirmDialog";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { CompletionFlowModal } from "@/components/orders/CompletionFlowModal";
import type { CompletionData, CompletionMode } from "@/components/orders/CompletionFlowModal";
import { deleteOrderQuestion } from "@/lib/delete-order";
import { HoldReasonBanner } from "@/components/orders/HoldReasonBanner";
import { OneCExport } from "@/components/orders/OneCExport";
import { OrderAdjustments } from "@/components/orders/OrderAdjustments";
import { OrderComments } from "@/components/orders/OrderComments";
import { OrderEditForm } from "@/components/orders/OrderEditForm";
import { OrderItemsCard } from "@/components/orders/OrderItemsCard";
import { OrderItemsEditor } from "@/components/orders/OrderItemsEditor";
import { MoneyBlock } from "@/components/orders/OrderMoney";
import { OrderStatusPick } from "@/components/orders/OrderStatusPick";
import { PromisedDelivery } from "@/components/orders/PromisedDelivery";
import { RepeatOrderButton } from "@/components/orders/RepeatOrderButtons";
import { PAYMENT } from "@/components/orders/theme-tokens";
import { OrderPipeline } from "@/components/phone/OrderPipeline";
import { OrderReturnButton, OrderReturnMarks } from "@/components/returns/WebReturn";
import { ShopAvatar } from "@/components/shops/ShopAvatar";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import { useBackToOrders } from "@/hooks/useBackToOrders";
import { useCan } from "@/hooks/useCan";
import { useCompletionFlow } from "@/hooks/useCompletionFlow";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { useLang } from "@/i18n";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { printUzWaybill, printTorg12, printInvoice } from "@/lib/documents";
import type { OrderDocData } from "@/lib/documents";
import { labelled, DELIVERY_STATUS_LABEL, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { errorText } from "@/lib/error-text";
import { cleanNum } from "@/lib/invoice-templates";
import { discountMoneyToPct } from "@/lib/order-discount";
import { exportOrder, orderDocData } from "@/lib/order-doc";
import { usePageTitle } from "@/lib/page-title";
import { printReceiptHtml } from "@/lib/print";
import { usesQuickOrder } from "@/lib/quick-order";
import { notify } from "@/lib/toast";
import { trpc } from "@/providers/trpc";

/** Statuses where the goods have not been handed over yet — these can still be completed. */
const OPEN_STATUSES = ["new", "processing", "shipped", "pending"];

/* Слово и цвет — те же, что на списке заказов и в боковой панели. */
const PAYMENT_METHODS = PAYMENT;

type PaymentMethod = "cash" | "card" | "transfer" | "debt";

export default function OrderDetail() {
  const { id }      = useParams<{ id: string }>();
  const navigate    = useNavigate();
  // К тому же списку, с теми же фильтрами и страницей — см. hooks/useBackToOrders.
  const backToOrders = useBackToOrders();
  const { currency, symbol } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();
  const { user }    = useAuth();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const [editing, setEditing] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [editDiscount, setEditDiscount] = useState("0");
  // Тип — тот же набор, что принимает сервер, а не просто string. Пока здесь
  // стоял string, поле можно было не отправлять и компилятор молчал.
  const [editPaymentMethod, setEditPaymentMethod] = useState<PaymentMethod>("cash");

  // ── Completion flow state ───────────────────────────────────────────────
  const [showCompletion, setShowCompletion] = useState(false);
  const [completionMode, setCompletionMode] = useState<CompletionMode>("partial_return");
  const [pendingStatus, setPendingStatus] = useState<string | null>(null);

  const isOperatorOrCeo = user?.role === "ceo" || user?.role === "operator";

  // Удаление заказа арендатор может закрыть оператору — см. Права оператора.
  const can = useCan();
  const { confirm, dialog } = useConfirm();

  const { data: order, isLoading, isLoadingError, refetch } = trpc.order.getById.useQuery(
    { id: Number(id) }, { enabled: !!id }
  );
  // На телефоне номер заказа — в шапке приложения, над «Заказы».
  usePageTitle(order?.orderNumber);
  // Чек — по нажатию, не при открытии: HTML с QR нужен только для печати.
  const receipt = trpc.order.receipt.useQuery({ id: Number(id) }, { enabled: false });

  const { company: seller, footerNote, invoice, whyNot, retry } = useSellerCompany();

  /*
    Курьера назначают, пока заказ открыт, — как в панели списка и на сервере.

    Здесь стояло «новый или в обработке», и после сборки в погрузочный лист
    (статус «отгружен») блок пропадал из карточки — ровно тогда, когда заказ
    и отдают курьеру. Из панели списка тот же заказ назначался.
  */
  const { data: couriers } = trpc.user.list.useQuery(
    { role: "courier" },
    { enabled: isOperatorOrCeo && !!order && OPEN_STATUSES.includes(order.status) }
  );

  /*
    Кто и когда правит СОСТАВ заказа.

    Просьба владельца: состав своего заказа должен править и агент — он его и
    оформляет, и «добавьте ещё две коробки, а это уберите» слышит он же, стоя в
    магазине. Раньше выходом был только звонок в офис: правка состава жила
    исключительно в операторской панели заказа.

    Границы те же, что на сервере (assertOrderVisible + assertItemsEditableBy),
    и повторены здесь ровно затем, чтобы не показывать кнопку там, где ответом
    будет отказ:

      • офису — всегда: поправить чужую ошибку идут именно к нему;
      • автору заказа — пока заказ не уехал. «Отгружен» значит, что курьер везёт
        конкретный набор коробок, а по «доставлен» уже посчитан долг магазина.

    Решает всё равно сервер: экран лишь не обещает того, чего не будет.
  */
  const isAuthor = !!order && order.agentId === user?.id;
  const canEditItems = !order?.deletedAt && (
    isOperatorOrCeo || (isAuthor && (FIELD_EDITABLE_ORDER_STATUSES as readonly string[]).includes(order?.status ?? ""))
  );

  /*
    Срок переносит тот, кто его обещал.

    Условие шире, чем у состава: там «отгружен» уже поздно — курьер везёт
    собранные коробки. А вот перенести срок по отгруженному заказу как раз
    нужно: именно в дороге и выясняется, что сегодня не успевают. Ограничение
    одно — заказ не закрыт, и его проверяет сам блок.
  */
  const canSetPromise = !order?.deletedAt && (isOperatorOrCeo || isAuthor);

  const updateStatus = trpc.order.updateStatus.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      notify.success(lang === "uz" ? "Holat yangilandi" : "Статус обновлён");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const updateOrder = trpc.order.update.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      setEditing(false);
      notify.success(lang === "uz" ? "Buyurtma yangilandi" : "Заказ обновлён");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const assignCourier = trpc.courier.assignCourier.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      notify.success(lang === "uz" ? "Kuryer tayinlandi" : "Курьер назначен");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const deleteOrder = trpc.order.delete.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      notify.success(lang === "uz" ? "Buyurtma o'chirildi" : "Заказ удалён");
      navigate("/orders");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  // ── Completion flow (shared hook) ───────────────────────────────────────
  const { saving: completionSaving, handleCompletionSave: baseHandleCompletionSave, getCompletionMode } = useCompletionFlow({
    orderId: Number(id),
    // useCompletionFlow refreshes the caches itself; nothing extra to do here.
  });

  async function handleCompletionSave(data: CompletionData) {
    const ok = await baseHandleCompletionSave(data, pendingStatus);
    if (ok) {
      setShowCompletion(false);
      setPendingStatus(null);
    }
  }

  /**
   * Скидка: в базе она в деньгах, а ручка обновления принимает проценты.
   *
   * В поле «Скидка (%)» подставлялось `order.discount` как есть — то есть
   * сумма в сумах. Дальше одно из двух, и оба плохи:
   *
   *   • скидка 5000 сум → в поле «5000» → проверка «от 0 до 100» не пускает,
   *     и заказ становится нередактируемым ЦЕЛИКОМ: ни примечание, ни способ
   *     оплаты поменять нельзя, каждое нажатие «Сохранить» даёт красное
   *     сообщение про скидку, которую никто не трогал;
   *   • скидка 50 сум → в поле «50» → сохраняется как 50 ПРОЦЕНТОВ, и сервер
   *     режет заказ вдвое. Молча, с зелёным «Заказ обновлён».
   *
   * Второе хуже: это порча денег без единого признака на экране.
   *
   * Договор ручки описан в services/order.ts.
   */
  // Скидка на момент открытия формы: отправляем поле, только если его
  // изменили. Иначе каждое сохранение гоняло бы сумму через проценты и
  // обратно, и заказ терял бы копейки на округлении при правке примечания.
  const [initialDiscountPct, setInitialDiscountPct] = useState(0);

  const startEditing = useCallback(() => {
    if (!order) return;
    setEditNotes(order.notes ?? "");
    const pct = discountMoneyToPct(order);
    setEditDiscount(String(pct));
    setInitialDiscountPct(pct);
    setEditPaymentMethod(order.paymentMethod ?? "cash");
    setEditing(true);
  }, [order]);

  const saveEditing = useCallback(() => {
    if (!order) return;
    const newDiscount = Number(editDiscount);
    if (!Number.isFinite(newDiscount) || newDiscount < 0 || newDiscount > 100) {
      notify.error(lang === "uz" ? "Chegirma 0-100 oralig'ida bo'lishi kerak" : "Скидка должна быть от 0 до 100");
      return;
    }
    updateOrder.mutate({
      id: order.id,
      notes: editNotes || undefined,
      // Отправляем, только если правда изменили — см. про округление выше.
      // И отправляем ДАЖЕ НОЛЬ: раньше стояло `!== "0" ? … : undefined`, а
      // сервер пропускает неопределённое поле мимо. То есть скидку нельзя
      // было снять: ставишь 0, жмёшь «Сохранить», скидка остаётся прежней.
      ...(newDiscount !== initialDiscountPct ? { discount: editDiscount } : {}),
      // Способ оплаты выбирался, но никуда не уходил: в mutate его просто не
      // клали. Человек менял «Наличные» на «Долг», получал зелёное «Заказ
      // обновлён» — и оплата оставалась прежней.
      paymentMethod: editPaymentMethod,
    });
  }, [order, editNotes, editDiscount, editPaymentMethod, initialDiscountPct, updateOrder, lang]);

  const buildDocData = (): OrderDocData | null => {
    if (!order) return null;
    // Реквизитов нет — печатать нечего; сказать почему и спросить их ещё раз.
    if (whyNot) {
      notify.error(lang === "uz" ? whyNot.uz : whyNot.ru);
      retry();
      return null;
    }
    return orderDocData(order, { seller, footerNote, currency, lang });
  };

  const handleStatusChange = async (newStatus: string) => {
    if (!order) return;
    const mode = getCompletionMode(newStatus);
    if (mode) {
      setCompletionMode(mode);
      setPendingStatus(newStatus);
      setShowCompletion(true);
      return;
    }
    const label = labelled(ORDER_STATUS_LABEL, newStatus, lang);
    const ok = await confirm({
      title: lang === "uz" ? "Holatni o'zgartirish?" : "Изменить статус?",
      message: `${labelled(ORDER_STATUS_LABEL, order.status, lang)} → ${label}`,
      confirmText: lang === "uz" ? "O'zgartirish" : "Изменить",
    });
    if (ok) updateStatus.mutate({ id: order.id, status: newStatus as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned" });
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading) return (
    <div className="space-y-4">
      <div className="h-8 w-48 bg-surface-light animate-pulse rounded" />
      <div className="h-40 bg-surface-light animate-pulse rounded-xl" />
      <div className="h-64 bg-surface-light animate-pulse rounded-xl" />
    </div>
  );

  if (!order) return <div className="text-center py-20 text-secondary">{t("Заказ не найден", "Buyurtma topilmadi")}</div>;

  const shopDebt = Number(order.shop?.debt ?? 0);
  const pm = PAYMENT_METHODS[order.paymentMethod ?? "cash"];
  const office = isOperatorOrCeo && !order.deletedAt;
  const open = OPEN_STATUSES.includes(order.status);
  const day = (at: string | Date, f = "d MMMM yyyy, HH:mm") => format(new Date(at), f, { locale: dateLocale(lang) });

  const documents = [
    { label: t("Расходная накладная (УЗ)", "Chiqim nakladnaya (O'Z)"), onClick: () => { const d = buildDocData(); if (d) printUzWaybill(d, invoice.template ?? "classic", invoice.options); } },
    { label: t("Счёт на оплату", "Hisob-faktura"), onClick: () => { const d = buildDocData(); if (d) printInvoice(d); } },
    { label: t("ТОРГ-12 (РФ)", "TORg-12 (RF)"), onClick: () => { const d = buildDocData(); if (d) printTorg12(d); } },
    // Чек с QR — у доставленного заказа: по QR открывается та же продажа из учёта.
    ...(order?.status === "delivered" ? [{ label: t("Чек 58 мм (QR)", "Chek 58 mm (QR)"), onClick: () => { receipt.refetch().then(r => { if (r.data) printReceiptHtml(r.data.html); }); } }] : []),
  ];

  const status = <OrderStatusPick status={order.status} canChange={office} onChange={handleStatusChange} tall={phone} />;
  const deleted = order.deletedAt && <span className="state-pill" data-tone="danger">{t("Удалён", "O'chirilgan")}</span>;
  const payment = pm && <b style={{ fontWeight: 600, color: pm.color }}>{lang === "uz" ? pm.uz : pm.ru}</b>;
  const placed = (
    <>
      {order.createdAt && day(order.createdAt)}
      {/*
        Заказ возвращали из архива в работу: дата выше — дата текущего
        круга, её двигает order-reopen, чтобы выручка второго круга не
        падала в месяц первого. Без этой строки карточка выглядела бы
        так, будто январский заказ оформили сегодня.
      */}
      {order.firstOrderedAt && <> · {t("первое оформление", "birinchi rasmiylashtirish")} {day(order.firstOrderedAt, "d MMMM yyyy")}</>}
    </>
  );

  const askDelete = async () => {
    const ok = await confirm(deleteOrderQuestion(t, order.orderNumber));
    if (ok) deleteOrder.mutate({ id: order.id });
  };

  /*
    Рабочее место, а не лист: слева — что заказано и кому, справа — деньги.
    Панель справа в списке заказов резала ту же карточку в узкую колонку и
    дублировала экран; теперь карточка одна, и деньги в ней — первый взгляд
    оператора вечером: курьер вернулся, сдал, заказ закрыт.
  */
  return (
    <div className="page-stack">
      {dialog}

      <PageHead quiet title={`${t("Заказ", "Buyurtma")} ${order.orderNumber}`} back={{ label: t("Заказы", "Buyurtmalar"), onClick: backToOrders, testId: "order-back" }}
        badge={!phone && <>{status}{deleted}</>} subtitle={<>{placed}{payment && <> · {payment}</>}</>}
        actions={
          <ActionBar actions={[
            !phone && { icon: FileDown, label: "Excel", onClick: () => exportOrder(order, lang) },
            // Скидка, способ оплаты и примечание — одно действие; товары и
            // количества — другое (блок состава), и склад двигает только второе.
            office && { icon: Pencil, label: t("Изменить", "Tahrirlash"), onClick: () => (editing ? setEditing(false) : startEditing()), pressed: editing },
            // Единственная заливка на открытом заказе: товар отдан — заказ завершён.
            // У доставленного её место занимает «Закрыть расчёт» в блоке денег.
            office && open && { icon: CheckCircle2, label: t("Завершить заказ", "Buyurtmani yakunlash"), short: t("Завершить", "Yakunlash"), onClick: () => handleStatusChange("delivered"), primary: !editing, testId: "order-finish" },
          ]}>
            {/*
              Выгрузка в 1С. Заказы туда не уезжают сами; блок сам решает,
              показываться ли: обмен не настроен — кнопки нет. Удалённый заказ
              не выгружаем: в 1С он создал бы проведённый документ.
            */}
            {!order.deletedAt && <OneCExport orderId={order.id} orderNumber={order.orderNumber} />}
            {/* Повтор — офису, в быстрый заказ: по телефону заказывают «как в прошлый раз». */}
            {usesQuickOrder(user?.role) && !order.deletedAt && <RepeatOrderButton orderId={order.id} />}
            {/* Возврат после доставки — документ в очередь «Возвраты»; кнопка сама решает, показываться ли. */}
            <OrderReturnButton orderId={order.id} status={order.status} deleted={!!order.deletedAt} />
            <ActionMenu icon={Printer} label={t("Печать", "Chop etish")} title={t("Документы", "Hujjatlar")} items={documents} testId="order-print" />
          </ActionBar>
        } />

      {/* Путь заказа — как в мобилке v8; на большом экране его роль играет список состояний в шапке. */}
      {phone && <OrderPipeline status={order.status} control={office && status} note={placed} side={deleted || (pm && <span className="state-pill" data-plain="" style={{ "--pill": pm.color } as CSSProperties}>{lang === "uz" ? pm.uz : pm.ru}</span>)} />}

      {/* Заказ ждёт офиса: причина — на виду, чтобы директор подтверждал не вслепую. */}
      <HoldReasonBanner status={order.status} holdReason={order.holdReason} lang={lang} canConfirm={isOperatorOrCeo} />

      {/* Возвраты по заказу: «Возврат №… — ждёт проведения». Нет возвратов — нет и строки. */}
      <OrderReturnMarks orderId={order.id} />

      {office && editing && (
        <OrderEditForm discount={editDiscount} onDiscount={setEditDiscount} method={editPaymentMethod} onMethod={v => setEditPaymentMethod(v as PaymentMethod)}
          notes={editNotes} onNotes={setEditNotes} saving={updateOrder.isPending} onSave={saveEditing} onCancel={() => setEditing(false)} />
      )}

      <div className="order-columns lg:grid-cols-[minmax(0,1fr)_380px]" data-testid="order-workplace">
        {/* ── Слева: кому, что, сколько ── */}
        <div>
          <section className="section-card">
            <div className="order-buyer">
              <i><ShopAvatar id={order.shopId} name={order.shop?.name ?? "—"} size={56} /></i>
              <div className="order-buyer-name">
                {isOperatorOrCeo ? <Link to={`/shops/${order.shopId}`}>{order.shop?.name ?? "—"}</Link> : <b>{order.shop?.name ?? "—"}</b>}
                {order.shop?.phone && <a href={`tel:${order.shop.phone}`}>{order.shop.phone}</a>}
              </div>
              {shopDebt > 0 && <p data-testid="order-shop-debt"><span>{t("Долг магазина", "Do'kon qarzi")}</span><b>{cleanNum(shopDebt)} {symbol}</b></p>}
            </div>
            <div className="wells" data-text="">
              <div><span>{t("Агент", "Agent")}</span><b>{order.agent?.name ?? "—"}</b></div>
              <div><span>{t("Курьер", "Kuryer")}</span><b>{order.courier?.name ?? "—"}</b></div>
              <div><span>{t("Прайс-лист", "Narxlar ro'yxati")}</span><b>{order.priceListName ?? t("По карточке", "Tovar kartasi")}</b></div>
              <div><span>{t("Доставка", "Yetkazib berish")}</span><b>{labelled(DELIVERY_STATUS_LABEL, order.deliveryStatus ?? "not_assigned", lang)}</b>{order.deliveredAt && <small>{day(order.deliveredAt, "dd.MM HH:mm")}</small>}</div>
            </div>

            {/* Обещанный срок — сразу за фактами: агент, открывший заказ по звонку «где мой товар», ищет здесь именно его. */}
            <PromisedDelivery
              orderId={order.id}
              promisedDeliveryAt={order.promisedDeliveryAt}
              status={order.status}
              deliveredAt={order.deliveredAt}
              canEdit={canSetPromise}
            />
            {order.notes && <div className="line-row"><StickyNote size={18} /><span><small>{t("Примечание", "Izoh")}</small><b className="line-note">{order.notes}</b></span></div>}
            {/* Слово магазина (контроль): по QR из чека магазин подтвердил или оспорил. */}
            {(order.shopDisputedAt || order.shopConfirmedAt) && (
              <div className="line-row" data-tone={order.shopDisputedAt ? "danger" : "success"} data-testid="shop-word">
                {order.shopDisputedAt ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
                <span>
                  <b>{order.shopDisputedAt ? t("Магазин оспорил доставку", "Do'kon yetkazishni rad etdi") : t("Магазин подтвердил получение", "Do'kon qabul qilganini tasdiqladi")}</b>
                  <small>{day(order.shopDisputedAt ?? order.shopConfirmedAt!, "dd.MM.yyyy HH:mm")}{order.shopDisputedAt && order.shopDisputeNote && ` · «${order.shopDisputeNote}»`}</small>
                </span>
              </div>
            )}
          </section>

          <OrderItemsCard items={order.items ?? []} subtotal={Number(order.subtotal ?? 0)} discount={Number(order.discount ?? 0)} total={Number(order.total ?? 0)}>
            {/* Правка состава — у самих товаров: это действие двигает склад, в отличие от «Изменить» в шапке. */}
            {canEditItems && (
              <OrderItemsEditor
                orderId={order.id}
                shopId={order.shopId}
                priceListId={order.priceListId ?? null}
                items={(order.items ?? []).map(i => ({ id: i.id, productId: i.productId, productName: i.productName, quantity: i.quantity, unitPrice: i.unitPrice, unit: i.unit }))}
                onSaved={() => refetch()}
              />
            )}
          </OrderItemsCard>
        </div>

        {/* ── Справа: деньги и курьер; на телефоне — сразу за товарами, а не под перепиской ── */}
        <div className="order-side lg:sticky lg:top-4">
          <MoneyBlock orderId={order.id} status={order.status} courierName={order.courier?.name} />

          {/* Курьера назначают, пока заказ открыт, — как на сервере: после сборки в лист (статус «отгружен») заказ как раз и отдают курьеру. */}
          {isOperatorOrCeo && OPEN_STATUSES.includes(order.status) && (
            <section className="section-card" data-testid="order-courier">
              <div className="section-card-head"><div className="card-title"><KpiIcon icon={Truck} color="indigo" size={38} /><h2>{t("Курьер", "Kuryer")}</h2></div></div>
              <div className="section-card-body">
                <PremiumSelect
                  value={order.courierId ? String(order.courierId) : ""}
                  options={[
                    { value: "", label: t("Выберите курьера", "Kuryer tanlang") },
                    ...(couriers?.data?.map((c) => ({ value: String(c.id), label: c.name })) ?? []),
                  ]}
                  onChange={(val) => { const courierId = Number(val); if (courierId) assignCourier.mutate({ orderId: order.id, courierId }); }}
                  width="100%"
                  aria-label={t("Курьер", "Kuryer")}
                />
              </div>
            </section>
          )}
        </div>

        <div>
          {/* Переписка по заказу: обе ручки открыты и агенту; чужой заказ не даёт сервер. */}
          {!order.deletedAt && <OrderComments orderId={order.id} />}
          <OrderAdjustments orderId={order.id} />
          {isOperatorOrCeo && can("orders.delete") && ["new", "processing", "cancelled"].includes(order.status) && (
            <button type="button" className="neo-btn order-delete" onClick={askDelete}><Trash2 size={15} />{t("Удалить заказ", "Buyurtmani o'chirish")}</button>
          )}
        </div>
      </div>

      <CompletionFlowModal
        open={showCompletion}
        onClose={() => { setShowCompletion(false); setPendingStatus(null); }}
        mode={completionMode}
        canPay={can("payments.accept")}
        orderNumber={order.orderNumber}
        orderTotal={order.total}
        alreadyPaid={Number(order.paidTotal ?? 0)}
        items={(order.items ?? []).map(i => ({
          id: i.id, productName: i.productName ?? "", productCode: i.productCode ?? undefined, quantity: Number(i.quantity),
          unitPrice: i.unitPrice, unit: i.unit ?? undefined, subtotal: i.subtotal,
          deliveredQuantity: i.deliveredQuantity != null ? Number(i.deliveredQuantity) : null, returnReason: i.returnReason,
        }))}
        currency={symbol}
        saving={completionSaving}
        onSave={handleCompletionSave}
      />
    </div>
  );
}
