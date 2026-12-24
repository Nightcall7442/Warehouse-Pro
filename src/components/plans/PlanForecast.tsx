import { useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, CalendarClock, Target } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { RowCard } from "@/components/RowCard";
import { KpiIcon } from "@/components/KpiIcon";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { F, COLORS } from "@/components/users/types";
import { monthLabel } from "@/components/plans/month";
import {
  FORECAST_RULES, FORECAST_TONE_COLOR, forecastToneLabel, needPerDayText,
  type ForecastLine, type ForecastTone, type WorkDays,
} from "@contracts/plan-forecast";
import { formatPct } from "@/lib/format";

/*
  Прогноз выполнения месячного плана — три места, одна ручка
  (salesTarget.forecast) и одна формула (contracts/plan-forecast.ts):

    • главная директора — компактно: компания и «Кто не дотягивает»;
    • «Отчёты» → «Агенты» и «Планы» → «Нормы» — полностью, по каждому;
    • KPI — столбцом прогноза в таблице агентов (ForecastCell).

  Первые FORECAST_RULES.EARLY_WORKDAYS рабочих дня — без цвета и с подписью
  «рано судить»: темп двух дней, умноженный на двадцать шесть, — гадание.
*/

type Fmt = (n: number) => string;

/** Прогноз одной строкой: «41,2 млн · 96%» цветом тона, «рано судить» — серым. */
export function ForecastCell({ line, lang, fmt }: { line: ForecastLine; lang: string; fmt: Fmt }) {
  const color = FORECAST_TONE_COLOR[line.tone];
  return (
    <span className="inline-flex flex-col items-end" data-testid="forecast-cell" data-tone={line.tone}>
      <span className="font-data" style={{ fontWeight: 700, color: line.tone === "none" || line.tone === "early" ? COLORS.textPrimary : color, whiteSpace: "nowrap" }}>
        {fmt(line.forecast)}{line.forecastPct != null && ` · ${formatPct(line.forecastPct)}`}
      </span>
      {(line.tone === "early" || line.tone === "none") && (
        <span style={{ fontSize: 12, color }}>{forecastToneLabel(line.tone, lang)}</span>
      )}
    </span>
  );
}

function daysText(d: WorkDays, lang: string): string {
  return lang === "uz"
    ? `Ish kuni ${d.passed} / ${d.total}, qoldi ${d.left}`
    : `Рабочий день ${d.passed} из ${d.total}, осталось ${d.left}`;
}

/** Полоса «факт → прогноз» относительно плана. */
function PlanBar({ line }: { line: ForecastLine }) {
  if (line.plan == null) return null;
  const fact = Math.min(100, (line.fact / line.plan) * 100);
  const fc = Math.min(100, (line.forecast / line.plan) * 100);
  const color = line.tone === "early" ? "var(--color-primary)" : FORECAST_TONE_COLOR[line.tone];
  return (
    <div aria-hidden style={{ position: "relative", height: 8, borderRadius: 999, background: "var(--color-surface-light)", boxShadow: "var(--shadow-pressed)", overflow: "hidden" }}>
      <div style={{ position: "absolute", inset: 0, width: `${fc}%`, background: `color-mix(in srgb, ${color} 28%, transparent)` }} />
      <div style={{ position: "absolute", inset: 0, width: `${fact}%`, background: color, borderRadius: 999 }} />
    </div>
  );
}

/** `tight` — карточка на пол-экрана: четыре числа в ряд в неё не встают. */
function CompanyLine({ line, days, early, lang, fmt, tight }: { line: ForecastLine; days: WorkDays; early: boolean; lang: string; fmt: Fmt; tight?: boolean }) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  // Подпись над числом, а не перед ним: «Факт: 352,6 млн сум» на телефоне рвалось посередине суммы.
  const cells = [
    [t("Факт", "Fakt"), fmt(line.fact)],
    [t("План", "Reja"), line.plan != null ? fmt(line.plan) : "—"],
    [t("Прогноз", "Prognoz"), fmt(line.forecast)],
    [t("Нужно в день", "Kuniga kerak"), line.needPerDay ? fmt(line.needPerDay) : needPerDayText(line, lang, fmt)],
  ];
  const color = FORECAST_TONE_COLOR[line.tone];
  return (
    <div data-testid="forecast-company" data-tone={line.tone}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-data" style={{ fontFamily: F.display, fontSize: 26, fontWeight: 800, color: line.tone === "early" || line.tone === "none" ? COLORS.textPrimary : color, letterSpacing: "-0.03em" }}>
          {line.forecastPct != null ? formatPct(line.forecastPct) : fmt(line.forecast)}
        </span>
        <span style={{ fontSize: 12, fontWeight: 700, color }}>
          {forecastToneLabel(line.tone, lang)}
        </span>
      </div>
      <div style={{ margin: "10px 0 8px" }}><PlanBar line={line} /></div>
      <div className="report-cells" data-two={tight || undefined}>
        {cells.map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}
      </div>
      <p className="report-hint" style={{ marginTop: 10 }}>
        {daysText(days, lang)}
        {early && t(` · первые ${FORECAST_RULES.EARLY_WORKDAYS} рабочих дня — рано судить`, ` · birinchi ${FORECAST_RULES.EARLY_WORKDAYS} ish kuni — hukm qilishga erta`)}
      </p>
    </div>
  );
}

