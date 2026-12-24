import { memo, type CSSProperties } from "react";
import type { LucideIcon } from "lucide-react";

export type KpiColor =
  | "indigo" | "blue" | "teal" | "green"
  | "amber" | "orange" | "red" | "pink"
  | "purple" | "coral" | "gray";

export interface KpiIconProps {
  icon: LucideIcon;
  color: KpiColor;
  /** Icon size in px (default 20) */
  iconSize?: number;
  /** Container size in px (default 44) */
  size?: number;
  className?: string;
}

/** Цвет значка; подложку того же оттенка собирает класс .icon-tile (index.css). */
const COLOR_MAP: Record<KpiColor, string> = {
  indigo: "var(--kpi-indigo)", blue: "var(--kpi-blue)", teal: "var(--kpi-teal)", green: "var(--kpi-green)",
  amber: "var(--kpi-amber)", orange: "var(--kpi-orange)", red: "var(--kpi-red)", pink: "var(--kpi-pink)",
  purple: "var(--kpi-purple)", coral: "var(--kpi-coral)", gray: "var(--color-text-secondary)",
};

export const KpiIcon = memo(function KpiIcon({
  icon: Icon,
  color,
  iconSize = 20,
  size = 44,
  className,
}: KpiIconProps) {
  const palette = COLOR_MAP[color] ?? COLOR_MAP.indigo;

  return (
    <span
      className={`icon-tile${className ? ` ${className}` : ""}`}
      style={{ "--tile": palette, width: size, height: size, borderRadius: size * 0.3 } as CSSProperties}
      aria-hidden
    >
      <Icon size={iconSize} strokeWidth={2} />
    </span>
  );
});
