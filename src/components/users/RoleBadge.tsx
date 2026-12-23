import type { CSSProperties } from "react";
import type { Lang } from "./types";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";

interface RoleBadgeProps {
  role: string;
  lang: Lang;
}

/** Цвет должности — из общих цветов программы: своя пара оттенков в светлой теме не читалась. */
const ROLE_TONE: Record<string, string> = {
  ceo:          "var(--color-primary-text)",
  operator:     "var(--kpi-indigo)",
  agent:        "var(--color-success-text)",
  supervisor:   "var(--color-warning-text)",
  merchandiser: "var(--kpi-purple)",
  courier:      "var(--kpi-orange)",
};

export function RoleBadge({ role, lang }: RoleBadgeProps) {
  return (
    <span className="state-pill" data-plain="" style={{ "--pill": ROLE_TONE[role] ?? "var(--color-text-secondary)" } as CSSProperties}>
      {labelled(ROLE_LABEL, role, lang)}
    </span>
  );
}
