import { colorMix } from "@/lib/color-mix";

export type RingTone = "success" | "warning" | "danger";

interface DaysRingProps {
  /** Сколько дней осталось; null — срока нет. */
  days: number | null;
  /** За сколько дней кольцо полное: пробный — 14, месяц — 30, год — 365. */
  total: number;
  tone: RingTone;
  /** Слово под числом: «дней». */
  unit: string;
}

const R = 41, CIRC = 2 * Math.PI * R;

/** Кольцо оставшихся дней: зелёное, под конец срока — оранжевое, после — красное. */
export function DaysRing({ days, total, tone, unit }: DaysRingProps) {
  const color = `var(--color-${tone})`;
  const part = days === null ? 1 : Math.max(0, Math.min(1, days / total));

  return (
    <div className="bill-ring">
      <svg viewBox="0 0 96 96" aria-hidden>
        <circle cx="48" cy="48" r={R} fill="none" stroke={colorMix(color, 16)} strokeWidth="8" />
        {part > 0 && <circle cx="48" cy="48" r={R} fill="none" stroke={color} strokeWidth="8" strokeLinecap="round" strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - part)} />}
      </svg>
      <p><b>{days === null ? "∞" : Math.max(0, days)}</b>{days !== null && <span>{unit}</span>}</p>
    </div>
  );
}
