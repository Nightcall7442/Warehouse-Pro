import type { LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";

interface UsageBarProps {
  used: number;
  max: number | null;
  label: string;
  /** Что перестанет работать при достижении предела. */
  atLimit: string;
  /** Что написать вместо полосы, когда предела нет. */
  noLimit: string;
  /**
   * Откуда взялся предел, если он не тарифный: докупивший двадцать позиций
   * видит «70» у тарифа, который обещает пятьдесят, и не понимает, кому верить.
   */
  note?: string;
  icon: LucideIcon;
  color: KpiColor;
}

/**
 * Полоса расхода лимита.
 *
 * Полоса краснела у предела и молчала о том, что при этом произойдёт, —
 * теперь под ней написано. Без предела полосы нет вовсе: залитая до края, она
 * читалась как «вы у потолка», хотя значила ровно обратное.
 */
export function UsageBar({ used, max, label, atLimit, noLimit, note, icon, color }: UsageBarProps) {
  const over = max !== null && used >= max;
  const warn = max !== null && used >= max * 0.85;
  return (
    <div className="bill-use" data-tone={over ? "danger" : warn ? "warning" : undefined}>
      <KpiIcon icon={icon} color={color} size={36} iconSize={17} />
      <div>
        <p><span>{label}</span><b>{used.toLocaleString("ru")}</b> / {max === null ? "∞" : max.toLocaleString("ru")}</p>
        {max === null ? <small>{noLimit}</small> : <i><b style={{ width: `${max > 0 ? Math.min((used / max) * 100, 100) : 100}%` }} /></i>}
        {note && <small>{note}</small>}
        {/* Что случится у предела — только когда он близко: постоянная строка под каждой полосой была бы шумом. */}
        {warn && <small data-warn="">{atLimit}</small>}
      </div>
    </div>
  );
}
