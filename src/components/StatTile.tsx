import type { ReactNode } from "react";
import { Link } from "react-router";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { fitEm } from "@/lib/fit-em";
import { KpiIcon, type KpiColor } from "./KpiIcon";
import { formatPct } from "@/lib/format";

/**
 * Плитка показателя — одна на всю программу: значок и подпись в строке, под
 * ними число, справа его картинка (столбики недели, кольцо, полоса).
 *
 * До неё каждый экран рисовал свою: на главной число «18.4M» вылезало за край,
 * в «Системе» вместо значков стояли эмодзи, в консоли подпись шла капсом в три
 * строки. Вид собран в классе .stat (index.css), здесь — только состав.
 */
export function StatTile({ icon, color = "amber", label, value, suffix, note, noteTone, delta, side, lead, wide, onClick, to, testId, loading }: {
  icon: LucideIcon; color?: KpiColor; label: ReactNode; value: ReactNode;
  /** Мелко после числа: «сум», «мс», «из 12». */
  suffix?: ReactNode;
  note?: ReactNode; noteTone?: "danger" | "warning" | "success";
  /** Процент к прошлому дню; ноль не показываем — это не новость. */
  delta?: number;
  side?: ReactNode;
  /** Главная цифра экрана — с отсветом фирменного цвета. */
  lead?: boolean;
  /** На телефоне — во всю ширину. */
  wide?: boolean;
  onClick?: () => void; to?: string; testId?: string; loading?: boolean;
}) {
  // Число текстом сжимается под плитку так же, как <Amount>; у готовой разметки размер свой.
  const plain = typeof value === "string" || typeof value === "number";
  const figure = <>{value}{suffix && <span className="stat-suffix"> {suffix}</span>}</>;
  const body = (
    <>
      <span className="stat-head">
        <KpiIcon icon={icon} color={color} size={40} iconSize={19} />
        <span className="stat-label">{label}</span>
        {delta !== undefined && delta !== 0 && (
          <span className={`delta ${delta > 0 ? "delta-up" : "delta-down"}`}>
            {delta > 0 ? <ArrowUpRight size={12} strokeWidth={2.5} /> : <ArrowDownRight size={12} strokeWidth={2.5} />}
            {formatPct(Math.abs(delta))}
          </span>
        )}
      </span>
      <span className="stat-body">
        <span className="block" style={{ minWidth: 0 }}>
          {loading
            ? <span className="block" style={{ height: 30, width: 88, borderRadius: 8, background: "var(--color-surface-light)" }} />
            : <span className="stat-value block">{plain ? <span style={{ fontSize: fitEm(String(value), typeof suffix === "string" ? ` ${suffix}` : "") }}>{figure}</span> : figure}</span>}
          {note && <span className="stat-note block" style={noteTone && { color: `var(--color-${noteTone}-text)` }}>{note}</span>}
        </span>
        {side && <span className="stat-side">{side}</span>}
      </span>
    </>
  );
  const cls = `stat${lead ? " stat-lead" : ""}${wide ? " stat-wide" : ""}`;
  if (to) return <Link to={to} className={cls} data-testid={testId}>{body}</Link>;
  if (onClick) return (
    <div role="link" tabIndex={0} className={cls} data-testid={testId} onClick={onClick} onKeyDown={e => { if (e.key === "Enter") onClick(); }}>{body}</div>
  );
  return <div className={cls} data-testid={testId}>{body}</div>;
}
