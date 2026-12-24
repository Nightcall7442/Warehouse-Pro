import { useState, useMemo } from "react";
import { useLang } from "@/i18n";
import { trpc } from "@/providers/trpc";
import { addDays, subDays } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionNotice } from "@/components/SectionNotice";
import { CreatePlanForm } from "@/components/plans/CreatePlanForm";
import { DayGroup, type DayPlan } from "@/components/plans/DayGroup";
import { visitorOptions } from "@/components/plans/visitors";
import { ScheduleManager } from "@/components/plans/ScheduleManager";
import { MonthPlanner } from "@/components/plans/MonthPlanner";
import { currentMonth, monthLabel, shiftMonth } from "@/components/plans/month";
import { MonthNorms } from "@/components/plans/MonthNorms";
import { VisitReports } from "@/components/plans/VisitReports";
import { GeoDay } from "@/components/plans/GeoDay";
import { errorText } from "@/lib/error-text";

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
  const utils      = trpc.useUtils();

  const visited = plans?.filter(p => p.status === "visited").length ?? 0;
  const total   = plans?.length ?? 0;
  const pct     = total > 0 ? Math.round((visited / total) * 100) : 0;
  const progressColor = pct === 100 ? "var(--color-success)" : pct >= 60 ? "var(--color-warning)" : "var(--color-primary)";

  return (
    <div className="space-y-4 animate-fade-up">
      {/* Заголовок */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <div className="hidden md:flex" style={{ gap: "6px", marginBottom: "12px" }}>
            <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-pink, #c06080)", boxShadow: "var(--shadow-xs)" }} />
            <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-orange, #c49530)", boxShadow: "var(--shadow-xs)" }} />
            <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-teal, #3a9a8a)", boxShadow: "var(--shadow-xs)" }} />
          </div>
          {/* На телефоне «Планы» уже пишет шапка приложения — второй раз не повторяем. */}
          <h1 className="hidden md:block font-display text-2xl font-bold text-primary tracking-tight">
            {t("Планы визитов", "Tashrif rejalari")}
          </h1>
          {isToday && tab === "day" && (
            <p className="text-xs mt-0.5" style={{ color: "var(--color-primary-text)" }}>
              {t("Сегодня", "Bugun")}
            </p>
          )}
        </div>
        {tab === "day" && (
          <button onClick={() => setShowForm(v => !v)} className="neo-btn-primary flex items-center gap-2">
            <Plus size={16} />
            <span className="hidden sm:inline">{t("Создать план", "Reja yaratish")}</span>
          </button>
        )}
      </div>

      <div role="tablist" aria-label={t("Как планируем", "Qanday rejalashtiramiz")} className="range-pills">
        {([
          ["day",   t("День", "Kun")],
          ["month", t("Месяц", "Oy")],
          ["norms", t("Нормы", "Normalar")],
          ["reports", t("Отчёты", "Hisobotlar")],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={"range-pill tap" + (tab === key ? " active" : "")}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Месяц выбирается один на обе месячные вкладки: норму ставят на тот же
          месяц, визиты которого только что расставили. */}
      {tab !== "day" && (
        <div className="flex items-center gap-3">
          <button onClick={() => setMonth(m => shiftMonth(m, -1))}
            aria-label={t("Прошлый месяц", "O'tgan oy")}
            className="neo-btn-icon flex-shrink-0">
            <ChevronLeft size={18} />
          </button>
          <div className="flex-1 panel p-3 text-center">
            <p className="font-semibold text-primary">{monthLabel(month, lang)}</p>
            <p className="font-label text-[11px] tracking-wider mt-0.5" style={{ color: "var(--color-text-tertiary, #6b6760)" }}>
              {tab === "month" ? t("Визиты на месяц", "Oylik tashriflar")
                : tab === "norms" ? t("Нормы на месяц", "Oylik normalar")
                : t("Что привезли с визитов", "Tashrifdan nima keldi")}
            </p>
          </div>
          <button onClick={() => setMonth(m => shiftMonth(m, 1))}
            aria-label={t("Следующий месяц", "Keyingi oy")}
            className="neo-btn-icon flex-shrink-0">
            <ChevronRight size={18} />
          </button>
        </div>
      )}

      {tab === "month" && <MonthPlanner month={month} lang={lang} />}
      {tab === "norms" && <MonthNorms   month={month} lang={lang} />}
      {/*
        Отчёты живут здесь же, а не отдельной страницей: план визита и отчёт о
        нём — две стороны одного, и месяц у них общий с соседними вкладками.
      */}
      {tab === "reports" && <VisitReports month={month} lang={lang} />}

      {tab === "day" && (<>
      {/* Навигация по дате */}
      <div className="flex items-center gap-3">
        <button onClick={() => setDate(d => subDays(d, 1))} aria-label={t("Предыдущий день", "Oldingi kun")}
          className="neo-btn-icon flex-shrink-0">
          <ChevronLeft size={18} />
        </button>
        <div className="flex-1 panel p-3 text-center">
          <p className="font-semibold text-primary first-upper">
            {format(date, "EEEE", { locale: dateLocale(lang) })}
          </p>
          <p className="font-label text-[11px] tracking-wider mt-0.5" style={{ color: "var(--color-text-tertiary, #6b6760)" }}>
            {format(date, "d MMMM yyyy", { locale: dateLocale(lang) })}
          </p>
        </div>
        <button onClick={() => setDate(d => addDays(d, 1))} aria-label={t("Следующий день", "Keyingi kun")}
          className="neo-btn-icon flex-shrink-0">
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Фильтр + прогресс */}
      <div className="flex items-center gap-3 flex-wrap">
        <PremiumSelect value={String(filterAgent)}
          onChange={v => setFilterAgent(Number(v))}
          options={[{value:"0",label:t("Все сотрудники", "Barcha xodimlar")},...visitorOptions(agents, lang)]}
          width="200px" />

        {total > 0 && (
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-sm font-data" style={{ color: "var(--color-text-secondary, #5e5b54)" }}>
              {visited}/{total}
            </span>
            <div className="w-28 h-2 rounded-full overflow-hidden" style={{ background: "var(--color-surface-light, #f6f4f0)" }}>
              <div className="h-full rounded-full transition-all duration-500"
                style={{ width: `${pct}%`, background: progressColor }} />
            </div>
            <span className="font-data text-sm font-semibold" style={{ color: progressColor }}>
              {pct}%
            </span>
          </div>
        )}
      </div>

      {/* Форма */}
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
      <details className="neo-card schedule-panel" style={{ padding: "0" }} data-testid="schedule-panel">
        {/* Раздел раскрывается и сворачивается заголовком; стрелка и «Свернуть»
            говорят об этом — без них раздел выглядел окном, которое нельзя
            закрыть (владелец, 18.09.2026). */}
        <summary style={{
          cursor: "pointer", padding: "16px 20px", fontSize: "14px", fontWeight: 600,
          color: "var(--color-text-primary)", listStyle: "none",
          display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px",
        }}>
          <span>{t("Расписание визитов — задать один раз и разворачивать в планы",
             "Tashrif jadvali — bir marta belgilab, rejalarga yoyish")}</span>
          <span className="schedule-panel-toggle" style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 500, color: "var(--color-text-secondary)", flexShrink: 0 }}>
            <span className="schedule-panel-open-label">{t("Свернуть", "Yig'ish")}</span>
            <span className="schedule-panel-closed-label">{t("Открыть", "Ochish")}</span>
            <ChevronDown size={16} className="schedule-panel-chevron" />
          </span>
        </summary>
        <div style={{ padding: "0 20px 20px" }}>
          <ScheduleManager lang={lang} />
        </div>
      </details>

      {/* Территории агентов */}
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        {isLoading
          ? Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="neo-card" style={{ padding: "20px" }}>
                <div className="h-5 w-32 bg-surface-light animate-pulse rounded mb-3" />
                <div className="h-4 w-48 bg-surface-light animate-pulse rounded" />
              </div>
            ))
          : error && !plans
          // Не «планов нет · создать первый»: сорок точек поставили бы второй раз.
          ? <div className="neo-card neo-card-static"><SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} /></div>
          : groupedPlans.length === 0
          ? (
            <div className="neo-card" style={{ padding: "48px", textAlign: "center" }}>
              <Calendar size={32} style={{ margin: "0 auto 8px", opacity: 0.2, color: "var(--color-text-tertiary)" }} />
              <p style={{ color: "var(--color-text-secondary)", fontSize: "13px" }}>
                {t("На этот день планов нет", "Bu kun uchun reja yo'q")}
              </p>
              <button onClick={() => setShowForm(true)}
                style={{ color: "var(--color-primary)", background: "none", border: "none", cursor: "pointer", marginTop: "8px", fontSize: "13px", fontWeight: 500 }}>
                {t("Создать первый план →", "Birinchi reja yaratish →")}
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
      </div>
      </>)}
    </div>
  );
}
