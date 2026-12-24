import { Route } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { RowCard } from "@/components/RowCard";
import { RowsWait } from "@/components/reports/ReportCharts";
import { useIsMobile } from "@/hooks/use-mobile";
import { Section } from "./Section";
import { formatPct } from "@/lib/format";

type Endpoint = inferRouterOutputs<AppRouter>["system"]["observability"]["endpoints"][number];

/** Доля отказов — дробь через запятую, как во всей программе. */
const failed = (e: Endpoint) => `${e.errors.toLocaleString("ru")} (${formatPct(e.errorRate)})`;

/** Разрез по ручкам: сверху те, что отказывают, за ними самые медленные. */
export function EndpointTable({ rows }: { rows: Endpoint[] | undefined }) {
  const phone = useIsMobile();
  return (
    <Section title="Ручки" note="Трафик, ошибки и время ответа" icon={Route} color="blue">
      {!rows ? <RowsWait rows={5} /> : rows.length === 0 ? <p className="report-empty">Пока нечего показать.</p> : phone ? (
        <div className="list-flat">
          {rows.map((e, i) => (
            <RowCard key={i} title={<code>{e.path}</code>} value={e.requests.toLocaleString("ru")}
              note={<>{e.method} · среднее {e.avgMs} мс · p95 ≈ <span data-tone={e.p95Ms > 1000 ? "warning" : undefined}>{e.p95Ms} мс</span>
                {e.errors > 0 && <> · <span data-tone="danger">ошибок {failed(e)}</span></>}</>} />
          ))}
        </div>
      ) : (
        <table className="report-table mon-table">
          <thead>
            <tr><th>Метод</th><th>Путь</th><th className="num">Запросов</th><th className="num">Ошибок</th><th className="num">Среднее</th><th className="num">p95 ≈</th></tr>
          </thead>
          <tbody>
            {rows.map((e, i) => (
              <tr key={i}>
                <td data-quiet="">{e.method}</td>
                <td><code>{e.path}</code></td>
                <td className="num">{e.requests.toLocaleString("ru")}</td>
                <td className="num" data-quiet="" data-tone={e.errors > 0 ? "danger" : undefined}>{e.errors > 0 ? failed(e) : "—"}</td>
                <td className="num">{e.avgMs} мс</td>
                <td className="num" data-tone={e.p95Ms > 1000 ? "warning" : undefined}>{e.p95Ms} мс</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {/* Названо оценкой намеренно: точного перцентиля из гистограммы не
          получить в принципе, а выдавать оценку за точное значение — тот же
          обман, что и «0%» вместо «нет данных». */}
      <p className="mon-note">p95 — оценка по корзинам гистограммы, не точное значение. Точные перцентили считает Prometheus.</p>
    </Section>
  );
}
