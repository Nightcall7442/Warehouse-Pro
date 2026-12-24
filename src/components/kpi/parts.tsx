import type { ReactNode } from "react";

/** Малый показатель внутри карточки раздела: подпись, число, пояснение. */
export function MiniStat({ label, value, note, tone }: {
  label: ReactNode; value: ReactNode; note?: ReactNode; tone?: "danger" | "warning" | "success";
}) {
  return (
    <div className="mini-stat">
      <span>{label}</span>
      <b style={tone && { color: `var(--color-${tone}-text)` }}>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

/**
 * Строка расчёта денег: за что, как посчитано и сколько.
 *
 * Формула стоит под названием, а не рядом с суммой: «128 450 000 × 3% =
 * 3 853 500» одной строкой на телефоне не помещалось и рвалось посередине числа.
 */
export function PayRow({ label, note, value, tone, total, testId }: {
  label: ReactNode; note?: ReactNode; value: ReactNode; tone?: "danger" | "muted"; total?: boolean; testId?: string;
}) {
  return (
    <div className="pay-row" data-total={total || undefined} data-tone={tone} data-testid={testId}>
      <span className="min-w-0">{label}{note && <small>{note}</small>}</span>
      <b>{value}</b>
    </div>
  );
}

/** Полоса доли с подписью и весом. */
export function ScoreBar({ label, value, weight, color }: { label: string; value: number; weight: number; color: string }) {
  return (
    <div>
      <div className="score-line">
        <span>{label} <small>{weight}%</small></span>
        <b>{value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%</b>
      </div>
      <div className="meter"><span style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} /></div>
    </div>
  );
}

/** Крутящийся круг, пока раздел считается. */
export function Waiting() {
  return (
    <div className="flex items-center justify-center py-10" role="status">
      <div className="w-7 h-7 rounded-full border-2 border-[var(--color-border)] border-t-[var(--color-primary)] animate-spin" />
    </div>
  );
}
