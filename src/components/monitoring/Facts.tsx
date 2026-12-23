import type { ReactNode } from "react";

/** Сводка строками: подпись слева, значение справа. */
export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <div className="report-rows mon-facts">
      {rows.map(([label, value]) => <div key={label}><span>{label}</span><b>{value}</b></div>)}
    </div>
  );
}
