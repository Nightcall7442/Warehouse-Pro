import { useState } from "react";
import { useNavigate } from "react-router";
import { ChevronRight, ClipboardList, Plus, RefreshCw, WifiOff } from "lucide-react";
import { ActionBar } from "@/components/ActionBar";
import { PageHead } from "@/components/PageHead";
import { SectionNotice } from "@/components/SectionNotice";
import { ShowMore } from "@/components/ShowMore";
import { STATUS } from "@/components/orders/theme-tokens";
import { orderStatusWord } from "@/components/phone/tones";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/hooks/useAuth";
import { useChosenInView } from "@/hooks/useChosenInView";
import { useCurrency } from "@/hooks/useCurrency";
import { usePendingOrderCount } from "@/hooks/usePendingOrderCount";
import { urlEnum, useUrlState } from "@/hooks/useUrlState";
import { useLang, useTranslate } from "@/i18n";
import { bizNow, format, isBizToday, isBizYesterday } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { FILTER_STATUSES, ORDER_FILTERS, ordersByDay, type OrderFilter } from "@/lib/order-days";
import { plural } from "@/lib/plural";
import { trpc } from "@/providers/trpc";

/**
 * «Мои заказы» агента: отбор по состоянию, лента по дням, сверху — то, что ещё
 * не ушло. Экран «Заказы» приложения (Warehouse-Pro-Mobile, app/(tabs)/orders.tsx).
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Верх экрана занимали три кольца («Всего» — всегда полное) и полоса без
 * подписи; кнопок «новый заказ» было две, и круглая закрывала сумму. Числа
 * считались по загруженным двумстам строкам: у агента с тысячей заказов стояло
 * «200 заказов», а старше двухсотого он не видел ничего.
 *
 * ── Что теперь ──────────────────────────────────────────────────────────────
 *
 * Числа в отборе считает сервер по всем заказам агента, он же и отбирает.
 * Список дочитывается страницами: не загрузилась следующая — загруженное
 * остаётся на экране.
 */
const PAGE = 100;
const SHOW = urlEnum<OrderFilter>(ORDER_FILTERS, "all");

/** «Сегодня», «Вчера», «22 декабря, вт»; прошлый год — с годом. */
function dayTitle(at: string | Date | null, lang: "ru" | "uz"): string {
  if (!at) return lang === "uz" ? "Sanasiz" : "Без даты";
  if (isBizToday(at)) return lang === "uz" ? "Bugun" : "Сегодня";
  if (isBizYesterday(at)) return lang === "uz" ? "Kecha" : "Вчера";
  const thisYear = format(at, "yyyy") === format(bizNow(), "yyyy");
  return format(at, thisYear ? "d MMMM, EEEEEE" : "d MMMM yyyy", { locale: dateLocale(lang) });
}

