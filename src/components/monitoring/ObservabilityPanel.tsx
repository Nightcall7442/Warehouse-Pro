import type { CSSProperties } from "react";
import { AlertTriangle, Boxes, CheckCircle2, ExternalLink, GaugeCircle, ShieldAlert } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { RowsWait } from "@/components/reports/ReportCharts";
import { bizDateTimeText } from "@/lib/business-time";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { EndpointTable } from "./EndpointTable";
import { Section } from "./Section";

/**
 * Служебные приборы, тревоги и разрез по ручкам.
 *
 * ── Зачем ───────────────────────────────────────────────────────────────────
 *
 * У проекта семь служб — Prometheus, Grafana, Loki, AlertManager,
 * Redis, MySQL, само приложение, — а страница мониторинга не знала ни об одной.
 * Она показывала свои числа и молчала о том, что рядом стоит целая обвязка:
 * адреса жили в закладках, а «что сейчас горит» узнавали из телеграма.
 *
 * Задача этой страницы — не подменить Grafana, а быть входом: сказать, что не
 * так, и увести в тот прибор, где лежат подробности.
 */

const STATE_LABEL: Record<string, { text: string; color: string }> = {
  ok:             { text: "отвечает",     color: "var(--color-success-text)" },
  down:           { text: "не отвечает",  color: "var(--color-danger-text)" },
  unknown:        { text: "не проверяем", color: "var(--color-text-tertiary)" },
  not_configured: { text: "не настроено", color: "var(--color-text-tertiary)" },
  /*
    Служба, которую мы не проверяем по замыслу, но про свою связь с ней знаем
    всё. Зелёный здесь не про доступность чужого облака — про то, что наша
    сторона настроена; что именно настроено, говорит подпись рядом. Серым эта
    карточка стояла между пятью зелёными и читалась как поломка.
  */
  configured:     { text: "настроен",     color: "var(--color-success-text)" },
};

/** Тяжесть тревоги приходит из AlertManager словом Prometheus. */
const SEVERITY: Record<string, string> = { critical: "Критично", warning: "Внимание", info: "Сведения" };
const LEVEL_COLOR = { ok: "var(--color-success-text)", warn: "var(--color-warning-text)", hot: "var(--color-danger-text)" };

const num = (n: number) => n.toLocaleString("ru");

