import { useState } from "react";
import { useNavigate } from "react-router";
import { bizToday, format } from "@/lib/business-time";
import { AlertCircle, TrendingDown, TrendingUp, PieChart, MapPin, Calendar, ShoppingBag, User, Clipboard, Banknote, Wallet, ChartLine, ArrowUpRight, ArrowDownRight, Plus } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { plural } from "@/lib/plural";
import { Amount } from "@/components/Amount";
import { KpiIcon } from "@/components/KpiIcon";
import { StatTile } from "@/components/StatTile";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { compactNumber } from "@/lib/compact-number";
import { SalesChart } from "@/components/home/SalesChart";
import { WeekBars } from "@/components/home/bars";
import { ExpiryHomeCard } from "@/components/warehouse/ExpiryHomeCard";
import { useExpiryHome, EXPIRY_ALERT_TYPES } from "@/components/warehouse/use-expiry-home";
import {
  ListCard, ListRow, SectionHead, Tile, EmptyState, HomeGreeting, RowsSkeleton, Segmented, Donut,
} from "./kit";
import { CARD, orderTone, orderStatusWord } from "./tones";
import { PlanForecastCompact } from "@/components/plans/PlanForecast";
import { DateRangePicker } from "@/components/DateRangePicker";
import { homeRangeDates } from "@/lib/date-range";
import { formatPct } from "@/lib/format";

/*
  Главная надзорных ролей на телефоне — SupervisorHome мобилки v8
  (Warehouse-Pro-Mobile, app/(tabs)/index.tsx): сегодня → «Новый заказ» →
  подсказки → долги магазинов → динамика продаж → статусы заказов → быстрые
  действия → последние заказы.

  Владелец, 25.09.2026: «все сделай абсолютно». Настольная главная директора
  остаётся для большого экрана; на телефоне рисуется эта.

  Владелец, 25.12.2026: заказы с телефона берёт и директор. Здесь «Нового
  заказа» не было («это работа агента»), и дорога к нему шла через меню.

  Запросы те же, что у мобилки и у настольной главной: dashboard.trends /
  statusBreakdown / activity (директор и супервайзер), shop.receivablesAging,
  notification.smartAlerts. Сюда приходят только директор и супервайзер —
  /dashboard закрыт остальным (RoleGuard), оператору сервер эти отчёты не
  отдаёт.
*/
type Range = "7d" | "30d" | "month";

