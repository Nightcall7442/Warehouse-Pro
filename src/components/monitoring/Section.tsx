import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";

/** Карточка прибора: значок своего цвета, имя с пояснением, действия справа. */
export function Section({ title, note, icon, color = "amber", actions, children }: {
  title: string; note?: ReactNode; icon: LucideIcon; color?: KpiColor; actions?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="section-card mon-card">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={icon} color={color} size={38} iconSize={18} />
          <div><h2>{title}</h2>{note && <p>{note}</p>}</div>
        </div>
        {actions}
      </div>
      <div className="section-card-body">{children}</div>
    </section>
  );
}