/** Главная директора: компания и «Кто не дотягивает». */
export function PlanForecastCompact({ to = "/reports?tab=agents" }: { to?: string }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const navigate = useNavigate();
  const q = trpc.salesTarget.forecast.useQuery(undefined, { retry: false });
  const f = q.data;
  if (q.isError || !f) return null;
  if (f.company.plan == null && f.agents.every(a => a.plan == null)) return null;
  const lagging = f.agents.filter(a => a.tone === "red" || a.tone === "yellow").slice(0, 5);
  const money = (n: number) => fmt(n, true);
  return (
    <section className="section-card" style={{ padding: 20 }} data-testid="forecast-compact">
      <div className="flex items-center justify-between gap-3" style={{ marginBottom: 12 }}>
        <div className="card-title">
          <KpiIcon icon={Target} color="amber" size={36} iconSize={17} />
          <h2>{t("Прогноз плана", "Reja prognozi")} · {monthLabel(f.month, lang).toLowerCase()}</h2>
        </div>
        <button type="button" onClick={() => navigate(to)} className="neo-btn tap" style={{ minHeight: 44, padding: "0 12px", gap: 6 }} aria-label={t("Все агенты", "Barcha agentlar")}>
          <ArrowRight size={15} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-10 gap-y-4">
      <CompanyLine line={f.company} days={f.days} early={f.early} lang={lang} fmt={money} tight />
      {f.early && (
        <p data-testid="forecast-early-note" style={{ fontSize: 13, color: COLORS.textSecondary, margin: 0, alignSelf: "center", lineHeight: 1.5 }}>
          {t(`Первые ${FORECAST_RULES.EARLY_WORKDAYS} рабочих дня месяца темп — это один-два дня продаж, умноженные на все рабочие дни. Кто не дотягивает — покажем с ${FORECAST_RULES.EARLY_WORKDAYS + 1}-го рабочего дня.`,
             `Oyning birinchi ${FORECAST_RULES.EARLY_WORKDAYS} ish kunida sur'at — bir-ikki kunlik savdo, barcha ish kunlariga ko'paytirilgan. Kim yetishmayotganini ${FORECAST_RULES.EARLY_WORKDAYS + 1}-ish kunidan ko'rsatamiz.`)}
        </p>
      )}
      {!f.early && (
        <div data-testid="forecast-lagging">
          <p className="group-label" style={{ margin: "0 0 4px" }}>
            {t("Кто не дотягивает", "Kim yetishmayapti")}
          </p>
          {lagging.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--color-success-text)", margin: 0 }}>{t("Все с планом идут на выполнение", "Rejali hammasi bajarish yo'lida")}</p>
          ) : lagging.map(a => (
            <div key={a.userId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5" style={{ padding: "7px 0", fontSize: 13 }} data-testid="forecast-lagging-row">
              <span className="min-w-0" style={{ color: COLORS.textPrimary, fontWeight: 600, overflowWrap: "anywhere" }}>{a.name}</span>
              <span className="font-data flex-shrink-0" style={{ color: FORECAST_TONE_COLOR[a.tone], fontWeight: 700 }}>
                {formatPct(a.forecastPct)} <span style={{ color: COLORS.textTertiary, fontWeight: 500 }}>· {t("нужно", "kerak")} {needPerDayText(a, lang, money)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      </div>
    </section>
  );
}

const TONE_FILTERS: ReadonlyArray<ForecastTone | "all"> = ["all", "red", "yellow", "green"];

/** Полностью: компания и каждый агент — «Отчёты» → «Агенты», «Планы» → «Нормы». */
export function PlanForecastCard() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const q = trpc.salesTarget.forecast.useQuery(undefined, { retry: false });
  const [tone, setTone] = useState<ForecastTone | "all">("all");
  if (q.isError) return <QueryErrorFallback onRetry={() => void q.refetch()} />;
  const f = q.data;
  if (!f) return <div className="rounded-3xl animate-pulse" style={{ height: 180, background: "var(--color-surface-light)" }} />;
  const rows = tone === "all" ? f.agents : f.agents.filter(a => a.tone === tone);
  const right = { textAlign: "right" as const };
  const short = (n: number) => fmt(n, true);
  // План начали не с этого месяца — дата видна: иначе «плана не меняли» неотличимо от «план поставили сейчас».
  const since = (a: (typeof rows)[number]) => a.planStart && a.planStart.slice(0, 7) !== f.month
    ? t(`план с ${a.planStart.split("-").reverse().join(".")}`, `reja ${a.planStart.split("-").reverse().join(".")} dan`) : null;
  const noPlan = t("нет плана", "reja yo'q");
  /** «план 2,6 млн» или просто «нет плана»: «план нет плана» — это не фраза. */
  const planNote = (a: (typeof rows)[number]) => a.plan != null ? `${t("план", "reja")} ${short(a.plan)}` : noPlan;
  return (
    <section className="section-card" data-testid="forecast-card">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={CalendarClock} color="amber" size={36} iconSize={17} />
          <h2>{t("Прогноз плана", "Reja prognozi")} · {monthLabel(f.month, lang).toLowerCase()}</h2>
        </div>
      </div>
      <div className="section-card-body">
        <CompanyLine line={f.company} days={f.days} early={f.early} lang={lang} fmt={phone ? short : fmt} />
        <details className="how-counted">
          <summary>{t("Как считается прогноз", "Prognoz qanday hisoblanadi")}</summary>
          {t("Прогноз = факт ÷ прошедшие рабочие дни × все рабочие дни месяца (выходной — воскресенье). Факт — выручка по доставленным заказам за вычетом возвратов, как в KPI. Зелёный — от 100% плана, жёлтый — 90–99%, красный — ниже 90%.",
             "Prognoz = fakt ÷ o'tgan ish kunlari × oydagi barcha ish kunlari (dam olish — yakshanba). Fakt — yetkazilgan buyurtmalar tushumi, qaytarishlarsiz, KPI dagidek. Yashil — rejaning 100% dan, sariq — 90–99%, qizil — 90% dan past.")}
        </details>
        {f.agents.length > 0 && !f.early && (
          <div role="radiogroup" aria-label={t("Цвет прогноза", "Prognoz rangi")} className="badge-row">
            {TONE_FILTERS.map(x => (
              <button key={x} type="button" role="radio" aria-checked={tone === x} data-on={tone === x || undefined} onClick={() => setTone(x)} className="pick-chip">
                {x === "all" ? t("Все", "Barchasi") : forecastToneLabel(x, lang)}
              </button>
            ))}
          </div>
        )}
        {f.agents.length > 0 && phone && (
          <div className="list-stack" style={{ marginTop: 12 }}>
            {rows.map(a => (
              <RowCard key={a.userId} testId="forecast-row" title={a.name} value={formatPct(a.forecastPct)} strip={FORECAST_TONE_COLOR[a.tone]}
                note={`${t("Факт", "Fakt")} ${short(a.fact)} · ${planNote(a)}`}>
                <span className="state-pill" data-plain="" style={{ "--pill": FORECAST_TONE_COLOR[a.tone] } as CSSProperties}>{t("прогноз", "prognoz")} {short(a.forecast)}</span>
                {a.needPerDay != null && <span className="state-pill" data-plain="">{t("нужно", "kerak")} {needPerDayText(a, lang, short)}</span>}
              </RowCard>
            ))}
          </div>
        )}
      </div>
      {f.agents.length > 0 && !phone && (
        <table className="orders-table" data-tight={tablet || undefined} data-testid="forecast-table">
          <thead><tr>
            <th style={{ textAlign: "left" }}>{t("Агент", "Agent")}</th>
            {!tablet && <th style={right}>{t("Факт", "Fakt")}</th>}
            {!tablet && <th style={right}>{t("План", "Reja")}</th>}
            <th style={right}>{t("Прогноз", "Prognoz")}</th>
            <th style={right}>{t("Нужно в день", "Kuniga kerak")}</th>
          </tr></thead>
          <tbody>
            {rows.map(a => (
              <tr key={a.userId} data-testid="forecast-row" data-tone={a.tone} style={{ cursor: "default" }}>
                <td data-col="shopName">
                  <b className="cell-name">{a.name}</b>
                  {tablet ? <span className="cell-sub">{t("факт", "fakt")} {short(a.fact)} · {planNote(a)}</span>
                    : since(a) && <span className="cell-sub">{since(a)}</span>}
                </td>
                {!tablet && <td className="cell-sum" style={right}>{fmt(a.fact)}</td>}
                {!tablet && <td className="cell-sum" style={right}>{a.plan != null ? fmt(a.plan) : noPlan}</td>}
                <td className="cell-sum" style={right}><ForecastCell line={a} lang={lang} fmt={tablet ? short : fmt} /></td>
                <td className="tabular-nums" style={{ ...right, whiteSpace: "nowrap" }}>{needPerDayText(a, lang, tablet ? short : fmt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
