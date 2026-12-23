import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "./KpiIcon";

/**
 * Карточка раздела: значок-плитка, имя, пояснение, действия справа — и содержимое.
 *
 * Разделы показателей, планов и визита рисовали заголовок каждый по-своему:
 * 11 точек капсом, 14 точек без значка, 15 со значком в строке. Здесь один вид.
 */
export function SectionCard({ icon, color = "amber", title, note, actions, children, testId, alert }: {
  icon: LucideIcon; color?: KpiColor; title: ReactNode; note?: ReactNode; actions?: ReactNode; children?: ReactNode; testId?: string;
  /** Полоса по левому краю: раздел требует внимания. */
  alert?: boolean;
}) {
  return (
    <section className="section-card" data-testid={testId} data-alert={alert || undefined}>
      <div className="section-card-head">
        <div className="card-title" style={{ flex: "1 1 220px" }}>
          <KpiIcon icon={icon} color={color} size={36} iconSize={17} />
          <div className="min-w-0"><h2>{title}</h2>{note && <p>{note}</p>}</div>
        </div>
        {actions}
      </div>
      {children && <div className="section-card-body">{children}</div>}
    </section>
  );
}
