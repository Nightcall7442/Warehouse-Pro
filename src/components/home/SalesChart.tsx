import { memo } from "react";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from "recharts";
import { Amount } from "@/components/Amount";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { formatChartValue } from "@/lib/chart-value";

export type SalesPoint = { date: string; orders: number; revenue: number };

/** Подсказка дня — общая для графика главной и карточки магазина. */
export const SalesTooltip = memo(function SalesTooltip({ active, payload, label, fmt, revenueWord, ordersWord }: {
  active?: boolean; payload?: Array<{ payload: SalesPoint }>; label?: string;
  fmt: (v: number, short?: boolean) => string; revenueWord: string; ordersWord: string;
}) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="neo-card-sm" style={{ padding: "12px 16px", minWidth: 170 }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: "var(--color-text-tertiary)", margin: 0 }}>{label}</p>
      {/* Число заказов приходит строкой из DECIMAL — печатать «как есть» значит однажды показать «1250.0000». */}
      {[["var(--color-primary)", revenueWord, fmt(p.revenue, true)], ["var(--color-success)", ordersWord, formatChartValue(p.orders)]].map(([color, name, value]) => (
        <p key={name} className="flex items-center justify-between gap-4" style={{ fontSize: 12.5, color: "var(--color-text-secondary)", margin: "6px 0 0" }}>
          <span className="flex items-center gap-1.5"><span style={{ width: 8, height: 8, borderRadius: 3, background: color }} />{name}</span>
          <b style={{ color: "var(--color-text-primary)" }}>{value}</b>
        </p>
      ))}
    </div>
  );
});

/**
 * Продажи за период: итоги, выручка линией и заказы столбиками под ней.
 *
 * Две меры — два ряда на общей оси дней. Одна линия со второй шкалой справа
 * врала бы, что тридцать заказов и двадцать миллионов — одно и то же; а без
 * итогов по линии видно «выше — ниже», но не сколько.
 */
export function SalesChart({ data, phone }: { data: SalesPoint[] | undefined; phone?: boolean }) {
  const { fmt, symbol } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  // Ответа ещё нет: «0 сум» за период читалось бы как итог, поэтому — заготовка того же роста.
  if (!data) return <div className="animate-pulse" aria-hidden style={{ height: phone ? 266 : 335, borderRadius: 16, background: "var(--color-surface-light)" }} />;
  const revenue = data.reduce((a, d) => a + d.revenue, 0);
  const orders = data.reduce((a, d) => a + d.orders, 0);
  /* Не «средний чек»: выручка здесь — только доставленные, а заказы — все. */
  const best = data.reduce<SalesPoint | null>((a, d) => (d.revenue > (a?.revenue ?? 0) ? d : a), null);
  const axis = { fill: "var(--color-text-tertiary)", fontSize: phone ? 10 : 11, fontFamily: "'Manrope', sans-serif" };
  const side = phone ? 46 : 62;
  const revenueWord = t("Выручка", "Tushum"), ordersWord = t("Заказы", "Buyurtmalar");

  return (
    <>
      <div className="flex flex-wrap gap-y-3" style={{ columnGap: phone ? 24 : 40, marginBottom: 14 }}>
        {([
          { dot: "var(--color-primary)", label: revenueWord, value: <Amount value={revenue} short /> },
          { dot: "var(--color-success)", label: ordersWord, value: orders.toLocaleString("ru-RU") },
          ...(best ? [{ dot: null, label: `${t("Лучший день", "Eng yaxshi kun")}, ${best.date}`, value: <Amount value={best.revenue} short /> }] : []),
        ]).map(x => (
          <div key={x.label}>
            <p className="flex items-center gap-1.5" style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-secondary)", margin: 0 }}>
              {x.dot && <span style={{ width: 8, height: 8, borderRadius: 3, background: x.dot }} />}{x.label}
            </p>
            <p className="stat-value" style={{ fontSize: phone ? 18 : 22, letterSpacing: "-0.005em", marginTop: 4 }}>{x.value}</p>
          </div>
        ))}
      </div>
      <ResponsiveContainer width="100%" height={phone ? 140 : 190}>
        <AreaChart data={data} syncId="home-sales" margin={{ top: 8, right: 6, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="gRevenue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.34} />
              <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} />
          {/* Полосы, как у столбиков ниже: иначе точка дня стоит не над своей датой. */}
          <XAxis dataKey="date" scale="band" hide />
          <YAxis width={side} tick={axis} axisLine={false} tickLine={false} tickCount={phone ? 3 : 4} tickFormatter={v => fmt(v, true).replace(symbol, "").trim()} />
          <Tooltip content={<SalesTooltip fmt={fmt} revenueWord={revenueWord} ordersWord={ordersWord} />} cursor={{ stroke: "var(--color-primary)", strokeOpacity: .5, strokeWidth: 1 }} />
          <Area type="monotone" dataKey="revenue" stroke="var(--color-primary)" strokeWidth={2.5} fill="url(#gRevenue)" name={revenueWord} dot={false} activeDot={{ r: 5, fill: "var(--color-primary)", stroke: "var(--color-surface)", strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
      <ResponsiveContainer width="100%" height={phone ? 70 : 84}>
        <BarChart data={data} syncId="home-sales" margin={{ top: 6, right: 6, left: 0, bottom: 0 }} barCategoryGap="38%">
          <XAxis dataKey="date" tick={axis} axisLine={false} tickLine={false} dy={6} minTickGap={phone ? 14 : 8} interval="equidistantPreserveStart" />
          <YAxis width={side} tick={axis} axisLine={false} tickLine={false} tickCount={2} allowDecimals={false} />
          <Tooltip content={() => null} cursor={{ fill: "color-mix(in srgb, var(--color-text-primary) 5%, transparent)" }} />
          <Bar dataKey="orders" name={ordersWord} fill="var(--color-success)" fillOpacity={0.75} radius={[4, 4, 0, 0]} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </>
  );
}
