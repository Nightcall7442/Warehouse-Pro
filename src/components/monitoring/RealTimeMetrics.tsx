import { BarChart3 } from "lucide-react";
import { RowCard } from "@/components/RowCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { bizTimeText } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { Section } from "./Section";

interface MetricEntry {
  count: number;
  lastValue: number | string;
  // Сервер отдаёт Date (api/lib/metrics.ts), и superjson доносит её как Date.
  // Числом это не было никогда — тип просто врал.
  lastTimestamp: Date;
}

export function RealTimeMetrics({ metrics }: { metrics: Record<string, MetricEntry> }) {
  const phone = useIsMobile();
  const rows = Object.entries(metrics);
  if (rows.length === 0) return null;

  return (
    <Section title="Метрики" note="Последнее записанное значение" icon={BarChart3} color="teal">
      {phone ? (
        <div className="list-flat">
          {rows.map(([name, m]) => (
            <RowCard key={name} title={<code>{name}</code>} value={m.lastValue}
              note={`${m.count.toLocaleString("ru")} ${plural(m.count, "запись", "записи", "записей")} · ${bizTimeText(m.lastTimestamp, "ru")}`} />
          ))}
        </div>
      ) : (
        <table className="report-table mon-table">
          <thead><tr><th>Метрика</th><th className="num">Записей</th><th className="num">Значение</th><th className="num">Время</th></tr></thead>
          <tbody>
            {rows.map(([name, m]) => (
              <tr key={name}>
                <td><code>{name}</code></td>
                <td className="num" data-quiet="">{m.count.toLocaleString("ru")}</td>
                <td className="num"><b>{m.lastValue}</b></td>
                <td className="num" data-quiet="">{bizTimeText(m.lastTimestamp, "ru")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}
