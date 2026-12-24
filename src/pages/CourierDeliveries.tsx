import { useState } from "react";
import { ArrowRight, CheckCircle2, ChevronRight, Package, Truck } from "lucide-react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useLang, useTranslate } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { notify } from "@/lib/toast";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { StatTile } from "@/components/StatTile";
import { DeliveryCard } from "@/components/deliveries/DeliveryCard";
import { DeliveryMap } from "@/components/deliveries/DeliveryMap";
import { CARD } from "@/components/phone/tones";
import { pct } from "@/components/kpi/kpi-types";
import { errorText } from "@/lib/error-text";

/*
  Итоги месяца — ПОД маршрутом, как в мобилке (MonthTotals, app/(tabs)/
  deliveries.tsx): строка сверху отвечает «что осталось сегодня», а сколько
  довёз за месяц — отдельный вопрос. Отказ гасится: блока просто не будет.
*/
function MonthTotals() {
  const t = useTranslate();
  const navigate = useNavigate();
  const { data } = trpc.kpi.courierKpi.useQuery({ period: "month" }, { retry: false });
  if (!data) return null;
  const cells = [
    { label: t("Довезено", "Yetkazildi"), value: String(data.delivered) },
    { label: t("Сорвано", "Bajarilmadi"), value: String(data.failed) },
    // Ноль назначенных — не «ноль процентов успеха», а «мерить нечего».
    { label: t("Успешных", "Muvaffaqiyatli"), value: data.delivered + data.failed > 0 ? pct(data.successRate) : "—" },
    { label: t("Рабочих дней", "Ish kunlari"), value: String(data.workDays) },
  ];
  return (
    <button type="button" onClick={() => navigate("/agent/kpi")} className="w-full text-left" data-testid="courier-month-totals"
      style={{ ...CARD, borderRadius: 24, padding: 20 }}>
      <span className="flex items-center justify-between mb-3">
        <span style={{ fontSize: 15, fontWeight: 700, color: "var(--color-text-primary)" }}>{t("Итоги месяца", "Oy yakuni")}</span>
        <ChevronRight size={18} color="var(--color-text-tertiary)" />
      </span>
      <span className="grid grid-cols-2 md:grid-cols-4 gap-y-3 gap-x-4">
        {cells.map(c => (
          <span key={c.label}>
            <span className="block font-data" style={{ fontSize: 19, fontWeight: 800, color: "var(--color-text-primary)" }}>{c.value}</span>
            <span className="block" style={{ fontSize: 13, color: "var(--color-text-secondary)", marginTop: 2 }}>{c.label}</span>
          </span>
        ))}
      </span>
    </button>
  );
}

