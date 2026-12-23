import { FileDown, Printer } from "lucide-react";
import { bizToday } from "@/lib/business-time";
import { rangeText } from "@/lib/date-range";
import { ActionBar } from "@/components/ActionBar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { PageHead } from "@/components/PageHead";
import type { Lang } from "@/i18n";

export type Range = "7d" | "30d" | "90d" | "12m" | "ytd" | "custom";

const RANGES: Record<Exclude<Range, "custom">, { ru: string; uz: string }> = {
  "7d": { ru: "7 дней", uz: "7 kun" },
  "30d": { ru: "30 дней", uz: "30 kun" },
  "90d": { ru: "90 дней", uz: "90 kun" },
  "12m": { ru: "12 мес.", uz: "12 oy" },
  ytd: { ru: "Год", uz: "Yil" },
};

interface PnLPeriodSelectorProps {
  range: Range;
  onRangeChange: (range: Range) => void;
  /** Период, выбранный календарём. */
  onCustomRange: (from: string, to: string) => void;
  onExportExcel: () => void;
  onExportPDF: () => void;
  /** Пока цифр нет, выгружать нечего. */
  ready: boolean;
  from: string;
  to: string;
  t: (ru: string, uz: string) => string;
  lang: Lang;
}

/** Верх страницы — той же сеткой, что у «Отчётов»: имя, срок, выгрузки. */
export function PnLPeriodSelector({
  range, onRangeChange, onCustomRange, onExportExcel, onExportPDF, ready, from, to, t, lang,
}: PnLPeriodSelectorProps) {
  return (
    <div className="report-top" data-plain>
      <PageHead quiet title={t("Доходы и расходы", "Foyda va zarar")} subtitle={rangeText(from, to)} />
      <div className="report-period">
        <div role="group" aria-label={t("Период", "Davr")} className="range-pills">
          {(Object.keys(RANGES) as Exclude<Range, "custom">[]).map(r => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => onRangeChange(r)}
              className={"range-pill tap" + (range === r ? " active" : "")}>
              {RANGES[r][lang]}
            </button>
          ))}
        </div>
        {/* Календарь показывает тот период, что сейчас на экране: «30 дней»
            видны в нём полосой, и поправить можно от них. */}
        <DateRangePicker
          from={from}
          to={to}
          onChange={onCustomRange}
          max={bizToday()}
          active={range === "custom"}
          compact={range === "custom"}
          aria-label={t("Период", "Davr")}
          testId="pnl-calendar"
        />
      </div>
      <ActionBar actions={[
        { icon: FileDown, label: "Excel", onClick: onExportExcel, disabled: !ready },
        { icon: Printer, label: "PDF", onClick: onExportPDF, disabled: !ready,
          hint: t("Откроется окно печати. Чтобы получить файл, выберите принтер «Сохранить как PDF».", "Chop etish oynasi ochiladi. Fayl olish uchun «PDF sifatida saqlash» printerini tanlang.") },
      ]} />
    </div>
  );
}