export function ObservabilityPanel() {
  const q = trpc.system.observability.useQuery(undefined, {
    // Проверки служб ходят по сети: раз в полминуты достаточно, чтобы заметить
    // падение, и незачем стучаться в них на каждый рендер страницы.
    refetchInterval: 30_000,
  });
  const data = q.data;
  const alerts = data?.alerts ?? [];
  const saturation = data?.saturation ?? [];

  // Вечное «загружается» вместо отказа — тоже неправда: приборы молчат, и это надо видеть.
  if (q.isLoadingError) return <div className="section-card"><SectionNotice kind="error" message={errorText(q.error)} onRetry={() => void q.refetch()} /></div>;

  return (
    <>
      {/* ── Что горит прямо сейчас ─────────────────────────────────────────
          Источник — тот же AlertManager, что пишет в Telegram. Своего списка
          тревог заводить нельзя: два источника правды о том, что сломано,
          разойдутся, и разойдутся молча. */}
      <Section title="Тревоги" icon={ShieldAlert} color={alerts.length > 0 ? "red" : data && !data.alertsReachable ? "orange" : "green"}>
        {!data ? <RowsWait rows={1} /> : !data.alertsReachable ? (
          /* «Не знаем» вместо «ничего не горит»: недоступный AlertManager —
             это поломка наблюдения, и успокаивать ею нельзя. */
          <div className="notice" data-tone="warning">
            <AlertTriangle size={17} />
            <p><b>AlertManager не ответил</b> — что горит сейчас, неизвестно. Проверьте карточку службы ниже.</p>
          </div>
        ) : alerts.length === 0 ? (
          <div className="notice" data-tone="success">
            <CheckCircle2 size={17} />
            <p><b>Ничего не горит.</b> Список приходит из AlertManager — того же, что пишет в Telegram.</p>
          </div>
        ) : (
          <div className="mon-stack">
            {alerts.map((a, i) => (
              <div key={i} className="notice" data-tone={a.severity === "critical" ? "danger" : "warning"}>
                <AlertTriangle size={17} />
                <div>
                  <p><b>{a.name}</b></p>
                  {a.summary && <p>{a.summary}</p>}
                </div>
                <small>{SEVERITY[a.severity] ?? a.severity}{a.since && <> · с {bizDateTimeText(a.since, "ru")}</>}</small>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* ── Насыщение ───────────────────────────────────────────────────────
          Четвёртый сигнал здоровья, которого на странице не было. Трафик,
          время и ошибки говорят, что происходит СЕЙЧАС; насыщение — сколько
          осталось до того, как станет плохо. Упёршийся в потолок пул виден в
          остальных трёх только последствием, и причину ищут не там. */}
      <Section title="Насыщение" note="Сколько осталось запаса" icon={GaugeCircle} color="amber">
        {saturation.length === 0 ? <RowsWait rows={3} /> : (
          <div className="mon-cells">
            {saturation.map(s => (
              <div key={s.key} className="mon-cell" style={{ "--level": LEVEL_COLOR[s.level] } as CSSProperties}>
                <p className="mon-cell-top">
                  <b>{s.title}</b>
                  <span data-big="">{num(s.value)}{s.suffix && ` ${s.suffix}`}{s.limit !== null && <small> из {num(s.limit)}{s.suffix && ` ${s.suffix}`}</small>}</span>
                </p>
                {/* Полоса — только там, где потолок известен: без потолка шкала была бы выдумкой. */}
                {s.ratio !== null && <i aria-hidden><i style={{ width: `${Math.max(2, Math.min(100, s.ratio * 100))}%` }} /></i>}
                <p>{s.hint}</p>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* ── Приборы ────────────────────────────────────────────────────────── */}
      <Section title="Служебные приборы" icon={Boxes} color="indigo">
        {!data ? <RowsWait rows={3} /> : (
          <div className="mon-cells" data-wide="">
            {data.services.map(s => {
              const st = STATE_LABEL[s.state] ?? STATE_LABEL.unknown;
              const body = (
                <>
                  <p className="mon-cell-top">
                    <b>{s.title}{s.url && <ExternalLink size={14} aria-hidden />}</b>
                    <span data-state="">{st.text}{s.latencyMs !== null && <small> · {s.latencyMs} мс</small>}</span>
                  </p>
                  <p>{s.purpose}</p>
                  {/* Служба без публичного адреса — решение, а не недосмотр: у Loki
                      своей защиты нет, и с доменом журналы читались бы из интернета. */}
                  {s.note && <p><small>{s.note}</small></p>}
                </>
              );
              const style = { "--level": st.color } as CSSProperties;
              return s.url
                ? <a key={s.key} href={s.url} target="_blank" rel="noreferrer" className="mon-cell" style={style}>{body}</a>
                : <div key={s.key} className="mon-cell" style={style}>{body}</div>;
            })}
          </div>
        )}

        {/* Вкладки на прежней сборке. Раньше это были десятки строк «HTTP 404»
            в журнале ошибок; теперь одно число, и оно означает ровно то, что
            означает: после выкладки люди какое-то время работают со старым. */}
        {typeof data?.staleAssetHits === "number" && data.staleAssetHits > 0 && (
          <p className="mon-note">
            Вкладок на прежней сборке с момента запуска: <b>{num(data.staleAssetHits)}</b>.
            Это не ошибки — приложение подхватывает новую сборку само.
          </p>
        )}
      </Section>

      <EndpointTable rows={data?.endpoints} />
    </>
  );
}