export default function AgentOrders() {
  const navigate = useNavigate();
  const { lang } = useLang();
  const t = useTranslate();
  const { user } = useAuth();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const pending = usePendingOrderCount();
  // Мерчандайзер не продаёт — как на «Моём дне» и в приложении.
  const sells = user?.role !== "merchandiser";

  // Отбор — в адресе: «назад» из карточки заказа возвращает в тот же список.
  const [show, setShow] = useUrlState<OrderFilter>("show", "all", SHOW);
  const [pages, setPages] = useState({ show, count: 1 });
  const count = pages.show === show ? pages.count : 1;

  // Чужих заказов здесь нет: сервер сам сужает и список, и числа до своих (services/order-shared.ts, viewerScope).
  const stats = trpc.order.stats.useQuery(undefined, { staleTime: 30_000 });
  const asked = trpc.useQueries(q => Array.from({ length: count }, (_, i) => q.order.list(
    { page: i + 1, pageSize: PAGE, statuses: show === "all" ? undefined : FILTER_STATUSES[show] },
    { staleTime: 30_000 },
  )));
  const first = asked[0], last = asked[asked.length - 1];
  const busy = asked.some(p => p.isFetching);
  const refresh = () => { for (const p of asked) void p.refetch(); void stats.refetch(); };

  // Между страницами мог появиться новый заказ — последний с прошлой страницы придёт второй раз.
  const orders = [...new Map(asked.flatMap(p => p.data?.data ?? []).map(o => [o.id, o])).values()];
  const left = Math.max(0, (first.data?.total ?? 0) - count * PAGE);
  const days = ordersByDay(orders);

  const s = stats.data;
  const chips: Array<{ key: OrderFilter; label: string; dot?: string; n?: number }> = [
    { key: "all", label: t("Все", "Barchasi"), n: s?.total },
    { key: "new", label: t("Новые", "Yangi"), dot: STATUS.new.dot, n: s?.newCount },
    { key: "hold", label: t("Ждут офиса", "Ofisni kutmoqda"), dot: STATUS.pending.dot, n: s?.pendingCount },
    { key: "work", label: t("В работе", "Jarayonda"), dot: STATUS.processing.dot, n: s && s.processingCount + s.shippedCount },
    { key: "done", label: t("Доставлены", "Yetkazilgan"), dot: STATUS.delivered.dot, n: s?.deliveredCount },
    { key: "off", label: t("Отменены", "Bekor qilingan"), dot: STATUS.cancelled.dot, n: s && s.cancelledCount + s.returnedCount },
  ];
  // Пустые состояния не предлагаем. Чисел нет (сбой) — предлагаем все: отбор работает и без них.
  const offered = chips.filter(c => c.key === "all" || c.key === show || (s ? (c.n ?? 0) > 0 : stats.isError));

  // Вернулись из карточки с отбором, который стоит за краем экрана, — он должен быть виден.
  const strip = useChosenInView(show, offered.length);

  return (
    <div className="agent-orders" data-testid="agent-orders">
      <PageHead quiet title={t("Мои заказы", "Buyurtmalarim")} actions={!phone && (
        <ActionBar actions={[
          { icon: RefreshCw, label: t("Обновить", "Yangilash"), onClick: refresh, busy, iconOnly: true },
          sells && { icon: Plus, label: t("Новый заказ", "Yangi buyurtma"), to: "/orders/new", primary: true },
        ]} />
      )} />

      {/* Заказ, оформленный в подвале магазина, не должен выглядеть пропавшим. */}
      {pending > 0 && (
        <button type="button" className="notice" data-tone="warning" onClick={() => navigate("/offline-orders")} data-testid="agent-orders-pending">
          <WifiOff size={18} aria-hidden />
          <span>
            {t(`${pending} ${plural(pending, "заказ не отправлен", "заказа не отправлены", "заказов не отправлены")}`, `${pending} ta buyurtma yuborilmadi`)}
            <small>{t("Открыть очередь отправки", "Yuborish navbatini ochish")}</small>
          </span>
          <ChevronRight size={16} aria-hidden />
        </button>
      )}

      <div className="agent-orders-top">
        <div ref={strip} className="goods-chips" role="group" aria-label={t("Состояние заказа", "Buyurtma holati")}>
          {offered.map(c => (
            <button key={c.key} type="button" className="pick-chip" aria-pressed={c.key === show} data-testid={`agent-orders-${c.key}`}
              onClick={() => setShow(c.key === show ? "all" : c.key)}>
              {c.dot && <i style={{ background: c.dot }} />}{c.label}{c.n !== undefined && <b>{c.n}</b>}
            </button>
          ))}
        </div>
        {/* Связь в магазине рвётся, а потянуть список вниз, как в приложении, браузер не даёт. */}
        {phone && (
          <button type="button" className="row-btn tap" onClick={refresh} disabled={busy} aria-label={t("Обновить", "Yangilash")}>
            <RefreshCw size={17} className={busy ? "animate-spin" : undefined} />
          </button>
        )}
      </div>

      {days.map((day, i) => {
        // Последний день дочитан не весь — его число было бы меньше настоящего.
        const whole = left === 0 || i < days.length - 1;
        const n = day.items.length;
        return (
          <section key={day.day}>
            <h2 className="order-day-head">
              <span>{dayTitle(day.items[0].createdAt, lang)}</span>
              {whole && <small>{t(`${n} ${plural(n, "заказ", "заказа", "заказов")}`, `${n} ta`)}{day.sum > 0 && ` · ${fmt(day.sum)}`}</small>}
            </h2>
            <div className="order-day">
              {day.items.map(o => (
                <button key={o.id} type="button" className="order-day-row" onClick={() => navigate(`/orders/${o.id}`)} data-testid="agent-order-row">
                  <span>
                    <b>{o.shopName ?? o.orderNumber}</b>
                    <small>{o.createdAt && `${format(o.createdAt, "HH:mm")} · `}{o.orderNumber}</small>
                  </span>
                  <span>
                    <b>{fmt(Number(o.total ?? 0))}</b>
                    <i className="state-pill" style={{ "--pill": STATUS[o.status]?.dot } as React.CSSProperties}>
                      {o.status === "pending" ? t("Ждёт офиса", "Ofisni kutmoqda") : orderStatusWord(o.status, lang)}
                    </i>
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}

      {last.isLoading && <div className="rows-wait" aria-busy>{Array.from({ length: count === 1 ? 6 : 2 }, (_, i) => <i key={i} />)}</div>}

      {/* Сбой связи и пустой день — разные вещи: иначе агент решит, что ничего не оформил, и закажет заново. */}
      {last.isError && !last.data && (
        <SectionNotice kind="error" message={t("Не удалось загрузить заказы", "Buyurtmalarni yuklab bo'lmadi")} onRetry={() => void last.refetch()} />
      )}

      {last.isSuccess && <ShowMore win={{ hidden: left, step: PAGE, more: () => setPages({ show, count: count + 1 }) }} testId="agent-orders-more" />}

      {last.isSuccess && orders.length === 0 && (
        <div className="empty-card" data-testid="agent-orders-empty">
          <ClipboardList size={28} aria-hidden />
          <p>{show === "all" ? t("Заказов пока нет", "Hozircha buyurtma yo'q") : t("Таких заказов нет", "Bunday buyurtma yo'q")}</p>
          {show === "all"
            ? <small>{t("Оформленные заказы появятся здесь", "Rasmiylashtirilgan buyurtmalar shu yerda ko'rinadi")}</small>
            : <button type="button" className="row-btn" onClick={() => setShow("all")}>{t("Показать все", "Barchasini ko'rsatish")}</button>}
        </div>
      )}

      {phone && sells && (
        <button type="button" className="page-fab" onClick={() => navigate("/orders/new")} aria-label={t("Новый заказ", "Yangi buyurtma")} data-testid="agent-orders-fab">
          <Plus size={26} />
        </button>
      )}
    </div>
  );
}
