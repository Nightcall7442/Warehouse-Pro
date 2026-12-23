import { colorMix } from "@/lib/color-mix";

interface DaysRingProps {
  daysLeft: number;
  total?: number;
  danger: boolean;
}

/** Кольцо оставшихся дней: зелёное, за три дня до конца — оранжевое, после конца — красное. */
export function DaysRing({ daysLeft, total = 30, danger }: DaysRingProps) {
  const r = 30, circ = 2 * Math.PI * r;
  const isUnlimited = !danger && daysLeft > 365;
  const displayDays = isUnlimited ? total : Math.max(0, daysLeft);
  const pct = isUnlimited ? 1 : Math.max(0, Math.min(1, daysLeft / total));
  const stroke = danger ? "var(--color-danger)" : daysLeft <= 3 ? "var(--color-warning)" : "var(--color-success)";

  return (
    <div className="bill-ring">
      <svg width="80" height="80" aria-hidden>
        <circle cx="40" cy="40" r={r} fill="none" stroke={colorMix(stroke, 14)} strokeWidth="6" />
        <circle cx="40" cy="40" r={r} fill="none" stroke={stroke} strokeWidth="6" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - pct)} />
      </svg>
      <b>{isUnlimited ? "∞" : displayDays}</b>
    </div>
  );
}
