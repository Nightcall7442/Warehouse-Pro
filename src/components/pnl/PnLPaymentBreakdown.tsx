import type { CSSProperties, ReactNode } from "react";
import { Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, BarChart } from "recharts";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { compactNumber } from "@/lib/compact-number";
import type { Lang } from "@/i18n";
import { ChartTooltip } from "./ChartTooltip";
import { MarginPill } from "./MarginPill";
import { SectionHeader } from "./SectionHeader";
import { F, COLORS, monthLabel, paymentLabel, PAYMENT_COLORS, PAYMENT_ORDER, profitInk } from "./styles";
import { formatPct } from "@/lib/format";

interface PaymentBreakdownRow {
  paymentMethod: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPct: number;
  orderCount: number;
}

interface PaymentTrendRow {
  month: string;
  cash: number;
  transfer: number;
  debt: number;
  card: number;
}

interface PnLPaymentBreakdownProps {
  paymentBreakdown: PaymentBreakdownRow[] | undefined;
  paymentTrend: PaymentTrendRow[] | undefined;
  error?: boolean;
  trendError?: boolean;
  onRetry?: () => void;
  fmt: (value: string | number) => string;
  t: (ru: string, uz: string) => string;
  lang: Lang;
  /** Календарь раздела (SectionPeriodPicker) — справа в шапке. */
  period?: ReactNode;
}

