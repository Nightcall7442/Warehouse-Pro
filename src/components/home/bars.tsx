import type { CSSProperties } from "react";

/** Неделя столбиками: сегодняшний — последний и яркий. */
export function WeekBars({ data, color, height = 44 }: { data: number[]; color: string; height?: number }) {
  if (data.length === 0) return null;
  const max = Math.max(...data, 1);
  return (
    <span className="week-bars" style={{ "--bar": color, height } as CSSProperties} aria-hidden>
      {data.map((v, i) => <span key={i} style={{ height: Math.max(5, (v / max) * height) }} />)}
    </span>
  );
}

/** Доли одной полосой: сколько долга свежего и сколько старше месяца. */
export function ShareBar({ parts, width = 92 }: { parts: Array<{ value: number; color: string }>; width?: number | string }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <span className="share-bar flex" style={{ flex: `0 1 ${typeof width === "number" ? `${width}px` : width}`, minWidth: 48, height: 8, borderRadius: 999, overflow: "hidden", gap: 2, marginBottom: 6 }} aria-hidden>
      {parts.filter(p => p.value > 0).map((p, i) => <span key={i} style={{ flexGrow: p.value / total, flexBasis: 0, background: p.color }} />)}
    </span>
  );
}
