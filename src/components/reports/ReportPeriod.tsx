import type { CSSProperties, ReactNode } from "react";
import { FileDown } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { ActionBar, type PageAction } from "@/components/ActionBar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { useReportPeriod, PRESET_DAYS } from "./report-period";
import { KpiFigure } from "./ReportKpiCards";

type T = (ru: string, uz: string) => string;

function PeriodControls({ period, t, testid }: { period: ReturnType<typeof useReportPeriod>; t: T; testid: string }) {
  const { from, to, today, setFrom, setTo, preset, presetOn } = period;
  const phone = useIsMobile();
  return (
    <div className="report-period">
      <div role="group" aria-label={t("Период", "Davr")} className="range-pills">
        {PRESET_DAYS.map(d => (
          <button key={d} type="button" onClick={() => preset(d)} aria-pressed={presetOn(d)}
            className={"range-pill tap" + (presetOn(d) ? " active" : "")}>
            {t(`${d} дн.`, `${d} kun`)}
          </button>
        ))}
      </div>
      <DateRangePicker
        from={from}
        to={to}
        max={today}
        onChange={(f, tt) => { setFrom(f); setTo(tt); }}
        active={!PRESET_DAYS.some(presetOn)}
        compact={phone}
        align={phone ? "end" : "start"}
        aria-label={t("Период", "Davr")}
        testId={`${testid}-range`}
      />
    </div>
  );
}

/**
 * Верх раздела со своим сроком: срок, отборы, выгрузка.
 *
 * На телефоне рядом с выгрузкой — и каталог всех файлов (hub): на большом
 * экране он стоит справа от ленты разделов, а здесь занимал бы строку один.
 */
export function ReportBar({ period, t, testid, excel, hub, children }: {
  period: ReturnType<typeof useReportPeriod>; t: T; testid: string;
  excel?: { onClick: () => void; disabled: boolean }; hub?: PageAction; children?: ReactNode;
}) {
  const phone = useIsMobile();
  return (
    <div className={phone ? "report-bar" : "tool-row report-bar"}>
      <PeriodControls period={period} t={t} testid={testid} />
      {children}
      <ActionBar actions={[excel && { icon: FileDown, label: "Excel", ...excel }, hub]} />
    </div>
  );
}

/** Переключатель из адреса: «товары / магазины / агенты», «по выручке / по прибыли». */
export function Segmented<T extends string>({ value, options, onChange, label, wide }: {
  value: T;
  options: ReadonlyArray<{ key: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
  /** На телефоне — во всю ширину, а не в половину. */
  wide?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="range-pills report-seg" data-wide={wide || undefined}>
      {options.map(o => (
        <button key={o.key} type="button" role="radio" aria-checked={value === o.key} onClick={() => onChange(o.key)}
          className={"range-pill tap" + (value === o.key ? " active" : "")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Плитка итога — та же, что в «Обзоре»: значок и подпись, под ними число. */
export function ReportTile({ label, value, sub, icon, tone, testid }: {
  label: string; value: string; sub?: ReactNode; icon: ReactNode; tone: string; testid?: string;
}) {
  return (
    <div className="kpi-hero kpi-box" data-testid={testid}>
      <div className="stat-head">
        <span className="icon-tile" style={{ "--tile": tone } as CSSProperties} aria-hidden>{icon}</span>
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value kpi-box-value"><KpiFigure text={value} /></div>
      {sub && <p className="stat-note" style={{ margin: 0 }}>{sub}</p>}
    </div>
  );
}

/** Ряд плиток и он же, пока данных нет. */
export function ReportTiles({ children, testid }: { children?: ReactNode; testid?: string }) {
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 md:gap-4" data-testid={testid}>
      {children ?? [0, 1, 2, 3].map(i => <div key={i} className="kpi-hero animate-pulse" style={{ height: 124, borderRadius: 22 }} />)}
    </div>
  );
}