export function OversightHome() {
  const navigate = useNavigate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const [range, setRange] = useState<Range>("7d");
  // Свой период из календаря — важнее таблеток; null — работают таблетки.
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const today = bizToday();
  const shownRange = custom ?? homeRangeDates(range, today);

  const kpisQ = trpc.dashboard.kpis.useQuery();
  const trendsQ = trpc.dashboard.trends.useQuery(custom ? { range, ...custom } : { range });
  // Столбики под сегодняшней выручкой — всегда последняя неделя, а не хвост периода из календаря.
  const { data: lastWeek } = trpc.dashboard.trends.useQuery({ range: "7d" }, { enabled: custom !== null });
  const statusQ = trpc.dashboard.statusBreakdown.useQuery();
  const activityQ = trpc.dashboard.activity.useQuery();
  const kpis = kpisQ.data, trends = trendsQ.data, statusData = statusQ.data, activity = activityQ.data;
  /*
    Не ответило — разделов этих нет, а сверху сказано почему. Раньше без связи
    главная стояла с «0 сум», «Открытых заказов нет» и «Заказов пока нет» —
    директор читал это как новость.
  */
  const failed = [kpisQ, trendsQ, statusQ, activityQ].filter(q => q.isLoadingError);
  const { data: allAlerts } = trpc.notification.smartAlerts.useQuery({ lang });
  // О сроках говорит карточка «Сгорит на складе» — подсказка о том же лишняя.
  const expiryCard = useExpiryHome() != null;
  const alerts = expiryCard ? allAlerts?.filter(a => !EXPIRY_ALERT_TYPES.has(a.type)) : allAlerts;
  const { data: aging } = trpc.shop.receivablesAging.useQuery(undefined, { retry: false });

  const chartData = trends?.map(r => ({ date: format(new Date(r.date), "dd.MM"), orders: Number(r.orderCount), revenue: Number(r.revenue) }));
  const week = ((custom ? lastWeek : trends) ?? []).slice(-7).map(r => Number(r.revenue));
  // Сегодня против вчера; пока вчера пусто, стрелки нет (то же правило у настольной главной).
  const revenueDelta = kpis && kpis.yesterdayRevenue > 0 ? Math.round(((kpis.todayRevenue - kpis.yesterdayRevenue) / kpis.yesterdayRevenue) * 1000) / 10 : 0;
  const segments = (statusData ?? []).map(s => ({ status: s.status, value: Number(s.count), color: orderTone(s.status).dot }));
  const statusTotal = segments.reduce((a, s) => a + s.value, 0);
  const overdue = aging ? aging.buckets.d31_60 + aging.buckets.d60plus : 0;

  return (
    <div className="space-y-4 animate-fade-up" data-testid="oversight-home">
      <HomeGreeting title={t("Главная", "Bosh sahifa")} />

      {failed.length > 0 && (
        <div style={{ ...CARD, borderRadius: 24 }}>
          <SectionNotice kind="error" message={errorText(failed[0].error)} onRetry={() => failed.forEach(q => void q.refetch())} />
        </div>
      )}

      {/* ── Сегодня: с этой цифры директор начинает день — раньше её на телефоне не было ── */}
      {kpis && (
        <section className="stat stat-lead" data-testid="oversight-today">
          <button type="button" onClick={() => navigate("/reports")} className="text-left w-full">
            <span className="stat-head">
              <KpiIcon icon={Banknote} color="amber" size={40} iconSize={19} />
              <span className="stat-label">{t("Выручка сегодня", "Bugungi tushum")}</span>
              {revenueDelta !== 0 && (
                <span className={`delta ${revenueDelta > 0 ? "delta-up" : "delta-down"}`}>
                  {revenueDelta > 0 ? <ArrowUpRight size={12} strokeWidth={2.5} /> : <ArrowDownRight size={12} strokeWidth={2.5} />}
                  {formatPct(Math.abs(revenueDelta))}
                </span>
              )}
            </span>
            <span className="stat-body" style={{ marginTop: 14 }}>
              <span className="block" style={{ minWidth: 0 }}>
                <span className="stat-value block" style={{ fontSize: 36 }}><Amount value={kpis.todayRevenue} short unitSize="0.45em" /></span>
                <span className="stat-note block">{t("вчера", "kecha")} {fmt(kpis.yesterdayRevenue, true)}</span>
              </span>
              <span className="stat-side"><WeekBars data={week} color="var(--color-primary)" height={50} /></span>
            </span>
          </button>
          <div className="stat-row">
            {([
              [t("Заказы", "Buyurtmalar"), kpis.todayOrders, "/orders"],
              [t("Доставлено", "Yetkazildi"), <>{kpis.deliveredToday}<small> {t("из", "/")} {kpis.deliveredToday + kpis.deliveryPending}</small></>, "/orders?status=shipped"],
              // Маржу сервер отдаёт только директору; остальным её нет, а не «0 %».
              ...(kpis.marginHidden ? [] : [[t("Прибыль", "Foyda"), <>{kpis.grossMargin.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}<small>%</small></>, "/reports"] as const]),
            ] as const).map(([label, value, to]) => (
              <button key={label} type="button" onClick={() => navigate(to)}>
                <span>{label}</span>
                <b>{value}</b>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Мастер, а не окно быстрого заказа с «Заказов»: он свёрстан под телефон и спрашивает, кому засчитать продажу. */}
      <button type="button" className="home-order" onClick={() => navigate("/orders/new")} data-testid="oversight-new-order">
        <Plus size={22} strokeWidth={2.2} />
        {t("Новый заказ", "Yangi buyurtma")}
      </button>

      {/* ── Подсказки: лента вбок; сверху — о чём речь, снизу — что случилось ── */}
      {alerts && alerts.length > 0 && (
        <div className="flex gap-3 overflow-x-auto -mx-5 px-5 pb-1" style={{ scrollbarWidth: "none" }}>
          {alerts.slice(0, 4).map((a, i) => {
            const Icon = a.severity === "danger" ? AlertCircle : a.severity === "warning" ? TrendingDown : TrendingUp;
            const [kind, name] = a.title.split(/:\s(.+)/);
            return (
              <div key={i} className="hint flex-shrink-0" style={{ width: 264 }}>
                <KpiIcon icon={Icon} color={a.severity === "danger" ? "red" : a.severity === "warning" ? "orange" : "blue"} size={38} iconSize={18} />
                <div className="min-w-0">
                  <p className="hint-title line-clamp-2">{name ?? kind}</p>
                  <p className="hint-text line-clamp-2">{name ? `${kind}. ` : ""}{a.message}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Прогноз плана: кто не дотягивает — тоже «что делать сегодня» ── */}
      <PlanForecastCompact />

      {/* ── Долги магазинов и сгорающий товар — выше графиков: это «что делать сегодня» ── */}
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {aging && aging.totalDebt > 0 && (
          <StatTile icon={Wallet} color="orange" label={t("Долги магазинов", "Do'konlar qarzi")} testId="oversight-debts"
            value={<Amount value={aging.totalDebt} short />}
            note={<>
              {aging.debtorCount} {lang === "uz" ? "do'kon" : plural(aging.debtorCount, "магазин", "магазина", "магазинов")}
              {overdue > 0 && <span className="block" style={{ color: "var(--color-danger-text)" }}>{t("старше месяца", "bir oydan eski")} <span className="whitespace-nowrap">{compactNumber(overdue, lang)}</span></span>}
            </>}
            onClick={() => navigate("/reports?tab=debts")} />
        )}
        {/* Сгорит на складе — директору, когда есть что делать. */}
        <ExpiryHomeCard variant="phone" />
      </div>

      {/* ── Динамика продаж ── */}
      {!trendsQ.isLoadingError && <section style={{ ...CARD, borderRadius: 24, padding: 18 }}>
        <div className="card-title" style={{ marginBottom: 14 }}>
          <KpiIcon icon={ChartLine} color="amber" size={40} iconSize={19} />
          <div>
            <h2>{t("Динамика продаж", "Sotuvlar dinamikasi")}</h2>
            <p>{t("Выручка и заказы", "Tushum va buyurtmalar")}</p>
          </div>
        </div>
        <div className="flex items-center gap-2" style={{ marginBottom: 16 }}>
          <Segmented<Range>
            value={custom ? null : range}
            onChange={r => { setRange(r); setCustom(null); }}
            options={[{ key: "7d", label: t("7д", "7 k") }, { key: "30d", label: t("30д", "30 k") }, { key: "month", label: t("Месяц", "Oy") }]}
          />
          <span className="flex-1" />
          <DateRangePicker
            from={shownRange.from}
            to={shownRange.to}
            max={today}
            onChange={(from, to) => setCustom({ from, to })}
            active={custom !== null}
            compact
            aria-label={t("Период", "Davr")}
            testId="home-range"
          />
        </div>
        <SalesChart phone data={chartData} />
      </section>}

      {/* ── Статусы заказов (только открытые) ── */}
      {!statusQ.isLoadingError && <section style={{ ...CARD, borderRadius: 24, padding: 18 }}>
        <div className="card-title" style={{ marginBottom: 14 }}>
          <KpiIcon icon={PieChart} color="green" size={40} iconSize={19} />
          <div>
            <h2>{t("Статусы заказов", "Buyurtma holatlari")}</h2>
            <p>{t("Нажмите на строку, чтобы открыть", "Ochish uchun qatorni bosing")}</p>
          </div>
        </div>
        {!statusData ? <RowsSkeleton rows={2} /> : <div className="flex items-center gap-3">
          <Donut segments={segments} size={128} stroke={18} center={String(statusTotal)} sub={t("в работе", "ishda")} />
          <div className="ring-legend min-w-0">
            {segments.length === 0 && <p style={{ fontSize: 13, color: "var(--color-text-tertiary)", margin: 0 }}>{t("Открытых заказов нет", "Ochiq buyurtma yo'q")}</p>}
            {segments.map(s => (
              <button type="button" key={s.status} className="ring-row" onClick={() => navigate(`/orders?status=${s.status}`)}>
                <span className="flex-shrink-0" style={{ width: 10, height: 10, borderRadius: 3, background: s.color }} />
                <span className="truncate">{orderStatusWord(s.status, lang)}</span>
                <b>{s.value}</b>
              </button>
            ))}
          </div>
        </div>}
      </section>}

      {/* ── Быстрые действия. Главное действие экрана — «Новый заказ» выше, оно одно ── */}
      <div className="space-y-3">
        <div className="flex gap-3">
          <Tile big icon={MapPin} label={t("Трекинг", "Kuzatuv")} tint="var(--color-success-text)" onClick={() => navigate("/supervisor")} />
          <Tile big icon={Calendar} label={t("Планы", "Rejalar")} tint="var(--color-primary-text)" onClick={() => navigate("/supervisor/plans")} />
        </div>
        <div className="flex gap-3">
          <Tile icon={ShoppingBag} label={t("Магазины", "Do'konlar")} tint="var(--color-primary-text)" onClick={() => navigate("/shops")} />
          <Tile icon={User} label={t("Профиль", "Profil")} tint="var(--color-info-text)" onClick={() => navigate("/settings")} />
        </div>
      </div>

      {/* ── Последние заказы ── */}
      {!activityQ.isLoadingError && <section>
        <SectionHead
          icon={Clipboard}
          title={t("Последние заказы", "So'nggi buyurtmalar")}
          aside={activity && <span className="flex-shrink-0" style={{ fontSize: 12, fontWeight: 500, color: "var(--color-text-tertiary)" }}>{activity.length} {t("заказов", "ta buyurtma")}</span>}
        />
        <ListCard>
          {!activity ? <RowsSkeleton rows={3} /> : activity.length === 0 ? (
            <EmptyState icon={Clipboard} title={t("Заказов пока нет", "Hali buyurtma yo'q")} />
          ) : activity.slice(0, 10).map((o, i) => (
            <ListRow key={o.id} first={i === 0} onClick={() => navigate(`/orders/${o.id}`)}>
              <div className="flex-1 min-w-0">
                <p className="line-clamp-2" style={{ fontSize: 14.5, fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere", color: "var(--color-text-primary)", margin: 0 }}>{o.shopName ?? o.agentName ?? "—"}</p>
                {/* Время — сразу за номером: в конце строки его съедало имя агента. */}
                <p className="line-clamp-2" style={{ fontSize: 12.5, lineHeight: 1.4, color: "var(--color-text-tertiary)", margin: "2px 0 0" }}>
                  {o.orderNumber}{o.createdAt ? ` · ${format(new Date(o.createdAt), "HH:mm")}` : ""}{o.shopName && o.agentName ? ` · ${o.agentName}` : ""}
                </p>
              </div>
              <div className="flex-shrink-0 text-right">
                <p className="font-data" style={{ fontSize: 14.5, fontWeight: 700, color: "var(--color-text-primary)", margin: 0 }}>{fmt(o.total)}</p>
                <p className="flex items-center justify-end gap-1.5" style={{ fontSize: 12, fontWeight: 600, color: orderTone(o.status).text, margin: "2px 0 0" }}>
                  <span className="rounded-full" style={{ width: 6, height: 6, background: orderTone(o.status).dot }} />{orderStatusWord(o.status, lang)}
                </p>
              </div>
            </ListRow>
          ))}
        </ListCard>
      </section>}
    </div>
  );
}
