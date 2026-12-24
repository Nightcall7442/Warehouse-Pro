import { memo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell,
} from "recharts";
import { compactNumber } from "@/lib/compact-number";
import { formatPct, formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { RowCard } from "@/components/RowCard";
import { PAYMENT_METHOD_LABEL } from "@/lib/entity-labels";
import { F, COLORS, PAYMENT_MAP } from "./report-constants";
import { ChartPanel, GlassPanel, RowsWait, SectionError, Share } from "./ReportCharts";

export interface PaymentRow {
  method: string;
  revenue: number;
  orderCount: number;
  /** Валовая прибыль и маржа приходят только руководителю — на сервере это financeQuery. */
  grossProfit?: number;
  grossMarginPct?: number;
}

interface SalesTabProps {
  /** undefined — ещё не загрузились. */
  shopChartData: { name: string; revenue: number; fullName: string }[] | undefined;
  byPayment: PaymentRow[] | undefined;
  topProds: { productName: string; productCode?: string; unit?: string | null; totalQty: number; returnedQty?: number; totalRevenue: number }[] | undefined;
  /**
   * Выручка за период целиком — знаменатель колонки «Доля».
   *
   * Здесь передавалась сумма показанных десяти товаров, и доля считалась от
   * неё: у первого товара выходило «34 %», хотя от всей выручки он давал
   * втрое меньше. Число выглядело как доля в продажах и ею не было.
   * null — итог неизвестен, тогда колонка честно молчит.
   */
  periodRevenue: number | null;
  /** Язык единиц: «шт» или «dona». */
  lang?: string;
  fmt: (v: string | number, short?: boolean) => string;
  t: (ru: string, uz: string) => string;
  errors?: { shops?: () => void; products?: () => void; payment?: () => void };
  /** Календари разделов (SectionPeriodPicker). */
  pickers?: { shops?: React.ReactNode; products?: React.ReactNode; payment?: React.ReactNode };
}

export const SalesTab = memo(function SalesTab({
  shopChartData, byPayment, topProds, periodRevenue, lang = "ru", fmt, t, errors, pickers,
}: SalesTabProps) {
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const shownRevenue = (topProds ?? []).reduce((s, p) => s + Number(p.totalRevenue), 0);
  const qty = (q: number, unit: string | null | undefined) => `${formatQty(q)}${unit ? ` ${unitShort(unit, lang)}` : ""}`;

  const base = periodRevenue ?? shownRevenue;
  const share = (p: { totalRevenue: number }) => (base > 0 ? (Number(p.totalRevenue) / base) * 100 : 0);
  const back = (p: { returnedQty?: number; unit?: string | null }) => (Number(p.returnedQty) > 0 ? `${t("вернули", "qaytarildi")} ${qty(Number(p.returnedQty), p.unit)}` : null);

  return (
    <div className="page-stack">
      <ChartPanel title={t("Продажи по магазинам", "Do'konlar bo'yicha sotuvlar")} action={pickers?.shops}>
        {errors?.shops ? (
          <SectionError onRetry={errors.shops} t={t} />
        ) : !shopChartData ? <RowsWait rows={7} /> : !shopChartData.length ? (
          <p className="report-empty">{t("За период продаж не было", "Davr uchun sotuv bo'lmagan")}</p>
        ) : (
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={shopChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={COLORS.border} vertical={false} />
              <XAxis dataKey="name" tick={{ fill: COLORS.textTertiary, fontSize: 11, fontFamily: F.body }} axisLine={false} tickLine={false} />
              {/* Без «сум»: с ним подпись не помещалась и рвалась на две строки. */}
              <YAxis width={58} tick={{ fill: COLORS.textTertiary, fontSize: 11, fontFamily: F.body }} axisLine={false} tickLine={false} tickFormatter={v => compactNumber(Number(v), lang === "uz" ? "uz" : "ru")} />
              <Tooltip contentStyle={{ background: COLORS.surface, border: "none", borderRadius: 12, boxShadow: "0 4px 12px rgba(0,0,0,.08)" }} cursor={false} />
              <Bar dataKey="revenue" name={t("Выручка", "Tushum")} radius={[6, 6, 0, 0]} maxBarSize={48} isAnimationActive={false}>
                {shopChartData.map((_, i) => {
                  const palette = ["var(--kpi-indigo)", "var(--kpi-teal)", "var(--kpi-coral)", "var(--kpi-amber)", "var(--kpi-blue)", "var(--kpi-purple)", "var(--kpi-green)"];
                  return <Cell key={i} fill={palette[i % palette.length]} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </ChartPanel>

      {/* Payment method breakdown.
          Блок целиком показывается только руководителю: на сервере
          pnlByPaymentMethod закрыт financeQuery, потому что несёт маржу. */}
      {(errors?.payment || (byPayment && byPayment.length > 0)) && (
        <GlassPanel>
          <div className="report-head"><h2>{t("По способу оплаты", "To'lov usuli bo'yicha")}</h2>{pickers?.payment}</div>
          {errors?.payment ? <SectionError onRetry={errors.payment} t={t} /> : (
          <div className="report-pays">
            {(byPayment ?? []).map((p) => {
              // Слово — на языке экрана: словарь метки (PAYMENT_MAP) русский, он для бумаги.
              const word = PAYMENT_METHOD_LABEL[p.method as keyof typeof PAYMENT_METHOD_LABEL]?.[lang === "uz" ? "uz" : "ru"] ?? p.method;
              return (
                <div key={p.method} className="report-pay" style={{ "--dot": PAYMENT_MAP[p.method]?.color ?? COLORS.textTertiary } as React.CSSProperties}>
                  <span><i aria-hidden />{word}</span>
                  <b>{fmt(p.revenue, true)}</b>
                  {/* Маржа рядом с числом заказов: важно не только «где больше денег»,
                      но и «где на них зарабатываем» — долг даёт выручку и съедает прибыль. */}
                  <small>
                    {p.orderCount} {t("заказов", "buyurtma")}
                    {p.grossMarginPct !== undefined && <> · {t("маржа", "marja")} <b>{formatPct(p.grossMarginPct)}</b></>}
                  </small>
                </div>
              );
            })}
          </div>
          )}
        </GlassPanel>
      )}

      <GlassPanel>
        <div className="report-head">
          <h2>{t("Топ товаров", "Top mahsulotlar")}</h2>
          {pickers?.products}
          {!!topProds?.length && (
            <p>
              {/* Сколько строк показано и сколько денег в них — иначе «Доля»
                  ниже не с чем соотнести. И на какой основе: та же, что у P&L. */}
              {topProds.length} {t("позиций", "pozitsiya")} · {fmt(shownRevenue)}
              <span data-testid="top-products-basis"> · {t("после скидок, за вычетом возвратов", "chegirma va qaytarishlardan keyin")}</span>
            </p>
          )}
        </div>
        {errors?.products ? (
          <SectionError onRetry={errors.products} t={t} />
        ) : !topProds ? <RowsWait rows={7} /> : !topProds.length ? (
          <p className="report-empty">{t("За период продаж не было", "Davr uchun sotuv bo'lmagan")}</p>
        ) : phone ? (
          <div className="list-flat">
            {topProds.map((p, i) => (
              <RowCard key={p.productCode ?? `${p.productName}-${i}`} title={p.productName} value={fmt(p.totalRevenue)}
                note={[p.productCode, qty(Number(p.totalQty), p.unit), back(p)].filter(Boolean).join(" · ")}>
                <Share pct={share(p)} />
              </RowCard>
            ))}
          </div>
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th>{t("Товар", "Mahsulot")}</th>
                {!tablet && <th>{t("Код", "Kod")}</th>}
                <th className="num">{t("Продано", "Sotildi")}</th>
                <th className="num">{t("Выручка", "Tushum")}</th>
                <th className="num">{periodRevenue ? t("Доля в выручке", "Tushumdagi ulush") : t("Доля в показанных", "Ko'rsatilganlardagi ulush")}</th>
              </tr>
            </thead>
            <tbody>
              {topProds.map((p, i) => (
                <tr key={p.productCode ?? `${p.productName}-${i}`}>
                  <td><b>{p.productName}</b>{tablet && p.productCode && <small>{p.productCode}</small>}</td>
                  {!tablet && <td data-quiet>{p.productCode ?? "—"}</td>}
                  {/* Единица — своя у каждого товара, количество — с дробью:
                      «.toFixed(0)» превращал 25,5 кг в «26». Вернувшееся — строкой
                      ниже: «Выручка» уже за вычетом его денег. */}
                  <td className="num">{qty(Number(p.totalQty), p.unit)}{back(p) && <small>{back(p)}</small>}</td>
                  <td className="num" style={{ fontWeight: 700, color: COLORS.primaryText }}>{fmt(p.totalRevenue)}</td>
                  <td className="num"><Share pct={share(p)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </GlassPanel>
    </div>
  );
});
