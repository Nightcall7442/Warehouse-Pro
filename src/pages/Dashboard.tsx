import { memo, useCallback, useMemo, useState } from "react";
import { formatChartValue } from "@/lib/chart-value";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "react-router";
import { getGreeting } from "@/lib/utils";
import { bizToday, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { ClipboardList, TrendingUp, TrendingDown, Plus, AlertCircle, ArrowRight, PieChart, Activity } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart as RePieChart, Pie, Cell, BarChart, Bar } from "recharts";
import { ProgressRing } from "@/components/ProgressRing";
import { ExpiryHomeCard } from "@/components/warehouse/ExpiryHomeCard";
import { useExpiryHome, EXPIRY_ALERT_TYPES } from "@/components/warehouse/use-expiry-home";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
// Слово и цвет состояния — оттуда же, откуда их берёт экран заказов.
import { STATUS } from "@/components/orders/theme-tokens";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { useIsMobile } from "@/hooks/use-mobile";
import { OversightHome } from "@/components/phone/OversightHome";
import { PlanForecastCompact } from "@/components/plans/PlanForecast";
import { DateRangePicker } from "@/components/DateRangePicker";
import { homeRangeDates } from "@/lib/date-range";

type Range = "7d" | "30d" | "month";


const CHART_COLORS = ["var(--color-primary)", "var(--color-success)", "var(--color-warning)", "var(--color-danger)", "#7a6db5", "#3a9a8a", "#c06080", "#c49530"];

/* ── Decorative dots ─────────────────────────────────────────────────────── */
/** Три точки — подпись референса. Одна на страницу, у заголовка; на плитках это был шум. */
const CardDots = memo(function CardDots() {
  return (
    <div style={{ display: "flex", gap: "6px", marginBottom: "12px" }}>
      <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-pink, #c06080)", boxShadow: "var(--shadow-xs)" }} />
      <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-orange, #c49530)", boxShadow: "var(--shadow-xs)" }} />
      <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-teal, #3a9a8a)", boxShadow: "var(--shadow-xs)" }} />
    </div>
  );
});

/* ── Chart Tooltip ───────────────────────────────────────────────────────── */
const ChartTooltip = memo(function ChartTooltip({ active, payload, label, fmt }: { active?: boolean; payload?: Array<{ dataKey: string; name: string; value: number; stroke: string }>; label?: string; fmt: (v: number, short?: boolean) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="neo-card-sm" style={{ padding: "12px 16px", minWidth: "160px" }}>
      <p style={{ fontSize: "10px", fontWeight: 700, color: "var(--color-text-tertiary, #6b6760)", marginBottom: "8px", letterSpacing: "0.06em", textTransform: "uppercase" }}>{label}</p>
      {payload.map((p) => (
        <div key={p.dataKey} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "16px", marginTop: "6px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: p.stroke, boxShadow: "var(--shadow-xs)" }} />
            <span style={{ fontSize: "12px", color: "var(--color-text-secondary, #5e5b54)" }}>{p.name}</span>
          </div>
          <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary, #2b2a28)" }}>
            {/* Не выручка — тоже число, и приходить оно может строкой из
                DECIMAL. Печатать «как есть» значит однажды показать
                «1250.0000» вместо тысячи двухсот пятидесяти. */}
            {p.dataKey === "revenue" ? fmt(p.value, true) : formatChartValue(p.value)}
          </span>
        </div>
      ))}
    </div>
  );
});

/* ── Pie Chart Tooltip ───────────────────────────────────────────────────── */
const PieTooltip = memo(function PieTooltip({ active, payload }: { active?: boolean; payload?: Array<{ name: string; value: number; payload: { color: string; status: string } }> }) {
  if (!active || !payload?.length) return null;
  const p = payload[0];
  return (
    <div className="neo-card-sm" style={{ padding: "10px 14px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: p.payload.color, boxShadow: "var(--shadow-xs)" }} />
        <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-text-primary)" }}>{p.name}</span>
        <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--color-primary-text)" }}>{p.value}</span>
      </div>
    </div>
  );
});

