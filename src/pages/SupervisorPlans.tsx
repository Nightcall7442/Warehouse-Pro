import { useMemo, useState } from "react";
import { addDays } from "date-fns";
import { CalendarDays, CalendarRange, ChevronDown, Plus } from "lucide-react";
import { useLang } from "@/i18n";
import { trpc } from "@/providers/trpc";
import { errorText } from "@/lib/error-text";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { useIsMobile } from "@/hooks/use-mobile";
import { ActionBar } from "@/components/ActionBar";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionNotice } from "@/components/SectionNotice";
import { CreatePlanForm } from "@/components/plans/CreatePlanForm";
import { DateStep } from "@/components/plans/DateStep";
import { DayGroup, type DayPlan } from "@/components/plans/DayGroup";
import { GeoDay } from "@/components/plans/GeoDay";
import { MonthNorms } from "@/components/plans/MonthNorms";
import { MonthPlanner } from "@/components/plans/MonthPlanner";
import { ScheduleManager } from "@/components/plans/ScheduleManager";
import { VisitReports } from "@/components/plans/VisitReports";
import { currentMonth, monthLabel, shiftMonth } from "@/components/plans/month";
import { visitorOptions } from "@/components/plans/visitors";

// ── Главная страница планов супервайзера ──────────────────────────────────────
export default function SupervisorPlans() {
  const [date,        setDate]        = useState<Date>(() => bizNow());
  /*
    День, месяц и нормы — три взгляда на одно и то же, поэтому вкладки, а не
    три страницы: месяц расставляют и тут же смотрят, что вышло по дням, а
    норму ставят от числа расставленных визитов.
  */
  const [tab,         setTab]         = useState<"day" | "month" | "norms" | "reports">("day");
  const [month,       setMonth]       = useState(currentMonth);
  const [showForm,    setShowForm]    = useState(false);
  /*
    Чей день разобран прямо сейчас.

    Один за раз: разбор дня — это чтение всех координат человека за сутки, и
    раскрывать его сразу у десятка агентов значит десять таких запросов на
    открытие страницы.
  */
  const [geoAgent,    setGeoAgent]    = useState<number | null>(null);
  const [filterAgent, setFilterAgent] = useState(0);
  const phone                         = useIsMobile();
  const { lang }                      = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const dateStr = format(date, "yyyy-MM-dd");
  const isToday = dateStr === bizToday();

  const { data: agents } = trpc.agent.listVisitors.useQuery();
  const { data: plans, isLoading, error, refetch } = trpc.agent.getPlans.useQuery(
    { agentId: filterAgent || undefined, date: dateStr },
    { refetchInterval: 30_000 }
  );

  // Group plans by agent to show territories
  const groupedPlans = useMemo(() => {
    if (!plans) return [];
    const map = new Map<number, { agentName: string; agentId: number; shops: DayPlan[] }>();
    for (const p of plans) {
      const agentId = p.agentId ?? 0;
      if (!map.has(agentId)) map.set(agentId, { agentName: p.agentName ?? "—", agentId, shops: [] });
      map.get(agentId)!.shops.push(p);
    }
    return Array.from(map.values());
  }, [plans]);
  const utils = trpc.useUtils();

  const visited = plans?.filter(p => p.status === "visited").length ?? 0;
  const total   = plans?.length ?? 0;
  const pct     = total > 0 ? Math.round((visited / total) * 100) : 0;
  const progressColor = pct === 100 ? "success" : pct >= 60 ? "warning" : "primary";

  const createLabel = t("Создать план", "Reja yaratish");
  const weekday = format(date, "EEEE", { locale: dateLocale(lang) });
  const fullDate = format(date, "d MMMM yyyy", { locale: dateLocale(lang) });

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Планы визитов", "Tashrif rejalari")}
        actions={!phone && tab === "day" && (
          <ActionBar actions={[{ icon: Plus, label: createLabel, onClick: () => setShowForm(v => !v), primary: true, pressed: showForm }]} />
        )} />

      {/* Раздел и период — одной строкой: стрелки стоят на одном месте на всех вкладках. */}
      <div className="plan-top">
        <div className="tabs-strip">
          <div role="tablist" aria-label={t("Как планируем", "Qanday rejalashtiramiz")} className="range-pills" data-fill={phone || undefined}>
            {([
              ["day",   t("День", "Kun")],
              ["month", t("Месяц", "Oy")],
              ["norms", t("Нормы", "Normalar")],
              ["reports", t("Отчёты", "Hisobotlar")],
            ] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={"range-pill tap" + (tab === key ? " active" : "")}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {/* Месяц выбирается один на все месячные вкладки: норму ставят на тот же
            месяц, визиты которого только что расставили. */}
        {tab === "day"
          ? <DateStep unit="day" title={weekday} note={isToday ? `${fullDate} · ${t("сегодня", "bugun")}` : fullDate} onStep={by => setDate(d => addDays(d, by))} />
          : <DateStep unit="month" title={monthLabel(month, lang)} onStep={by => setMonth(m => shiftMonth(m, by))} />}
        {phone && tab === "day" && (
          <button type="button" className="neo-btn-primary tool-btn-cta" onClick={() => setShowForm(v => !v)} aria-pressed={showForm} aria-label={createLabel}>
            <Plus size={21} />
          </button>
        )}
      </div>

      {tab === "month" && <MonthPlanner month={month} lang={lang} />}
      {tab === "norms" && <MonthNorms   month={month} lang={lang} />}
      {/*
        Отчёты живут здесь же, а не отдельной страницей: план визита и отчёт о
        нём — две стороны одного, и месяц у них общий с соседними вкладками.
      */}
      {tab === "reports" && <VisitReports month={month} lang={lang} />}

      {tab === "day" && (<>
      <div className="day-bar">
        <PremiumSelect value={String(filterAgent)}
          onChange={v => setFilterAgent(Number(v))}
          aria-label={t("Сотрудник", "Xodim")}
          options={[{ value: "0", label: t("Все сотрудники", "Barcha xodimlar") }, ...visitorOptions(agents, lang)]}
          width={phone ? "100%" : "240px"} />
        {total > 0 && (
          <div className="day-progress">
            <span>{t("Посещено", "Tashrif")} <b>{visited}/{total}</b></span>
            <span className="meter" aria-hidden><span style={{ width: `${pct}%`, background: `var(--color-${progressColor})` }} /></span>
            <b style={{ color: `var(--color-${progressColor}-text)` }}>{pct}%</b>
          </div>
        )}
      </div>

      {showForm && (
        <CreatePlanForm
          date={dateStr}
          lang={lang}
          onDone={() => { setShowForm(false); utils.agent.getPlans.invalidate(); }}
        />
      )}

      {/*
        Расписание визитов — свёрнутым разделом, как долги на странице магазинов.

        Форма выше создаёт план на ОДИН день. Чтобы спланировать неделю, её
        приходилось открывать шесть раз подряд. Расписание задаётся один раз —
        магазин против дня недели — и разворачивается в планы на любой
        промежуток одной кнопкой.

        Всё это было написано и не подключено ни к одной странице.
      */}
      <details className="section-card schedule-panel" data-testid="schedule-panel">
        {/* Раздел раскрывается и сворачивается заголовком; стрелка и «Свернуть»
            говорят об этом — без них раздел выглядел окном, которое нельзя
            закрыть (владелец, 18.09.2026). */}
        <summary>
          <div className="card-title" style={{ flex: 1 }}>
            <KpiIcon icon={CalendarRange} color="blue" size={36} iconSize={17} />
            <div className="min-w-0">
              <h2>{t("Расписание визитов", "Tashrif jadvali")}</h2>
              <p>{t("Задать один раз и разворачивать в планы", "Bir marta belgilab, rejalarga yoyish")}</p>
            </div>
          </div>
          <span className="schedule-panel-toggle">
            <span className="schedule-panel-open-label">{t("Свернуть", "Yig'ish")}</span>
            <span className="schedule-panel-closed-label">{t("Открыть", "Ochish")}</span>
            <ChevronDown size={18} className="schedule-panel-chevron" />
          </span>
        </summary>
        <div className="section-card-body"><ScheduleManager lang={lang} /></div>
      </details>

      {isLoading ? [1, 2, 3].map(i => <div key={i} className="section-card animate-pulse" style={{ height: 150 }} />)
        : error && !plans ? (
          // Не «планов нет · создать первый»: сорок точек поставили бы второй раз.
          <div className="section-card"><SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} /></div>
        )
        : groupedPlans.length === 0 ? (
          <div className="empty-card">
            <CalendarDays size={30} strokeWidth={1.6} />
            <p>{t("На этот день планов нет", "Bu kun uchun reja yo'q")}</p>
            <button type="button" onClick={() => setShowForm(true)} className="tool-btn tool-btn-wide" data-tone="primary" style={{ marginTop: 8 }}>
              <Plus size={16} />{t("Создать первый план", "Birinchi reja yaratish")}
            </button>
          </div>
        )
        : groupedPlans.map(group => (
          <DayGroup key={`${group.agentId}-${dateStr}`} agentId={group.agentId} agentName={group.agentName} plans={group.shops} day={dateStr} lang={lang}
            geoOpen={geoAgent === group.agentId}
            onGeo={() => setGeoAgent(cur => cur === group.agentId ? null : group.agentId)}>
            {geoAgent === group.agentId && <GeoDay agentId={group.agentId} day={dateStr} lang={lang} />}
          </DayGroup>
        ))}
      </>)}
    </div>
  );
}