export default function CourierDeliveries() {
  const { user } = useAuth();
  // This page is written with inline ru/uz pairs; `tKey` is for the shared dictionary.
  const t = useTranslate();
  const { t: tKey } = useLang();
  const phone = useIsMobile();
  const [cashInput, setCashInput] = useState<Record<number, string>>({});
  const invalidateOrderCaches = useInvalidateOrderCaches();

  const { data: deliveries, isLoading, isLoadingError, refetch } = trpc.courier.listMyDeliveries.useQuery(undefined);

  const markOutForDelivery = trpc.courier.markOutForDelivery.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      notify.success(tKey("common.success"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const markDelivered = trpc.courier.markDelivered.useMutation({
    onSuccess: (_done, { orderId }) => {
      invalidateOrderCaches();
      notify.success(tKey("common.success"));
      setCashInput(prev => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const markFailed = trpc.courier.markFailed.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      notify.success(t("Доставка отменена", "Yetkazish bekor qilindi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading) {
    return (
      <div className="place-grid">
        {[0, 1, 2].map(i => <div key={i} className="h-44 rounded-3xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />)}
      </div>
    );
  }

  /*
    Страницу открывают и директор с оператором — им сервер отдаёт все доставки.
    Итоги месяца без courierId считаются по самому смотрящему (у директора
    нули), а «Выехал по всем» сервер пускает только назначенному курьеру.
  */
  const isCourier = user?.role === "courier";
  const assigned = (deliveries ?? []).filter((d) => d.deliveryStatus === "assigned");
  const inTransit = (deliveries ?? []).filter((d) => d.deliveryStatus === "out_for_delivery");

  // Одно залитое золотом действие: точек несколько — «Выехал по всем», одна — «Взять в доставку».
  const takeAll = isCourier && assigned.length > 1;

  return (
    <div className="page-stack">
      <PageHead quiet
        title={isCourier ? t("Мои доставки", "Mening yetkazishlarim") : t("Доставки", "Yetkazishlar")}
        subtitle={isCourier ? user?.name : t("Все назначенные доставки", "Barcha tayinlangan yetkazishlar")} />

      {/* На телефоне — как в мобилке: одна строка «ожидают · в пути» вместо
          двух плиток (они занимали треть экрана и уталкивали первую точку
          маршрута за край); заголовок уже пишет шапка приложения. */}
      <p className="md:hidden" style={{ fontSize: 14, fontWeight: 600, color: "var(--color-text-secondary)", margin: 0 }}>
        {t(`Ожидают ${assigned.length} · В пути ${inTransit.length}`, `Kutmoqda ${assigned.length} · Yo'lda ${inTransit.length}`)}
      </p>
      <div className="hidden md:grid kpi-strip">
        <StatTile icon={Package} color="blue" label={t("Ожидают", "Kutilmoqda")} value={assigned.length} />
        <StatTile icon={Truck} color="amber" label={t("В пути", "Yo'lda")} value={inTransit.length} />
      </div>

      {!phone && <DeliveryMap deliveries={deliveries} />}

      {inTransit.length > 0 && (
        <section className="list-stack">
          <h2 className="place-group"><Truck size={18} color="var(--color-warning-text)" />{t("В пути", "Yo'lda")} <span>{inTransit.length}</span></h2>
          <div className="place-grid">
            {inTransit.map(order => (
              <DeliveryCard key={order.id} order={order} withCourier={!isCourier}>
                {/* Отметить доставку может только сам курьер: сервер ищет заказ с
                    courier_id = тот, кто жмёт. Директору и оператору эти кнопки
                    отвечали «Заказ не найден или не назначен на вас». */}
                {isCourier && (
                  <div className="place-form">
                    <label className="field">
                      <span>{t("Сумма наличных (необязательно)", "Naqd pul miqdori (ixtiyoriy)")}</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={cashInput[order.id] ?? ""}
                        onChange={e => setCashInput(prev => ({ ...prev, [order.id]: e.target.value }))}
                        placeholder="0"
                        className="neo-input"
                      />
                    </label>
                    <button type="button" className="done-btn" disabled={markDelivered.isPending}
                      onClick={() => markDelivered.mutate({ orderId: order.id, cashAmount: cashInput[order.id] || undefined })}>
                      <CheckCircle2 size={18} />
                      {markDelivered.isPending && markDelivered.variables?.orderId === order.id ? t("Отправка...", "Yuborilmoqda...") : t("Доставлено", "Yetkazildi")}
                    </button>
                    <button type="button" className="row-btn fail-btn" disabled={markFailed.isPending} onClick={() => markFailed.mutate({ orderId: order.id })}>
                      {t("Не доставлено", "Yetkazilmadi")}
                    </button>
                  </div>
                )}
              </DeliveryCard>
            ))}
          </div>
        </section>
      )}

      {assigned.length > 0 && (
        <section className="list-stack">
          <h2 className="place-group"><Package size={18} color="var(--color-info-text)" />{t("Ожидают доставки", "Yetkazishni kutmoqda")} <span>{assigned.length}</span></h2>
          {takeAll && (
            <button
              type="button"
              onClick={() => assigned.forEach(o => markOutForDelivery.mutate({ orderId: o.id }))}
              disabled={markOutForDelivery.isPending}
              className="neo-btn-primary flex items-center justify-center gap-2"
              style={{ minHeight: 48 }}
              data-testid="courier-take-all"
            >
              <Truck size={18} />
              {t(`Выехал по всем (${assigned.length})`, `Hammasiga yo'lga chiqdim (${assigned.length})`)}
            </button>
          )}
          <div className="place-grid">
            {assigned.map(order => (
              <DeliveryCard key={order.id} order={order} withCourier={!isCourier} action={
                // «Взять в доставку» — только курьеру, по той же причине, что и «Выехал по всем».
                isCourier && (
                  <button type="button" onClick={() => markOutForDelivery.mutate({ orderId: order.id })} disabled={markOutForDelivery.isPending}
                    className={takeAll ? "row-btn row-btn-main row-btn-tall" : "neo-btn-primary flex-1 flex items-center justify-center gap-2"} style={takeAll ? undefined : { minHeight: 46 }}>
                    <ArrowRight size={16} />{t("Взять в доставку", "Yetkazishga olish")}
                  </button>
                )
              } />
            ))}
          </div>
        </section>
      )}

      {!deliveries?.length && (
        <div className="empty-card">
          <Truck size={38} />
          <p>{t("Нет заказов на доставку", "Yetkazish uchun buyurtmalar yo'q")}</p>
          <small>{t("Назначенные заказы появятся здесь", "Tayinlangan buyurtmalar shu yerda chiqadi")}</small>
        </div>
      )}

      {isCourier && <MonthTotals />}
    </div>
  );
}
