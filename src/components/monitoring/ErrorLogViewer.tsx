import { useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ListTree, Trash2 } from "lucide-react";
import { plural } from "@/lib/plural";
import { Section } from "./Section";
import { statusLevel, timeAgo, type Level } from "./theme";

interface GroupedError {
  key: string;
  message: string;
  path: string;
  code: string;
  statusCode: number;
  count: number;
  severity: "critical" | "warning" | "info";
  firstSeen: number;
  lastSeen: number;
  sampleId: string;
}

interface ErrorLogViewerProps {
  groupedErrors: GroupedError[];
  errorStats: { last5m: number; last1h: number; total: number; byPath: Array<{ path: string; count: number }> } | null | undefined;
  errorTrend: Array<{ minute: string; count: number }> | undefined;
  onSelectError: (id: string) => void;
  onPurgeErrors?: () => void;
  purging?: boolean;
}

const SEVERITY: Record<GroupedError["severity"], { tone?: Level; label: string }> = {
  critical: { tone: "danger",  label: "Критично" },
  warning:  { tone: "warning", label: "Внимание" },
  info:     { label: "Сведения" },
};

const times = (n: number) => `${n.toLocaleString("ru")} ${plural(n, "раз", "раза", "раз")}`;

export function ErrorLogViewer({ groupedErrors, errorStats, errorTrend, onSelectError, onPurgeErrors, purging }: ErrorLogViewerProps) {
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const criticalCount = groupedErrors.filter(e => e.severity === "critical").length;
  const warningCount = groupedErrors.filter(e => e.severity === "warning").length;
  const kinds = groupedErrors.length;
  const peak = Math.max(...(errorTrend ?? []).map(p => p.count), 1);

  return (
    <Section title="Ошибки" icon={AlertCircle} color={criticalCount > 0 ? "red" : "coral"}
      note={kinds > 0 ? `${kinds} ${plural(kinds, "вид", "вида", "видов")} за час` : "За последний час"}
      actions={
        <div className="mon-acts">
          {criticalCount > 0 && <span className="state-pill" data-tone="danger">Критично: {criticalCount}</span>}
          {warningCount > 0 && <span className="state-pill" data-tone="warning">Внимание: {warningCount}</span>}
          {onPurgeErrors && <button type="button" onClick={onPurgeErrors} disabled={purging} className="row-btn"><Trash2 size={15} /> Очистить</button>}
        </div>
      }>
      {errorStats && (
        <div className="wells mon-three">
          <div><span>За 5 минут</span><b data-tone={errorStats.last5m > 0 ? "danger" : undefined}>{errorStats.last5m.toLocaleString("ru")}</b></div>
          <div><span>За час</span><b data-tone={errorStats.last1h > 0 ? "warning" : undefined}>{errorStats.last1h.toLocaleString("ru")}</b></div>
          <div><span>Всего</span><b>{errorStats.total.toLocaleString("ru")}</b></div>
        </div>
      )}

      {errorTrend && errorTrend.length > 0 && (
        <>
          <h3 className="mon-sub">По минутам за последний час</h3>
          <div className="mon-bars">
            {errorTrend.map((p, i) => (
              <i key={i} title={`${p.minute} — ошибок: ${p.count}`} data-level={p.count > 10 ? "hot" : p.count > 0 ? "warn" : undefined}
                style={{ height: `${Math.max(4, (p.count / peak) * 100)}%` }} />
            ))}
          </div>
          <p className="mon-axis"><span>{errorTrend[0].minute}</span><span>{errorTrend[errorTrend.length - 1].minute}</span></p>
        </>
      )}

      {errorStats && errorStats.byPath.length > 0 && (
        <>
          <h3 className="mon-sub">Где ошибаются чаще</h3>
          <div className="report-rows">
            {errorStats.byPath.slice(0, 5).map(p => <div key={p.path}><code>{p.path}</code><span>{times(p.count)}</span></div>)}
          </div>
        </>
      )}

      {kinds === 0 ? (
        <p className="report-empty mon-calm"><CheckCircle2 size={28} />Ошибок не обнаружено</p>
      ) : (
        <>
          <h3 className="mon-sub">Что случилось</h3>
          <div className="mon-errors">
            {groupedErrors.map(err => {
              const sev = SEVERITY[err.severity];
              const open = expandedKey === err.key;
              return (
                <div key={err.key} data-open={open || undefined}>
                  <button type="button" aria-expanded={open} onClick={() => setExpandedKey(open ? null : err.key)}>
                    <span className="state-pill" data-tone={sev.tone}>{sev.label}</span>
                    <b>{err.message}</b>
                    <small><span data-tone={statusLevel(err.statusCode)}>{err.statusCode}</span> · <code>{err.path}</code></small>
                    <span>{times(err.count)}</span>
                    <time>{timeAgo(err.lastSeen)}</time>
                    <ChevronDown size={17} aria-hidden />
                  </button>
                  {open && (
                    <div>
                      <dl>
                        <div><dt>Код</dt><dd><code>{err.code}</code></dd></div>
                        <div><dt>Первый раз</dt><dd>{timeAgo(err.firstSeen)}</dd></div>
                        <div><dt>Последний</dt><dd>{timeAgo(err.lastSeen)}</dd></div>
                        <div><dt>Повторений</dt><dd>{err.count.toLocaleString("ru")}</dd></div>
                      </dl>
                      <button type="button" onClick={() => onSelectError(err.sampleId)} className="row-btn row-btn-main"><ListTree size={16} /> Полный стектрейс</button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </Section>
  );
}
