import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { format } from "@/lib/business-time";
import { AlertTriangle } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { FieldGroup, SetWait } from "./ui";

/**
 * Состояние выгрузки наружу за сутки.
 *
 * ── Зачем ───────────────────────────────────────────────────────────────────
 *
 * Отвечает на единственный вопрос, который задают про интеграцию: «она
 * работает?». Раньше ответить было нечем — ни следа того, что мы отдали, ни
 * того, чем ответили, — и разговор с интегратором сводился к тому, кто
 * увереннее. Приёмка BEKDRINKS требует этого прямо (17-H): в суточном
 * испытании записаны последняя успешная выгрузка и ошибки.
 *
 * ── Чего здесь нет ──────────────────────────────────────────────────────────
 *
 * Выводов получателя. Сошлась ли у него сверка, не задвоил ли он строки и
 * скольких недосчитался — знает только он. Здесь НАША половина: что отдали,
 * с какой точки продолжат и что за отказ был последним. Выдавать чужую
 * половину за свою нельзя — по ней принимают решение о том, публиковать ли
 * отчёт.
 */
export function ExportHealth() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();

  const q = trpc.apiKey.exportHealth.useQuery();
  const h = q.data;

  /*
    Список обращений грузится только когда его попросили.

    Он нужен для разбора спора, а не для ежедневного взгляда: сводки выше
    хватает, чтобы понять, жив ли обмен. Тянуть полсотни строк на каждый
    заход в настройки ради этого незачем.
  */
  const [showLog, setShowLog] = useState(false);
  const logQ = trpc.apiKey.exportLog.useQuery({ limit: 50 }, { enabled: showLog });

  if (q.isLoadingError) return <SectionNotice kind="error" message={errorText(q.error)} onRetry={() => void q.refetch()} />;
  if (!h) return <SetWait rows={2} />;

  const when = (d: Date | string | null) =>
    d ? format(new Date(d), "dd.MM.yyyy HH:mm") : t("не было", "bo'lmagan");

  /*
    Раздел, а не карточка внутри карточки: экран настроек и так карточка, и
    вложенная давала бы вторую рамку вокруг того же самого. Подпись — обычным
    регистром через общий FieldGroup: капс в строке нельзя ни перевести
    аккуратно, ни озвучить — скринридер читает его по буквам.
  */
  const mode = (m: string) => m === "changes" ? t("изменения", "o'zgarishlar") : t("снимок", "suratlar");
  const sec = (d: Date | string) => format(new Date(d), "dd.MM HH:mm:ss");

  return (
    <FieldGroup title={t("Обмен за сутки", "Sutkalik almashinuv")} note={t("Что мы отдали наружу и чем ответили", "Tashqariga nima berdik va qanday javob berdik")}>
      <div className="wells" data-text="">
        <div><span>{t("Последняя удачная", "Oxirgi muvaffaqiyatli")}</span><b>{when(h.lastSuccessAt)}</b></div>
        <div><span>{t("Обращений", "So'rovlar")}</span><b>{h.requests24h}</b></div>
        <div><span>{t("Отдано строк", "Berilgan qatorlar")}</span><b>{h.rows24h}</b></div>
        <div><span>{t("Отказов", "Rad javoblar")}</span><b style={h.errors24h > 0 ? { color: "var(--color-danger-text)" } : undefined}>{h.errors24h}</b></div>
      </div>

      {h.lastError && (
        <div className="notice" data-tone="danger">
          <AlertTriangle size={17} />
          <p>{when(h.lastError.at)} · {h.lastError.status} · {h.lastError.message ?? "—"}</p>
        </div>
      )}

      {/*
        Точка возобновления показывается нарочно: именно с неё получатель
        продолжает после обрыва связи, и когда он говорит «мы всё потеряли»,
        сверяют первым делом её.
      */}
      {h.lastCursor && (
        <p className="set-hint" title={h.lastCursor}>
          {t("Точка возобновления", "Davom etish nuqtasi")}: <span className="font-data">{h.lastCursor.slice(0, 40)}…</span>
        </p>
      )}

      <div className="set-acts">
        <button type="button" className="neo-btn" onClick={() => setShowLog(v => !v)} aria-expanded={showLog}>
          {showLog ? t("Скрыть обращения", "So'rovlarni yashirish") : t("Показать обращения", "So'rovlarni ko'rsatish")}
        </button>
      </div>

      {showLog && (logQ.isLoadingError ? (
        <SectionNotice kind="error" message={errorText(logQ.error)} onRetry={() => void logQ.refetch()} />
      ) : !logQ.data ? <SetWait rows={3} /> : logQ.data.length === 0 ? (
        <p className="set-hint">{t("Обращений не было", "So'rovlar bo'lmagan")}</p>
      ) : phone ? (
        <div className="list-flat">
          {logQ.data.map(r => (
            <RowCard key={r.id} title={mode(r.mode)} value={r.httpStatus} tone={r.httpStatus >= 300 ? "danger" : undefined}
              note={`${sec(r.createdAt)} · ${t("строк", "qator")} ${r.rows}${r.totalCount != null ? ` ${t("из", "/")} ${r.totalCount}` : ""} · ${r.durationMs} ${t("мс", "ms")}`} />
          ))}
        </div>
      ) : (
        <table className="report-table" data-top="">
          <thead>
            <tr>
              <th>{t("Когда", "Qachon")}</th><th>{t("Режим", "Rejim")}</th><th className="num">{t("Ответ", "Javob")}</th>
              <th className="num">{t("Строк", "Qator")}</th><th className="num">{t("Всего", "Jami")}</th><th className="num">{t("Мс", "Ms")}</th>
            </tr>
          </thead>
          <tbody>
            {logQ.data.map(r => (
              <tr key={r.id}>
                <td>{sec(r.createdAt)}</td>
                <td data-quiet="">{mode(r.mode)}</td>
                <td className="num"><b style={r.httpStatus >= 300 ? { color: "var(--color-danger-text)" } : undefined}>{r.httpStatus}</b></td>
                <td className="num">{r.rows}</td>
                <td className="num" data-quiet="">{r.totalCount ?? "—"}</td>
                <td className="num" data-quiet="">{r.durationMs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </FieldGroup>
  );
}
