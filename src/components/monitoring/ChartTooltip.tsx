import { formatChartValue } from "@/lib/chart-value";

/**
 * Подсказка графика.
 *
 * Деньги и количества приходят из MySQL строкой («64852100.0000»), поэтому
 * значение всегда идёт через formatChartValue, а не выводится как есть.
 */
export function ChartTooltip({ active, payload, label }: {
  active?: boolean;
  payload?: Array<{ color?: string; name: string; value: string | number }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      <p>{label}</p>
      {payload.map((p, i) => (
        <span key={i}><i style={{ background: p.color ?? "var(--kpi-indigo)" }} />{p.name} <b>{formatChartValue(p.value)}</b></span>
      ))}
    </div>
  );
}
