import type { ReactNode } from "react";

/** Шапка раздела P&L: заголовок, пояснение и место справа под календарь раздела. */
export function SectionHeader({ title, hint, action }: { title: ReactNode; hint: ReactNode; action?: ReactNode }) {
  return (
    <div className="report-head">
      <h2>{title}</h2>
      {action}
      <p>{hint}</p>
    </div>
  );
}
