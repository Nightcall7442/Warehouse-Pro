import type { CSSProperties } from "react";
import type { Lang } from "./types";
import { tintInk } from "@/lib/color-mix";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";

interface RoleBadgeProps {
  role: string;
  lang: Lang;
}

/** Цвет должности — из общих цветов программы. Оттенки диаграмм рассчитаны на столбик: для слова — ближе к тексту. */
const ROLE_TONE: Record<string, string> = {
  ceo:          "var(--color-primary-text)",
  operator:     tintInk("var(--kpi-indigo)", 75),
  agent:        "var(--color-success-text)",
  supervisor:   "var(--color-warning-text)",
  merchandiser: tintInk("var(--kpi-purple)", 75),
  courier:      tintInk("var(--kpi-orange)", 75),
};

export function RoleBadge({ role, lang }: RoleBadgeProps) {
  return (
    <span className="state-pill" data-plain="" style={{ "--pill": ROLE_TONE[role] ?? "var(--color-text-secondary)" } as CSSProperties}>
      {labelled(ROLE_LABEL, role, lang)}
    </span>
  );
}