export function PnLPaymentBreakdown({
  paymentBreakdown, paymentTrend, error, trendError, onRetry, fmt, t, lang, period,
}: PnLPaymentBreakdownProps) {
  const phone = useIsMobile();
  const tablet = useIsTablet();
  // Сервер группирует по способу оплаты без сортировки; крупнейший источник
  // денег должен стоять первым.
  const rows = [...(paymentBreakdown ?? [])].sort((a, b) => b.revenue - a.revenue);

  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
  const totalCogs = rows.reduce((s, r) => s + r.cogs, 0);
  const totalProfit = rows.reduce((s, r) => s + r.grossProfit, 0);
  const totalOrders = rows.reduce((s, r) => s + r.orderCount, 0);
  const totalMargin = totalRevenue > 0 ? ((totalRevenue - totalCogs) / totalRevenue) * 100 : 0;

  const trend = (paymentTrend ?? []).map((r) => ({ ...r, label: monthLabel(r.month, lang) }));
  const orders = (n: number) => t(`заказов ${n}`, `${n} buyurtma`);
  const method = (r: PaymentBreakdownRow) => (
    <span className="pnl-method" style={{ "--dot": PAYMENT_COLORS[r.paymentMethod] ?? COLORS.textTertiary } as CSSProperties}>
      {paymentLabel(r.paymentMethod, lang)}
    </span>
  );

  return (
    <section className="report-panel">
      <SectionHeader
        title={t("Чем платят", "Nima bilan to'laydilar")}
        hint={t(
          "Выручка и маржа по способу оплаты — и как их доли менялись по месяцам",
          "To'lov usuli bo'yicha tushum va marja, oylar kesimida"
        )}
        action={period}
      />

      {/* Отказ запроса и пустой период — разные вещи, и выглядят по-разному. */}
      {error ? (
        <SectionNotice
          kind="error"
          message={t("Не удалось загрузить разбивку по оплате.", "To'lov bo'yicha ma'lumot yuklanmadi.")}
          onRetry={onRetry}
          retryLabel={t("Повторить", "Qayta urinish")}
        />
      ) : rows.length === 0 ? (
        <SectionNotice
          kind="empty"
          message={t("За выбранный период оплат не было.", "Tanlangan davrda to'lov bo'lmagan.")}
        />
      ) : (
        <>
          {phone ? (
            <>
              <div className="list-flat">
                {rows.map(r => (
                  <RowCard key={r.paymentMethod} title={method(r)} value={fmt(r.revenue ?? 0)}
                    note={<>
                      <span className="block">
                        {t("прибыль", "foyda")} <b style={{ color: profitInk(r.grossProfit ?? 0) }}>{fmt(r.grossProfit ?? 0)}</b> · {t("маржа", "marja")} <MarginPill pct={r.grossMarginPct ?? 0} />
                      </span>
                      <span className="block">{t("себестоимость", "tannarx")} {fmt(r.cogs ?? 0)} · {orders(r.orderCount)}</span>
                    </>} />
                ))}
              </div>
              <p className="report-sum"><span>{t("ИТОГО", "JAMI")}<small>{t("прибыль", "foyda")} {fmt(totalProfit)} · {formatPct(totalMargin, { digits: 0 })} · {orders(totalOrders)}</small></span><b>{fmt(totalRevenue)}</b></p>
            </>
          ) : (
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Способ оплаты", "To'lov usuli")}</th>
                  <th className="num">{t("Выручка", "Tushum")}</th>
                  {!tablet && <th className="num">{t("Себестоимость", "Tannarx")}</th>}
                  <th className="num">{t("Прибыль", "Foyda")}</th>
                  <th className="num">{t("Маржа", "Marja")}</th>
                  <th className="num">{t("Заказов", "Buyurtma")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.paymentMethod}>
                    <td>{method(r)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{fmt(r.revenue ?? 0)}{tablet && <small>{t("себест.", "tannarx")} {fmt(r.cogs ?? 0)}</small>}</td>
                    {!tablet && <td className="num" data-quiet>{fmt(r.cogs ?? 0)}</td>}
                    <td className="num" style={{ fontWeight: 700, color: profitInk(r.grossProfit ?? 0) }}>{fmt(r.grossProfit ?? 0)}</td>
                    <td className="num"><MarginPill pct={r.grossMarginPct ?? 0} /></td>
                    <td className="num" data-quiet>{r.orderCount}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>{t("ИТОГО", "JAMI")}</td>
                  <td className="num">{fmt(totalRevenue)}{tablet && <small>{t("себест.", "tannarx")} {fmt(totalCogs)}</small>}</td>
                  {!tablet && <td className="num" data-quiet>{fmt(totalCogs)}</td>}
                  <td className="num" style={{ color: profitInk(totalProfit) }}>{fmt(totalProfit)}</td>
                  <td className="num">{formatPct(totalMargin, { digits: 0 })}</td>
                  <td className="num">{totalOrders}</td>
                </tr>
              </tfoot>
            </table>
          )}

          {trendError ? (
            <SectionNotice
              kind="error"
              message={t("Не удалось загрузить помесячные доли.", "Oylik ulushlar yuklanmadi.")}
              onRetry={onRetry}
              retryLabel={t("Повторить", "Qayta urinish")}
            />
          ) : trend.length > 0 ? (
            <div style={{ height: phone ? 250 : 300, marginTop: 24 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend} margin={{ top: 8, right: 4, left: 0, bottom: 4 }}>
                  <CartesianGrid vertical={false} stroke={COLORS.border} strokeWidth={1} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: COLORS.textTertiary, fontFamily: F.body }}
                    axisLine={{ stroke: COLORS.border }}
                    tickLine={false}
                    interval="preserveStartEnd"
                    minTickGap={8}
                    tickMargin={8}
                    height={34}
                  />
                  <YAxis
                    width={phone ? 58 : 64}
                    tick={{ fontSize: 11, fill: COLORS.textTertiary, fontFamily: F.body }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => compactNumber(Number(v), lang === "uz" ? "uz" : "ru")}
                  />
                  <Tooltip cursor={false} content={<ChartTooltip fmt={fmt} />} />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: "12px", fontFamily: F.body, paddingTop: "12px" }} />
                  {/* Порядок сегментов взят из PAYMENT_ORDER, а не из данных:
                      цвет принадлежит способу оплаты. Обводка цветом карточки —
                      просвет между сегментами: два соседних цвета вплотную
                      сливаются в один блок.

                      Без анимации входа: перерисовка (свернули меню, потянули
                      окно) обрывает её и оставляет пустые группы — оси и
                      легенда на месте, а столбцов нет вовсе. */}
                  {PAYMENT_ORDER.map((key, i) => (
                    <Bar
                      key={key}
                      dataKey={key}
                      name={paymentLabel(key, lang)}
                      stackId="payment"
                      fill={PAYMENT_COLORS[key]}
                      stroke={COLORS.surface}
                      strokeWidth={1}
                      maxBarSize={28}
                      radius={i === PAYMENT_ORDER.length - 1 ? [4, 4, 0, 0] : undefined}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