/* ── Circular KPI Card ───────────────────────────────────────────────────── */
function CircularKpiCard({ label, value, subValue, icon, delay, onClick }: {
  label: string; value: string; subValue?: string; icon: React.ReactNode; delay: number; onClick?: () => void;
}) {
  return (
    <div className="kpi-hero stagger-children" style={{ cursor: onClick ? "pointer" : "default", animationDelay: `${delay}s` }} onClick={onClick}>
      <CardDots />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ flex: 1 }}>
          <p className="kpi-hero-label">{label}</p>
          <p className="kpi-hero-value" style={{ fontSize: "28px", marginTop: "10px" }}>{value}</p>
          {subValue && (
            <p style={{ fontSize: "12px", color: "var(--color-text-secondary, #5e5b54)", marginTop: "4px" }}>{subValue}</p>
          )}
        </div>
        {/*
          Здесь стояло кольцо прогресса, заполненное ровно на 70%: доля была
          вбита числом (strokeDashoffset … * 0.3) и от значения не зависела
          никак. Показатель тут — сумма долга, у неё нет знаменателя, из
          которого получилась бы доля, поэтому кольцо не считало ничего, а
          выглядело как посчитанное. Осталась плитка со значком — так же, как
          у соседней «Валовой прибыли».
        */}
        <div className="kpi-tile" style={{ flexShrink: 0 }}>
          {icon}
        </div>
      </div>
    </div>
  );
}

