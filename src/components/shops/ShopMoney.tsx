import { useState } from "react";
import { Wallet } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCan } from "@/hooks/useCan";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useIsMobile } from "@/hooks/use-mobile";
import { notify } from "@/lib/toast";
import { bizToday, format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { errorText } from "@/lib/error-text";
import { Amount } from "@/components/Amount";
import { KpiIcon } from "@/components/KpiIcon";
import { SalesTooltip } from "@/components/home/SalesChart";
import { SectionNotice } from "@/components/SectionNotice";
import { dailySales } from "./daily-sales";

/** Платежей видно сразу; остальные — по кнопке: полный список с остатками всё равно в акте ниже. */
const PAYMENTS_SHOWN = 6;

/**
 * Деньги магазина: откуда долг и как идут продажи.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Карточка магазина показывала долг ОДНИМ числом. Откуда оно взялось и что с
 * ним делать — из карточки было не видно, а разговор с магазином начинается
 * ровно с этого: «вы должны столько-то», «за что?».
 *
 * Две ручки, которые на это отвечают — разбор долга с историей платежей и
 * помесячная выручка магазина, — были написаны и не вызывались ниоткуда.
 *
 * ── Чего здесь намеренно нет ────────────────────────────────────────────────
 *
 * Сервер отдаёт вместе с долгом «степень тяжести» (низкая / средняя /
 * критическая), посчитанную по АБСОЛЮТНЫМ суммам: миллион, полмиллиона. Это
 * пороги в сумах, и у организации, ведущей учёт в другой валюте, они означают
 * что угодно. Показывать по ним цвет значило бы красить экран числом,
 * которое ничего не значит.
 *
 * Чтобы это заработало, пороги должны стать настройкой организации — правка
 * сервера, а не экрана.
 *
 * Самого долга числом здесь тоже нет: он крупно стоит в шапке карточки.
 */
export function ShopMoney({ shopId }: { shopId: number }) {
  const { lang } = useLang();
  const { fmt, symbol } = useCurrency();
  const phone = useIsMobile();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const debtQ = trpc.shop.getDebtDetails.useQuery({ shopId });
  const trendQ = trpc.analytics.shopRevenueTrend.useQuery({ shopId, days: 30 });

  const payments = debtQ.data?.paymentHistory ?? [];
  const can = useCan();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const [all, setAll] = useState(false);
  const [reversing, setReversing] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const reverse = trpc.shop.reversePayment.useMutation({
    onSuccess: () => {
      notify.success(t("Платёж сторнирован", "To'lov bekor qilindi"));
      setReversing(null); setReason("");
      // Сторно возвращает долг магазину, заказу и «Контролю» — не только этой карточке.
      invalidateOrderCaches();
    },
    onError: e => notify.error(errorText(e)),
  });
  const sales = (trendQ.data ?? []).map(r => ({ date: String(r.date).slice(0, 10), revenue: Number(r.revenue ?? 0), orders: Number(r.orderCount ?? 0) }));
  const sold = sales.reduce((a, r) => a + r.revenue, 0);
  const orders = sales.reduce((a, r) => a + r.orders, 0);
  const days = dailySales(sales, bizToday()).map(r => ({ ...r, date: `${r.date.slice(8)}.${r.date.slice(5, 7)}` }));
  const axis = { fill: "var(--color-text-tertiary)", fontSize: 11, fontFamily: "'Manrope', sans-serif" };
  const shown = all ? payments : payments.slice(0, PAYMENTS_SHOWN);

  return (
    <section className="section-card">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={Wallet} color="green" size={38} iconSize={18} />
          <div><h2>{t("Деньги магазина", "Do'kon pullari")}</h2><p>{t("Продажи и платежи за 30 дней", "30 kunlik sotuv va to'lovlar")}</p></div>
        </div>
      </div>

      {/* ── Продажи ────────────────────────────────────────────────────── */}
      <div className="section-card-body">
        {trendQ.isLoadingError ? (
          <SectionNotice kind="error" message={t("Не удалось загрузить продажи", "Sotuvni yuklab bo'lmadi")} onRetry={() => trendQ.refetch()} />
        ) : trendQ.isLoading ? (
          <div className="h-32 bg-surface-light animate-pulse rounded-xl" />
        ) : sales.length === 0 ? (
          <SectionNotice kind="empty" message={t("Продаж за 30 дней не было", "30 kun ichida sotuv bo'lmagan")} />
        ) : (
          <>
            <p className="debt-line" style={{ margin: "0 0 12px" }}>
              <b><Amount value={sold} /></b>
              <span>{orders} {t(plural(orders, "заказ", "заказа", "заказов"), "buyurtma")}</span>
            </p>
            <ResponsiveContainer width="100%" height={phone ? 120 : 150}>
              <BarChart data={days} margin={{ top: 4, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%">
                <CartesianGrid vertical={false} />
                <XAxis dataKey="date" tick={axis} axisLine={false} tickLine={false} dy={6} minTickGap={phone ? 18 : 12} interval="equidistantPreserveStart" />
                <YAxis width={phone ? 52 : 60} tick={axis} axisLine={false} tickLine={false} tickCount={3} tickFormatter={v => fmt(v, true).replace(symbol, "").trim()} />
                <Tooltip content={<SalesTooltip fmt={fmt} revenueWord={t("Выручка", "Tushum")} ordersWord={t("Заказы", "Buyurtmalar")} />} cursor={{ fill: "color-mix(in srgb, var(--color-text-primary) 5%, transparent)" }} />
                <Bar dataKey="revenue" fill="var(--color-primary)" radius={[4, 4, 0, 0]} maxBarSize={20} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </>
        )}
      </div>

      {/* ── Платежи ────────────────────────────────────────────────────── */}
      {debtQ.isLoadingError ? (
        <div className="section-card-body"><SectionNotice kind="error" message={t("Не удалось загрузить платежи", "To'lovlarni yuklab bo'lmadi")} onRetry={() => debtQ.refetch()} /></div>
      ) : debtQ.isLoading ? null : (
        <div className="line-list">
          <h3>{t("Платежи", "To'lovlar")}</h3>
          {payments.length === 0 && <p className="line-empty">{t("Платежей за 30 дней не было", "30 kun ichida to'lov bo'lmagan")}</p>}
          {shown.map(p => {
            /*
              «Новый долг» и «оплата» лежат в одной таблице и различаются
              только типом. Показать их одинаково значило бы выдать начисление
              за платёж.
            */
            const debt = p.type === "debt";
            return (
              <div key={p.id} className="line-row">
                <span>
                  <b>{debt ? t("Начисление", "Hisoblash") : t("Оплата", "To'lov")}</b>
                  <small>{[p.createdAt && format(new Date(p.createdAt), "dd.MM.yyyy"), p.notes].filter(Boolean).join(" · ") || "—"}</small>
                </span>
                <strong style={{ color: debt ? "var(--color-danger-text)" : "var(--color-success-text)" }}>{debt ? "+" : "−"}{phone ? Number(p.amount ?? 0).toLocaleString("ru-RU") : fmt(Number(p.amount ?? 0))}</strong>
                {/* Сторно: платёж не удаляется, а гасится встречной строкой.
                    Кнопка только у того, кто вправе принимать деньги, и только
                    для платежей, ещё не сторнированных и не являющихся сторно. */}
                {can("payments.accept") && p.type === "payment" && p.reversalOf == null && p.status !== "reversed" && (
                  <button type="button" className="row-btn" aria-expanded={reversing === p.id} onClick={() => { setReversing(reversing === p.id ? null : p.id); setReason(""); }}>
                    {t("Сторно", "Bekor")}
                  </button>
                )}
                {reversing === p.id && (
                  <div className="line-form">
                    <input className="neo-input" autoFocus placeholder={t("Причина сторно", "Bekor qilish sababi")}
                      value={reason} onChange={e => setReason(e.target.value)} />
                    <button type="button" className="neo-btn-primary" disabled={reason.trim().length < 3 || reverse.isPending}
                      onClick={() => reverse.mutate({ paymentId: p.id, reason: reason.trim() })}>
                      {t("Подтвердить", "Tasdiqlash")}
                    </button>
                    <button type="button" className="neo-btn" onClick={() => setReversing(null)}>{t("Отмена", "Bekor")}</button>
                  </div>
                )}
              </div>
            );
          })}
          {payments.length > shown.length && (
            <button type="button" className="line-more" onClick={() => setAll(true)}>
              {t(`Показать все ${payments.length}`, `Hammasini ko'rsatish: ${payments.length}`)}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
