import { useSearchParams } from "react-router";
import { Clock3, TriangleAlert } from "lucide-react";
import { trpc } from "@/providers/trpc";
import Monitoring from "@/pages/Monitoring";
import { BackupSection } from "@/components/superadmin/BackupSection";
import { JOB_LABEL, OUTCOME, backupState, duration, jobSchedule, type JobRow } from "@/components/superadmin/console/jobs";
import { Empty, Failed, Loading, PageHead, Pill, TabBar } from "@/components/superadmin/console/ui";
import { ago, day } from "@/components/superadmin/console/format";
import { bizTimeText } from "@/lib/business-time";

/* ═══════════════════════════════════════════════════════════════════════════
   «Система» — /super-admin/system.

   Здесь собрано то, что раньше жило в двух местах: страница «Мониторинг»
   (/monitoring — теперь ведёт сюда) и блок «Резервная копия» внизу общей
   страницы суперадмина. Новое — фоновые задачи: расписание и журнал
   cron_runs, то есть ответ на «идёт ли ночная копия» без чтения логов.
   Вкладки — в адресе (?tab=…).
   ═══════════════════════════════════════════════════════════════════════════ */

const TABS = [
  { key: "state",  label: "Состояние" },
  { key: "jobs",   label: "Фоновые задачи" },
  { key: "backup", label: "Резервная копия" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export default function System() {
  const [params] = useSearchParams();
  const raw = params.get("tab");
  const tab: TabKey = TABS.some(t => t.key === raw) ? (raw as TabKey) : "state";
  return (
    <div>
      <PageHead quiet title="Система" subtitle="Состояние сервера, фоновые задачи и резервная копия базы." />
      <div style={{ marginBottom: 16 }}>
        <TabBar testId="system-tabs" active={tab}
          tabs={TABS.map(t => ({ key: t.key, label: t.label, to: t.key === "state" ? "/super-admin/system" : `/super-admin/system?tab=${t.key}` }))} />
      </div>
      {tab === "state" && <Monitoring />}
      {tab === "jobs" && <Jobs />}
      {tab === "backup" && <Backup />}
    </div>
  );
}

function Backup() {
  const jobsQ = trpc.system.jobs.useQuery();
  const { data } = jobsQ;
  const b = backupState(data?.jobs);
  return (
    <div className="flex flex-col gap-4">
      {/* Не узнали — не «не было»: по этой строке решают, цела ли база. */}
      {jobsQ.isLoadingError ? <Failed q={jobsQ} /> : <div className="neo-card neo-card-static flex items-center gap-3 flex-wrap" style={{ padding: "14px 18px", borderRadius: 20 }} data-testid="backup-last">
        <Pill tone={!data ? "neutral" : b.stale ? "danger" : "success"}>{!data ? "…" : b.stale ? "Старше 26 часов" : "Свежая"}</Pill>
        <span style={{ fontSize: 13.5, color: "var(--color-text-secondary)" }}>
          Последняя удачная ночная копия: {b.at ? <b style={{ color: "var(--color-text-primary)" }}>{day(b.at)} {bizTimeText(b.at, "ru-RU", { hour: "2-digit", minute: "2-digit" })} · {ago(b.at)}</b> : data ? "не было" : "…"}
        </span>
      </div>}
      <BackupSection />
    </div>
  );
}

function Jobs() {
  const jobsQ = trpc.system.jobs.useQuery(undefined, { refetchInterval: 60_000 });
  const { data, isLoading } = jobsQ;
  if (isLoading) return <Loading />;
  if (jobsQ.isLoadingError) return <Failed q={jobsQ} />;
  const jobs = data?.jobs ?? [];
  if (jobs.length === 0) return <div className="neo-card neo-card-static" style={{ padding: 0, borderRadius: 20 }}><Empty icon={Clock3} title="Задач нет" /></div>;
  // Сначала то, что требует внимания: упавшие и просроченные.
  const rank: Record<JobRow["outcome"], number> = { failed: 0, overdue: 1, never: 2, ok: 3 };
  const sorted = [...jobs].sort((a, b) => rank[a.outcome] - rank[b.outcome] || (JOB_LABEL[a.name] ?? a.name).localeCompare(JOB_LABEL[b.name] ?? b.name, "ru"));
  return (
    <div className="flex flex-col gap-3">
      <p className="set-hint" style={{ margin: "0 4px" }}>
        Время — по Ташкенту. «Просрочена» — назначенный час прошёл больше часа назад, а удачи после него нет (планировщик догоняет раз в час).
        Длительность пишется в памяти сервера — после перезапуска пусто, пока задача не пройдёт.
      </p>
      <div className="grid gap-3 lg:grid-cols-2" data-testid="jobs-list">
        {sorted.map(j => {
          const o = OUTCOME[j.outcome];
          return (
            <section key={j.name} className="neo-card neo-card-static job-card" data-testid="job-row" data-job={j.name}>
              <div>
                <div className="min-w-0">
                  <h3>{JOB_LABEL[j.name] ?? j.name}</h3>
                  <p>{j.name} · {jobSchedule(j)}</p>
                </div>
                <Pill tone={o.tone}>{o.label}</Pill>
              </div>
              <dl>
                <div><dt>Успех</dt><dd>{j.lastSuccessAt ? ago(j.lastSuccessAt) : "—"}</dd></div>
                <div><dt>Ошибка</dt><dd>{j.lastErrorAt ? ago(j.lastErrorAt) : "—"}</dd></div>
                <div><dt>Длительность</dt><dd>{duration(j.lastDurationMs)}</dd></div>
              </dl>
              {j.lastError && (
                <div className="notice" data-tone="danger" data-testid="job-error">
                  <TriangleAlert size={16} /><p>{j.lastError.slice(0, 300)}</p>
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