/* ── Bar Chart Mini ──────────────────────────────────────────────────────── */
function MiniBarChart({ data, color }: { data: number[]; color: string }) {
  const barData = data.map((v, i) => ({ value: v, i }));
  return (
    <ResponsiveContainer width="100%" height={60}>
      <BarChart data={barData} barCategoryGap="20%">
        <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]}>
          {barData.map((_, index) => (
            <Cell key={`cell-${index}`} fill={color} fillOpacity={0.3 + (index / barData.length) * 0.7} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/*
  На телефоне — главная мобилки (SupervisorHome, v8): владелец, 25.09.2026,
  «PWA точно как мобайл». Развилка — отдельным компонентом, а не ранним
  return в середине этого: у настольной главной свои запросы, и на телефоне
  они не должны уходить вовсе.
*/
export default function Dashboard() {
  const phone = useIsMobile();
  return phone ? <OversightHome /> : <DesktopDashboard />;
}

function DesktopDashboard() {
  const [range, setRange] = useState<Range>("7d");
  // Свой период из календаря — важнее пилюль; null — работают пилюли.
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const { user } = useAuth();
  const navigate = useNavigate();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);

  const { data: kpis, isLoading, isLoadingError, refetch } = trpc.dashboard.kpis.useQuery();
  const { data: trends } = trpc.dashboard.trends.useQuery(custom ? { range, ...custom } : { range });
  /*
    Столбики под плитками «сегодня» — последние семь дней, а не хвост
    выбранного периода: свой период в календаре может кончаться в прошлом
    месяце, и под сегодняшней выручкой стояла бы чужая неделя. Запись «7д»
    у сервера общая, лишнего пересчёта нет.
  */
  const { data: lastWeek } = trpc.dashboard.trends.useQuery({ range: "7d" }, { enabled: custom !== null });
  const recent = custom ? lastWeek : trends;
  const today = bizToday();
  const shownRange = custom ?? homeRangeDates(range, today);
  const { data: statusData } = trpc.dashboard.statusBreakdown.useQuery();
  const { data: activity } = trpc.dashboard.activity.useQuery();
  const { data: allAlerts } = trpc.notification.smartAlerts.useQuery({ lang });
  // Карточка «Сгорит на складе» ниже говорит о сроках подробнее — подсказки о том же не дублируют её.
  const expiryCard = useExpiryHome() != null;
  const alerts = useMemo(() => (expiryCard ? allAlerts?.filter(a => !EXPIRY_ALERT_TYPES.has(a.type)) : allAlerts), [allAlerts, expiryCard]);

  const chartData = useMemo(() => trends?.map(tr => ({ date: format(new Date(tr.date), "dd/MM"), orders: tr.orderCount, revenue: Number(tr.revenue) })) ?? [], [trends]);
  const revenueTrend = useMemo(() => (recent ?? []).slice(-7).map(tr => Number(tr.revenue)), [recent]);
  const ordersTrend = useMemo(() => (recent ?? []).slice(-7).map(tr => tr.orderCount), [recent]);
  /*
    Стрелка под плиткой — сегодня против вчера.

    Считалась «последние 7 дней против предыдущих 7» по ответу trends, который
    при стартовом диапазоне отдаёт не больше восьми дней: предыдущей недели в
    нём не было, и стрелка почти всегда показывала «+100 %». Директор каждое
    утро видел рост, которого нет. Плитка показывает день — сравнивать надо
    день с днём; пока вчера пусто, стрелки нет.
  */
  const calcDelta = useCallback((curr: number, prev: number): number => (prev === 0 ? 0 : Math.round(((curr - prev) / prev) * 1000) / 10), []);
  const revenueDelta = useMemo(() => (kpis ? calcDelta(kpis.todayRevenue, kpis.yesterdayRevenue) : 0), [calcDelta, kpis]);
  const ordersDelta = useMemo(() => (kpis ? calcDelta(kpis.todayOrders, kpis.yesterdayOrders) : 0), [calcDelta, kpis]);
  const statusTotal = useMemo(() => statusData?.reduce((s: number, d) => s + Number(d.count), 0) ?? 1, [statusData]);
  const greeting = getGreeting(t);

  // Pie chart data
  const pieData = useMemo(() =>
    statusData?.map((s, i: number) => ({
      name: labelled(ORDER_STATUS_LABEL, s.status, lang),
      value: Number(s.count),
      color: STATUS[s.status ?? ""]?.dot ?? CHART_COLORS[i % CHART_COLORS.length],
      status: s.status,
    })) ?? []
  , [statusData, lang]);

  // Mini bar data for KPI cards
  const miniBarRevenue = useMemo(() => revenueTrend.slice(-7), [revenueTrend]);
  const miniBarOrders = useMemo(() => ordersTrend.slice(-7), [ordersTrend]);

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading || !kpis) return (
    <div className="stagger-children" style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <div style={{ height: "28px", width: "240px", borderRadius: "12px", background: "var(--color-surface-light)" }} />
      <div className="dashboard-kpi-grid">
        {[1, 2, 3, 4].map(i => <div key={i} className="neo-card" style={{ height: "160px" }} />)}
      </div>
      <div className="dashboard-charts-grid">
        <div className="neo-card" style={{ height: "320px" }} />
        <div className="neo-card" style={{ height: "320px" }} />
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      {/* Header */}
      <div className="stagger-children" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <h1 style={{ fontFamily: "'Manrope', sans-serif", fontSize: "26px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", letterSpacing: "-0.025em", margin: 0 }}>
            {t("Главная", "Bosh sahifa")}
          </h1>
          <p style={{ fontSize: "13px", color: "var(--color-text-secondary, #5e5b54)", margin: "4px 0 0" }}>
            {greeting}, {user?.name?.split(" ")[0] ?? ""} — {format(new Date(), "EEEE, d MMMM yyyy", { locale: dateLocale(lang) })}
          </p>
        </div>
        {/* Плюс, а не «искры»: кнопка создаёт заказ, а не колдует. Sparkles —
            знак волшебства и подсказок ИИ, к оформлению заказа отношения не
            имеет, и рядом с деловым экраном читается как случайная картинка.

            Ведёт на «Заказы» с открытым окном быстрого заказа, а не на
            /orders/new: тот адрес — мастер агента в три шага, свёрстанный под
            телефон (max-w-lg). Директор нажимал «Новый заказ» на большом
            экране и получал узкую мобильную форму посреди пустоты. */}
        <button onClick={() => navigate("/orders?new=1")} className="neo-btn-primary">
          <Plus size={16} />
          <span>{t("Новый заказ", "Yangi buyurtma")}</span>
        </button>
      </div>

      {/* KPI Cards Row */}
      <div className="stagger-children dashboard-kpi-grid">
        {/* Revenue */}
        <div className="kpi-hero" style={{ cursor: "pointer" }} onClick={() => navigate("/reports")}>
          <p className="kpi-hero-label">{t("ВЫРУЧКА · СЕГОДНЯ", "TUSHUM · BUGUN")}</p>
          <p className="kpi-hero-value" style={{ fontSize: "28px", marginTop: "8px" }}>{fmt(kpis.todayRevenue, true)}</p>
          {revenueDelta !== 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "4px", marginTop: "8px" }}>
              {revenueDelta > 0 ? <TrendingUp size={14} color="var(--color-success-text)" /> : <TrendingDown size="14" color="var(--color-danger-text)" />}
              <span style={{ fontSize: "12px", fontWeight: 600, color: revenueDelta > 0 ? "var(--color-success-text)" : "var(--color-danger-text)" }}>{Math.abs(revenueDelta).toFixed(1)}%</span>
              <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)" }}>{t("к вчера", "kechaga nisbatan")}</span>
            </div>
          )}
          {miniBarRevenue.length > 0 && (
            <div style={{ marginTop: "12px" }}>
              <MiniBarChart data={miniBarRevenue} color="var(--color-success-text)" />
            </div>
          )}
        </div>

        {/* Orders */}
        <div className="kpi-hero" style={{ cursor: "pointer" }} onClick={() => navigate("/orders")}>
          <p className="kpi-hero-label">{t("ЗАКАЗЫ · СЕГОДНЯ", "BUYURTMALAR · BUGUN")}</p>
          <p className="kpi-hero-value" style={{ fontSize: "28px", marginTop: "8px" }}>{kpis.todayOrders}</p>
          {/* Оформили — одно, довезли — другое; второе директор раньше узнавал по звонку. */}
          <p style={{ fontSize: "12px", marginTop: "4px", color: kpis.deliveryPending > 0 ? "var(--color-warning-text)" : "var(--color-text-tertiary)" }}>
            {t("Довезено сегодня", "Bugun yetkazildi")} {kpis.deliveredToday} {t("из", "/")} {kpis.deliveredToday + kpis.deliveryPending}
          </p>
          {ordersDelta !== 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: "4px", marginTop: "8px" }}>
              {ordersDelta > 0 ? <TrendingUp size={14} color="var(--color-success-text)" /> : <TrendingDown size={14} color="var(--color-danger-text)" />}
              <span style={{ fontSize: "12px", fontWeight: 600, color: ordersDelta > 0 ? "var(--color-success-text)" : "var(--color-danger-text)" }}>{Math.abs(ordersDelta).toFixed(1)}%</span>
              <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)" }}>{t("к вчера", "kechaga nisbatan")}</span>
            </div>
          )}
          {miniBarOrders.length > 0 && (
            <div style={{ marginTop: "12px" }}>
              <MiniBarChart data={miniBarOrders} color="var(--color-primary-text)" />
            </div>
          )}
        </div>

        {/* Debt */}
        <CircularKpiCard
          label={t("ДОЛГ КЛИЕНТОВ", "MIJOZLAR QARZI")}
          value={fmt(kpis.customerDebt ?? 0, true)}
          icon={<Activity size={18} color="var(--color-warning-text)" />}
          delay={0.1}
          onClick={() => navigate("/reports?tab=debts")}
        />

        {/* Gross Margin */}
        {/* На телефоне карточка в два раза уже: кольцо не сжимается и при нехватке
            места уходит под число, а не за край карточки (прогон 390×844, 20.09.2026). */}
        {/* Маржу сервер отдаёт только директору; остальным плитки нет, а не «0 %». */}
        {!kpis.marginHidden && (
        <div className="kpi-hero" style={{ cursor: "pointer", display: "flex", alignItems: "center", flexWrap: "wrap", gap: "16px" }} onClick={() => navigate("/reports")}>
          <div style={{ flex: 1 }}>
              <p className="kpi-hero-label">{t("ВАЛОВАЯ ПРИБЫЛЬ", "SOF FOYDA")}</p>
            <p className="kpi-hero-value" style={{ fontSize: "28px", marginTop: "8px" }}>{kpis.grossMargin.toFixed(1)}%</p>
          </div>
          <div className="neo-progress-ring" style={{ width: "80px", height: "80px", flexShrink: 0 }}>
            <ProgressRing value={Math.max(0, Math.min(100, kpis.grossMargin))} color="var(--color-primary-text)" size={72} strokeWidth={6} label={`${kpis.grossMargin.toFixed(0)}%`} />
          </div>
        </div>
        )}
      </div>

      {/*
        Прогноз месячного плана — сразу под итогами дня: «сегодня продали» без
        «а к концу месяца дотянем?» отвечает на полвопроса. Нет ни одного
        плана — карточки нет совсем (PlanForecastCompact решает сам).
      */}
      <PlanForecastCompact />

      {/* Smart Alerts — каждая карточка ведёт туда, где на неё отвечают */}
      {alerts && alerts.length > 0 && (
        <div style={{ display: "flex", gap: "12px", overflowX: "auto", paddingBottom: "4px" }}>
          {alerts.slice(0, 4).map((alert, i) => {
            const target: Record<string, string> = {
              low_stock: "/warehouse", pending_orders: "/orders?status=new", plan_summary: "/supervisor/plans",
              high_debt: "/reports?tab=debts", expired_stock: "/warehouse?tab=expiry", expiring_stock: "/warehouse?tab=expiry",
            };
            const link = target[alert.type];
            const colors: Record<string, { bg: string; icon: string }> = {
              info: { bg: "var(--color-info-subtle)", icon: "var(--color-info, #5a8fad)" },
              warning: { bg: "var(--color-warning-subtle)", icon: "var(--color-warning)" },
              danger: { bg: "var(--color-danger-subtle)", icon: "var(--color-danger)" },
            };
            const c = colors[alert.severity] || colors.info;
            return (
              <div
                key={i}
                className="neo-card-sm"
                role={link ? "link" : undefined}
                tabIndex={link ? 0 : undefined}
                onClick={link ? () => navigate(link) : undefined}
                onKeyDown={link ? (e) => { if (e.key === "Enter") navigate(link); } : undefined}
                style={{ flex: "0 0 auto", minWidth: "240px", padding: "14px 16px", display: "flex", alignItems: "center", gap: "12px", borderLeft: `3px solid ${c.icon}`, cursor: link ? "pointer" : "default" }}
              >
                <div className="neo-btn-icon" style={{ width: "36px", height: "36px", color: c.icon }}>
                  {alert.severity === "danger" ? <AlertCircle size={16} /> : alert.severity === "warning" ? <TrendingDown size={16} /> : <TrendingUp size={16} />}
                </div>
                <div>
                  <p style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-text-primary, #2b2a28)", margin: 0 }}>{alert.title}</p>
                  <p style={{ fontSize: "11px", color: "var(--color-text-secondary, #5e5b54)", margin: "2px 0 0" }}>{alert.message}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Сгорит на складе — только директору и только когда есть что делать (ExpiryHomeCard решает сам). */}
      <ExpiryHomeCard variant="desk" />

      {/* Charts Row */}
      <div className="dashboard-charts-grid">
        {/* Sales Chart */}
        <div className="neo-card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px" }}>
            <div>
              <h2 style={{ fontFamily: "'Manrope', sans-serif", fontSize: "16px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", margin: 0 }}>
                {t("Динамика продаж", "Sotuvlar dinamikasi")}
              </h2>
              <p style={{ fontSize: "12px", color: "var(--color-text-tertiary, #6b6760)", margin: "3px 0 0" }}>
                {t("Выручка и количество заказов", "Tushum va buyurtmalar soni")}
              </p>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" }}>
              <div className="range-pills">
                {([{ key: "7d" as const, label: t("7д", "7 kun") }, { key: "30d" as const, label: t("30д", "30 kun") }, { key: "month" as const, label: t("Месяц", "Oy") }]).map(r => (
                  <button key={r.key} onClick={() => { setRange(r.key); setCustom(null); }} aria-pressed={!custom && range === r.key} className={`range-pill ${!custom && range === r.key ? "active" : ""}`}>{r.label}</button>
                ))}
              </div>
              <DateRangePicker
                from={shownRange.from}
                to={shownRange.to}
                max={today}
                onChange={(from, to) => setCustom({ from, to })}
                active={custom !== null}
                aria-label={t("Период", "Davr")}
                testId="home-range"
              />
            </div>
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="gRevenue" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gOrders" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-success)" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="var(--color-success)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="date" tick={{ fill: "var(--color-text-tertiary, #6b6760)", fontSize: 11, fontFamily: "'Manrope', sans-serif" }} axisLine={false} tickLine={false} dy={8} />
              <YAxis yAxisId="left" tick={{ fill: "var(--color-text-tertiary, #6b6760)", fontSize: 11, fontFamily: "'Manrope', sans-serif" }} axisLine={false} tickLine={false} tickFormatter={v => fmt(v, true)} dx={-4} />
              <YAxis yAxisId="right" orientation="right" tick={{ fill: "var(--color-text-tertiary, #6b6760)", fontSize: 11, fontFamily: "'Manrope', sans-serif" }} axisLine={false} tickLine={false} dx={4} />
              <Tooltip content={<ChartTooltip fmt={fmt} />} cursor={{ stroke: "var(--color-border, #d8d5cd)", strokeWidth: 1, strokeDasharray: "4 4" }} />
              <Area yAxisId="left" type="monotone" dataKey="revenue" stroke="var(--color-primary)" strokeWidth={2.5} fill="url(#gRevenue)" name={t("Выручка", "Tushum")} dot={false} activeDot={{ r: 5, fill: "var(--color-primary)", stroke: "#fff", strokeWidth: 2 }} />
              <Area yAxisId="right" type="monotone" dataKey="orders" stroke="var(--color-success)" strokeWidth={2.5} fill="url(#gOrders)" name={t("Заказы", "Buyurtmalar")} dot={false} activeDot={{ r: 5, fill: "var(--color-success)", stroke: "#fff", strokeWidth: 2 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Pie Chart — Status Breakdown */}
        <div className="neo-card" style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div style={{ marginBottom: "16px" }}>
            <h2 style={{ fontFamily: "'Manrope', sans-serif", fontSize: "16px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", margin: 0, display: "flex", alignItems: "center", gap: "8px" }}>
              <PieChart size={16} color="var(--color-primary-text)" />
              {t("Заказы в работе", "Ishdagi buyurtmalar")}
            </h2>
            {/* Без периода круг читался как «за всё время» — и был им. */}
            <p style={{ fontSize: "12px", color: "var(--color-text-tertiary)", margin: "4px 0 0" }}>
              {t("Открытые сейчас — без доставленных и отменённых", "Hozir ochiq — yetkazilgan va bekor qilinganlarsiz")}
            </p>
          </div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
            {/* Donut chart */}
            <div style={{ width: "180px", height: "180px", position: "relative" }}>
              <ResponsiveContainer width="100%" height="100%">
                <RePieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={55}
                    outerRadius={80}
                    paddingAngle={3}
                    dataKey="value"
                    animationBegin={0}
                    animationDuration={800}
                    strokeWidth={0}
                  >
                    {pieData.map((entry, index: number) => (
                      <Cell key={`cell-${index}`} fill={entry.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip cursor={false} content={<PieTooltip />} />
                </RePieChart>
              </ResponsiveContainer>
              {/* Center label */}
              <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", textAlign: "center", pointerEvents: "none" }}>
                <span style={{ fontSize: "28px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", lineHeight: 1 }}>{statusTotal}</span>
                <span style={{ fontSize: "11px", color: "var(--color-text-tertiary, #6b6760)", display: "block", marginTop: "2px" }}>{t("в работе", "ishda")}</span>
              </div>
            </div>
            {/* Legend */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 12px", marginTop: "20px", width: "100%" }}>
              {pieData.map((entry, i: number) => (
                <div key={i} style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", minWidth: 0 }} onClick={() => navigate(`/orders?status=${entry.status}`)}>
                  <span style={{ width: "10px", height: "10px", borderRadius: "3px", background: entry.color, boxShadow: "var(--shadow-xs)", flexShrink: 0 }} />
                  <span style={{ fontSize: "12px", color: "var(--color-text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.name}</span>
                  <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--color-text-primary)", marginLeft: "auto", flexShrink: 0 }}>{entry.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Orders */}
      <div className="neo-card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
          <div>
            <h2 style={{ fontFamily: "'Manrope', sans-serif", fontSize: "16px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", margin: 0, display: "flex", alignItems: "center", gap: "8px" }}>
              <ClipboardList size={16} color="var(--color-primary-text)" />
              {t("Последние заказы", "So'nggi buyurtmalar")}
            </h2>
            <p style={{ fontSize: "12px", color: "var(--color-text-tertiary, #6b6760)", margin: "3px 0 0" }}>
              {activity?.length ?? 0} {t("заказов", "buyurtmalar")}
            </p>
          </div>
          <button onClick={() => navigate("/orders")} className="neo-btn-icon">
            <ArrowRight size={16} />
          </button>
        </div>
        <div style={{ maxHeight: "320px", overflowY: "auto" }} className="premium-scrollbar">
          {!activity?.length ? (
            <div style={{ textAlign: "center", padding: "32px 0" }}>
              <div className="neo-btn-icon" style={{ width: "48px", height: "48px", margin: "0 auto 12px" }}>
                <ClipboardList size={20} style={{ color: "var(--color-text-tertiary, #6b6760)" }} />
              </div>
              <p style={{ fontSize: "13px", fontWeight: 500, color: "var(--color-text-secondary, #5e5b54)" }}>
                {t("Заказов пока нет", "Hali buyurtma yo'q")}
              </p>
            </div>
          ) : (
            activity.slice(0, 8).map((e) => (
              <div key={e.id} onClick={() => navigate(`/orders/${e.id}`)} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 8px", cursor: "pointer", borderRadius: "12px", transition: "all 0.15s", marginBottom: "2px" }}
                onMouseEnter={ev => { ev.currentTarget.style.background = "color-mix(in srgb, var(--color-primary) 4%, transparent)"; }}
                onMouseLeave={ev => { ev.currentTarget.style.background = "transparent"; }}
              >
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", flexShrink: 0, background: STATUS[e.status ?? "new"]?.dot ?? "var(--color-border, #d8d5cd)", boxShadow: "var(--shadow-xs)" }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontSize: "13px", fontWeight: 500, color: "var(--color-text-primary, #2b2a28)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.agentName}</p>
                  <p style={{ fontSize: "11px", color: "var(--color-text-tertiary, #6b6760)", margin: "2px 0 0" }}>#{e.orderNumber} · {e.createdAt ? format(new Date(e.createdAt), "HH:mm") : ""}</p>
                </div>
                <span style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary, #2b2a28)", flexShrink: 0 }}>{fmt(e.total, true)}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
