import type { CSSProperties, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { colorMix } from "@/lib/color-mix";
import { KpiFigure } from "@/components/reports/ReportKpiCards";
import { COLORS } from "./styles";
import { formatPct } from "@/lib/format";

interface KpiCardProps {
  label: string;
  value: string;
  /** Изменение к прошлому периоду, %. null — сравнивать не с чем. */
  delta: number | null;
  /** Значение прошлого периода, уже отформатированное. */
  prev?: string | null;
  icon: ReactNode;
  /** Опознавательный оттенок метрики — переменная темы. */
  accent: string;
  /**
   * Рост этого показателя — хорошо?
   *
   * У выручки да, у себестоимости и расходов нет. Без этого поля стрелка
   * красилась по знаку числа, и «Себестоимость +38%» выходила зелёной —
   * страница поздравляла директора с тем, что деньги утекают быстрее.
   */
  higherIsBetter: boolean;
  /** Подпись «не с чем сравнивать» — на языке страницы. */
  noBaseLabel: string;
  prevLabel: string;
}

export function KpiCard({ label, value, delta, prev, icon, accent, higherIsBetter, noBaseLabel, prevLabel }: KpiCardProps) {
  const dir = Math.sign(delta ?? 0);
  const ink = dir === 0 ? COLORS.textTertiary : dir > 0 === higherIsBetter ? "var(--color-success-text)" : "var(--color-danger-text)";
  const Arrow = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;

  return (
    <div className="kpi-hero kpi-box">
      <div className="stat-head">
        <div className="icon-tile" style={{ "--tile": accent } as CSSProperties}>{icon}</div>
        <span className="stat-label kpi-box-label">{label}</span>
      </div>
      <div className="stat-value kpi-box-value"><KpiFigure text={value} /></div>
      <div className="pnl-change">
        {/* «Не изменилось» и «сравнивать не с чем» для директора — разные вещи,
            поэтому пустое место здесь не годится. */}
        {delta === null ? <span>{noBaseLabel}</span> : (
          <b style={{ color: ink, background: colorMix(ink, 12) }}>
            <Arrow size={13} aria-hidden />
            {formatPct(delta, { signed: true })}
          </b>
        )}
        {prev && <span>{prevLabel} {prev}</span>}
      </div>
    </div>
  );
}
