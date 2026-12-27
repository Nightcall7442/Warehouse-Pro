import { ExternalLink } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { AppModal } from "@/components/ui/AppModal";
import { RowsWait } from "@/components/reports/ReportCharts";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { lokiExploreUrl } from "@/lib/grafana-link";
import { bizDateTimeText } from "@/lib/business-time";
import { CopyButton } from "./CopyButton";
import { statusLevel, timeAgo } from "./theme";

export function ErrorDetailModal({ errorId, onClose }: { errorId: string; onClose: () => void }) {
  const q = trpc.system.errorDetail.useQuery({ id: errorId });
  const { data: error, isLoading } = q;
  /*
    Адрес Grafana и имя источника данных приходят с сервера: в разных
    установках они разные, а зашитые в код однажды приведут в пустой Explore.
    Нет адреса — нет и ссылки, вместо неведущей кнопки.
  */
  const { data: obs } = trpc.system.observability.useQuery();
  const grafanaUrl = obs?.grafana.url ?? "";
  const lokiDatasource = obs?.grafana.lokiDatasource ?? "loki";
  const meta = error?.meta && Object.keys(error.meta).length > 0 ? JSON.stringify(error.meta, null, 2) : "";

  const facts: Array<[string, string]> = error ? [
    ["Время", bizDateTimeText(error.timestamp, "ru")],
    ["Прошло", timeAgo(error.timestamp)],
    ["Метод", error.method],
    ["Путь", error.path],
    ["Корреляция", error.correlationId ?? "—"],
    ["IP", error.ip ?? "—"],
    ["Пользователь", error.userId ? String(error.userId) : "—"],
    ["Организация", error.tenantId ? String(error.tenantId) : "—"],
    ["Длительность", error.duration ? `${error.duration} мс` : "—"],
  ] : [];

  return (
    <AppModal open onClose={onClose} title="Детали ошибки" subtitle={error?.id} maxWidth={680}>
      {isLoading ? <RowsWait rows={7} /> : q.isLoadingError ? (
        <SectionNotice kind="error" message={errorText(q.error)} onRetry={() => void q.refetch()} />
      ) : !error ? <p className="report-empty">Ошибка не найдена</p> : (
        <div className="mon-stack">
          <div className="notice" data-tone={statusLevel(error.statusCode)}>
            <div>
              <p><b>{error.statusCode} · {error.code}</b></p>
              <p>{error.message}</p>
            </div>
          </div>

          {/*
            Отсюда — сразу в журнал этого самого запроса.

            Раньше путь был такой: переписать correlation id глазами,
            открыть Grafana, выбрать источник Loki, набрать запрос,
            выставить период. Пять шагов между «вижу ошибку» и «вижу, что
            было вокруг неё» — достаточно, чтобы этого не делал никто.
          */}
          {grafanaUrl && error.correlationId && (
            <a className="row-btn row-btn-main mon-link" target="_blank" rel="noreferrer"
              href={lokiExploreUrl({ grafanaUrl, datasource: lokiDatasource, needle: error.correlationId })}>
              <ExternalLink size={16} /> Журнал этого запроса в Grafana
            </a>
          )}

          <div className="report-rows mon-facts" data-copy="">
            {facts.map(([label, value]) => (
              <div key={label}><span>{label}</span><b><code>{value}</code>{value !== "—" && <CopyButton text={value} label={`Скопировать: ${label.toLowerCase()}`} />}</b></div>
            ))}
          </div>

          {error.stack && (
            <section className="mon-code">
              <h3>Стек вызовов <CopyButton text={error.stack} label="Скопировать стек" /></h3>
              <pre>{error.stack}</pre>
            </section>
          )}
          {meta && (
            <section className="mon-code">
              <h3>Подробности <CopyButton text={meta} label="Скопировать подробности" /></h3>
              <pre>{meta}</pre>
            </section>
          )}
        </div>
      )}
    </AppModal>
  );
}
