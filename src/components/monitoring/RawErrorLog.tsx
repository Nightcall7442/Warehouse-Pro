import { useState } from "react";
import { ChevronDown, ScrollText } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { KpiIcon } from "@/components/KpiIcon";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { RowsWait } from "@/components/reports/ReportCharts";
import { format } from "@/lib/business-time";

/**
 * Сырой журнал ошибок — по времени, а не по видам.
 *
 * ── Чем отличается от блока выше ────────────────────────────────────────────
 *
 * Тот группирует ошибки по подписи: «такое случилось сорок раз». Это отвечает
 * на вопрос «что ломается чаще всего», и это нужный вопрос.
 *
 * Но при разборе происшествия вопрос другой: ЧТО ПРОИСХОДИЛО в 14:32. Группы
 * на него не отвечают — порядок в них потерян, и связать «упало сохранение» с
 * «за секунду до этого отвалилась база» по ним нельзя.
 *
 * Ручка sse — то есть system.errors — была написана ровно для этого и не
 * вызывалась ниоткуда.
 *
 * ── Почему свёрнут ──────────────────────────────────────────────────────────
 *
 * Это инструмент разбора, а не наблюдения: открывают его, когда уже что-то
 * случилось. Развёрнутым он занимал бы экран у того, кто пришёл просто
 * посмотреть, всё ли в порядке.
 */
export function RawErrorLog({ onSelectError }: { onSelectError: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [pathFilter, setPathFilter] = useState("");

  const q = trpc.system.errors.useQuery(
    { limit: 50, path: pathFilter || undefined },
    { enabled: open },
  );

  const rows = q.data?.errors ?? [];

  return (
    <details className="section-card fold-card" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <div className="card-title">
          <KpiIcon icon={ScrollText} color="gray" size={38} iconSize={18} />
          <div><h2>Сырой журнал</h2><p>Ошибки подряд по времени — для разбора происшествия</p></div>
        </div>
        <ChevronDown size={18} aria-hidden />
      </summary>
      {open && (
        <div className="section-card-body">
          <input className="neo-input mon-filter" aria-label="Фильтр по пути" placeholder="Фильтр по пути, например /api/orders"
            value={pathFilter} onChange={e => setPathFilter(e.target.value)} />
          {q.isLoading ? <RowsWait rows={6} /> : q.isLoadingError ? (
            <SectionNotice kind="error" message={errorText(q.error)} onRetry={() => void q.refetch()} />
          ) : rows.length === 0 ? (
            <p className="report-empty">{pathFilter ? "По этому пути ошибок нет" : "Ошибок нет"}</p>
          ) : (
            <>
              <div className="mon-raw">
                {rows.map(e => (
                  <button key={e.id} type="button" onClick={() => onSelectError(e.id)}>
                    <time>{format(new Date(e.timestamp), "HH:mm:ss")}</time>
                    <b>{e.code}</b>
                    <span><code>{e.path}</code> — {e.message}</span>
                  </button>
                ))}
              </div>
              {/*
                Всего и показано — разные числа: список обрезан полусотней
                последних. Без этой строки человек решил бы, что ошибок ровно
                столько, сколько он видит.
              */}
              <p className="mon-note">Показаны последние {rows.length} из {q.data?.total ?? rows.length}</p>
            </>
          )}
        </div>
      )}
    </details>
  );
}
