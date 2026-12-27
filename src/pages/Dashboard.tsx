import { memo, useCallback, useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "react-router";
import { getGreeting } from "@/lib/utils";
import { bizToday, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import {
  ClipboardList, TrendingUp, TrendingDown, Plus, AlertCircle, ArrowRight, PieChart, Banknote, ShoppingCart, Wallet, ChartLine,
} from "lucide-react";
import { Tooltip, ResponsiveContainer, PieChart as RePieChart, Pie, Cell } from "recharts";
import { ProgressRing } from "@/components/ProgressRing";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { Amount } from "@/components/Amount";
import { StatTile } from "@/components/StatTile";
import { SalesChart } from "@/components/home/SalesChart";
import { ShareBar, WeekBars } from "@/components/home/bars";
import { StatusBadge } from "@/components/orders/theme";
import { ExpiryHomeCard } from "@/components/warehouse/ExpiryHomeCard";
import { useExpiryHome, EXPIRY_ALERT_TYPES } from "@/components/warehouse/use-expiry-home";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
// Слово и цвет состояния — оттуда же, откуда их берёт экран заказов.
import { STATUS } from "@/components/orders/theme-tokens";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { useIsMobile } from "@/hooks/use-mobile";
import { OversightHome } from "@/components/phone/OversightHome";
import { CardDots } from "@/components/DashboardLayout";
import { compactNumber } from "@/lib/compact-number";
import { PlanForecastCompact } from "@/components/plans/PlanForecast";
import { DateRangePicker } from "@/components/DateRangePicker";
import { homeRangeDates } from "@/lib/date-range";

type Range = "7d" | "30d" | "month";


const CHART_COLORS = ["var(--color-primary)", "var(--color-success)", "var(--color-warning)", "var(--color-danger)", "#7a6db5", "#3a9a8a", "#c06080", "#c49530"];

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
  const trendsQ = trpc.dashboard.trends.useQuery(custom ? { range, ...custom } : { range });
  const trends = trendsQ.data;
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
  const statusQ = trpc.dashboard.statusBreakdown.useQuery();
  const activityQ = trpc.dashboard.activity.useQuery();
  const statusData = statusQ.data, activity = activityQ.data;
  const { data: allAlerts } = trpc.notification.smartAlerts.useQuery({ lang });
  // Возраст долга — тот же отчёт, что на телефоне: «36,6 млн» без «сколько просрочено» ничего не решает.
  const { data: aging } = trpc.shop.receivablesAging.useQuery(undefined, { retry: false });
  const overdue = aging ? aging.buckets.d31_60 + aging.buckets.d60plus : 0;
  // Карточка «Сгорит на складе» ниже говорит о сроках подробнее — подсказки о том же не дублируют её.
  const expiryCard = useExpiryHome() != null;
  const alerts = useMemo(() => (expiryCard ? allAlerts?.filter(a => !EXPIRY_ALERT_TYPES.has(a.type)) : allAlerts), [allAlerts, expiryCard]);

  const chartData = useMemo(() => trends?.map(tr => ({ date: format(new Date(tr.date), "dd.MM"), orders: Number(tr.orderCount), revenue: Number(tr.revenue) })), [trends]);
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
  const statusTotal = useMemo(() => statusData?.reduce((s: number, d) => s + Number(d.count), 0), [statusData]);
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
          {/* Три точки — подпись референса: одна на страницу, у заголовка. */}
          <div className="title-dots">
            <h1 style={{ fontFamily: "'Manrope', sans-serif", fontSize: "26px", fontWeight: 700, color: "var(--color-text-primary, #2b2a28)", letterSpacing: "-0.025em", margin: 0 }}>
              {t("Главная", "Bosh sahifa")}
            </h1>
            <CardDots />
          </div>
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
      <div className="stagger-children dashboard-kpi-grid" data-count={kpis.marginHidden ? 3 : 4}>
        <StatTile lead icon={Banknote} color="amber" label={t("Выручка сегодня", "Bugungi tushum")}
          value={<Amount value={kpis.todayRevenue} short />} delta={revenueDelta}
          note={<>{t("вчера", "kecha")} {fmt(kpis.yesterdayRevenue, true)}</>}
          side={miniBarRevenue.length > 0 && <WeekBars data={miniBarRevenue} color="var(--color-primary)" />}
          onClick={() => navigate("/reports")} />
        {/* Оформили — одно, довезли — другое; второе директор раньше узнавал по звонку. */}
        <StatTile icon={ShoppingCart} color="green" label={t("Заказы сегодня", "Bugungi buyurtmalar")}
          value={kpis.todayOrders} delta={ordersDelta}
          note={<>{t("довезено", "yetkazildi")} {kpis.deliveredToday} {t("из", "/")} {kpis.deliveredToday + kpis.deliveryPending}</>}
          noteTone={kpis.deliveryPending > 0 ? "warning" : undefined}
          side={miniBarOrders.length > 0 && <WeekBars data={miniBarOrders} color="var(--color-success)" />}
          onClick={() => navigate("/orders")} />
        <StatTile icon={Wallet} color="orange" label={t("Долг клиентов", "Mijozlar qarzi")}
          value={<Amount value={kpis.customerDebt ?? 0} short />}
          note={overdue > 0
            ? <>{t("старше месяца", "bir oydan eski")} <span className="whitespace-nowrap">{compactNumber(overdue, lang)}</span></>
            : aging ? `${aging.debtorCount} ${t("магазинов", "do'kon")}` : undefined}
          noteTone={overdue > 0 ? "danger" : undefined}
          side={aging && aging.totalDebt > 0 && <ShareBar parts={[
            { value: aging.buckets.d0_7 + aging.buckets.d8_30, color: "var(--kpi-orange)" },
            { value: overdue, color: "var(--color-danger)" },
          ]} />}
          onClick={() => navigate("/reports?tab=debts")} />
        {/* Маржу сервер отдаёт только директору; остальным плитки нет, а не «0 %». */}
        {!kpis.marginHidden && <StatTile icon={TrendingUp} color="blue" label={t("Валовая прибыль", "Yalpi foyda")}
          value={<>{kpis.grossMargin.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}<span style={{ fontSize: "0.6em", color: "var(--color-text-tertiary)" }}>%</span></>}
          note={t("от выручки", "tushumdan")}
          side={<ProgressRing value={Math.max(0, Math.min(100, kpis.grossMargin))} color="var(--kpi-blue)" size={52} strokeWidth={7} />}
          onClick={() => navigate("/reports")} />}
      </div>

      {/*
        Прогноз месячного плана — сразу под итогами дня: «сегодня продали» без
        «а к концу месяца дотянем?» отвечает на полвопроса. Нет ни одного
        плана — карточки нет совсем (PlanForecastCompact решает сам).
      */}
      <PlanForecastCompact />

      {/* Smart Alerts — каждая карточка ведёт туда, где на неё отвечают */}
      {alerts && alerts.length > 0 && (
        <div className="hint-grid">
          {alerts.slice(0, 4).map((alert, i) => {
            const target: Record<string, string> = {
              low_stock: "/warehouse", pending_orders: "/orders?status=new", plan_summary: "/supervisor/plans",
              high_debt: "/reports?tab=debts", expired_stock: "/warehouse?tab=expiry", expiring_stock: "/warehouse?tab=expiry",
            };
            const link = target[alert.type];
            const color: KpiColor = alert.severity === "danger" ? "red" : alert.severity === "warning" ? "orange" : "blue";
            // «Низкий остаток: Картофель» → сверху товар, снизу что с ним: иначе у четырёх карточек подряд видно одно и то же начало.
            const [kind, name] = alert.title.split(/:\s(.+)/);
            return (
              <div
                key={i}
                className="hint"
                role={link ? "link" : undefined}
                tabIndex={link ? 0 : undefined}
                onClick={link ? () => navigate(link) : undefined}
                onKeyDown={link ? (e) => { if (e.key === "Enter") navigate(link); } : undefined}
              >
                <KpiIcon icon={alert.severity === "danger" ? AlertCircle : alert.severity === "warning" ? TrendingDown : TrendingUp} color={color} size={38} iconSize={18} />
                <div className="min-w-0">
                  <p className="hint-title line-clamp-2">{name ?? kind}</p>
                  <p className="hint-text line-clamp-2">{name ? `${kind}. ` : ""}{alert.message}</p>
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
        <div className="neo-card neo-card-static" style={{ minWidth: 0 }}>
          <div className="flex items-start justify-between flex-wrap gap-x-4 gap-y-3" style={{ marginBottom: 18 }}>
            <div className="card-title">
              <KpiIcon icon={ChartLine} color="amber" size={40} iconSize={19} />
              <div>
                <h2>{t("Динамика продаж", "Sotuvlar dinamikasi")}</h2>
                <p>{t("Выручка и количество заказов", "Tushum va buyurtmalar soni")}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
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
          {trendsQ.isLoadingError
            ? <SectionNotice kind="error" message={errorText(trendsQ.error)} onRetry={() => void trendsQ.refetch()} />
            : <SalesChart data={chartData} />}
        </div>

        {/* Pie Chart — Status Breakdown */}
        <div className="neo-card neo-card-static ring-card" style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div className="card-title" style={{ marginBottom: 18 }}>
            <KpiIcon icon={PieChart} color="green" size={40} iconSize={19} />
            <div>
              <h2>{t("Заказы в работе", "Ishdagi buyurtmalar")}</h2>
              {/* Без периода круг читался как «за всё время» — и был им. */}
              <p>{t("Открытые сейчас, без доставленных", "Hozir ochiq, yetkazilganlarsiz")}</p>
            </div>
          </div>
          {statusQ.isLoadingError ? <SectionNotice kind="error" message={errorText(statusQ.error)} onRetry={() => void statusQ.refetch()} /> : (
          <div className="ring-body" style={{ flex: 1, justifyContent: "center" }}>
            {/* Donut chart */}
            <div style={{ width: 176, height: 176, position: "relative", flexShrink: 0 }}>
              <ResponsiveContainer width="100%" height="100%">
                <RePieChart>
                  <Pie data={pieData} cx="50%" cy="50%" innerRadius={62} outerRadius={86} paddingAngle={3} cornerRadius={5}
                    dataKey="value" animationBegin={0} animationDuration={800} strokeWidth={0}>
                    {pieData.map((entry, index: number) => (
                      <Cell key={`cell-${index}`} fill={entry.color} stroke="none" />
                    ))}
                  </Pie>
                  <Tooltip cursor={false} content={<PieTooltip />} />
                </RePieChart>
              </ResponsiveContainer>
              {/* Center label */}
              <div style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", textAlign: "center", pointerEvents: "none" }}>
                <span className="stat-value" style={{ display: "block", fontSize: 34 }}>{statusTotal ?? "…"}</span>
                <span style={{ fontSize: 12, color: "var(--color-text-tertiary)", display: "block", marginTop: 2 }}>{t("в работе", "ishda")}</span>
              </div>
            </div>
            {/* Legend */}
            <div className="ring-legend">
              {pieData.map((entry, i: number) => (
                <button type="button" key={i} className="ring-row" onClick={() => navigate(`/orders?status=${entry.status}`)}>
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: entry.color, flexShrink: 0 }} />
                  <span className="truncate">{entry.name}</span>
                  <b>{entry.value}</b>
                </button>
              ))}
            </div>
          </div>
          )}
        </div>
      </div>

      {/* Recent Orders */}
      <div className="neo-card neo-card-static">
        <div className="flex items-center justify-between gap-3" style={{ marginBottom: 12 }}>
          <div className="card-title">
            <KpiIcon icon={ClipboardList} color="purple" size={40} iconSize={19} />
            <div>
              <h2>{t("Последние заказы", "So'nggi buyurtmalar")}</h2>
              <p>{t("Нажмите, чтобы открыть заказ", "Ochish uchun bosing")}</p>
            </div>
          </div>
          <button onClick={() => navigate("/orders")} className="neo-btn" style={{ padding: "9px 14px" }}>
            {t("Все заказы", "Barchasi")} <ArrowRight size={15} />
          </button>
        </div>
        {activityQ.isLoadingError ? (
          <SectionNotice kind="error" message={errorText(activityQ.error)} onRetry={() => void activityQ.refetch()} />
        ) : !activity ? <div className="animate-pulse" style={{ height: 220, borderRadius: 16, background: "var(--color-surface-light)" }} /> : activity.length === 0 ? (
          <div style={{ textAlign: "center", padding: "32px 0" }}>
            <KpiIcon icon={ClipboardList} color="purple" size={48} iconSize={22} />
            <p style={{ fontSize: 13, fontWeight: 500, color: "var(--color-text-secondary)", marginTop: 12 }}>
              {t("Заказов пока нет", "Hali buyurtma yo'q")}
            </p>
          </div>
        ) : activity.slice(0, 8).map((e, i) => (
          <button type="button" key={e.id} onClick={() => navigate(`/orders/${e.id}`)} className="recent-order" style={{ borderTop: i ? "1px solid var(--color-border-subtle)" : "none" }}>
            <span className="min-w-0">
              <b className="truncate">{e.shopName ?? e.agentName ?? "—"}</b>
              <small className="truncate">{e.orderNumber}{e.createdAt ? ` · ${format(new Date(e.createdAt), "HH:mm")}` : ""}</small>
            </span>
            <span className="recent-order-agent truncate">{e.shopName ? e.agentName : ""}</span>
            <span><StatusBadge status={e.status ?? "new"} lang={lang} /></span>
            <span className="font-data" style={{ fontSize: 14, fontWeight: 700, textAlign: "right", whiteSpace: "nowrap" }}>{fmt(e.total)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
