import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { PremiumSelect } from "@/components/PremiumSelect";
import { RowCard } from "@/components/RowCard";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { SectionNotice } from "@/components/SectionNotice";

type Status = "" | "pending" | "failed" | "skipped" | "done";

/** Журнал обмена с 1С: что ушло, что встало и почему; «Повторить» — у того, что встало. */
export function OneCJournal({ onChanged }: { onChanged: () => void }) {
  const t = useTranslate();
  const phone = useIsMobile();
  const [status, setStatus] = useState<Status>("");
  const journalQ = trpc.onec.journal.list.useQuery({ status: status || undefined, limit: 100 }, { retry: false });
  const metricsQ = trpc.onec.metrics.useQuery();
  const retry = trpc.onec.journal.retry.useMutation({ onSuccess: onChanged, onError: (e) => notify.error(errorText(e)) });

  const STATUS_LABEL: Record<string, string> = {
    pending: t("в очереди", "navbatda"), done: t("выгружено", "yuklandi"), failed: t("отказ", "xato"), skipped: t("ждёт решения", "qaror kutmoqda"),
  };
  const ENTITY_LABEL: Record<string, string> = { order: t("заказ", "buyurtma"), payment: t("оплата", "to'lov"), product: t("товар", "mahsulot"), counterparty: t("контрагент", "kontragent") };
  const TONE: Record<string, "danger" | "success" | "warning"> = { failed: "danger", done: "success", skipped: "warning" };
  const rows = journalQ.data?.rows ?? [];
  type Row = (typeof rows)[number];

  const what = (r: Row) => `${ENTITY_LABEL[r.entityType] ?? r.entityType} #${r.entityId}`;
  const again = (r: Row) => (r.status === "failed" || r.status === "skipped") && (
    <button type="button" className="row-btn" disabled={retry.isPending} onClick={() => retry.mutate({ id: r.id })}>
      <RotateCcw size={15} />{t("Повторить", "Qayta")}
    </button>
  );

  return (
    <>
      <div className="set-group-head set-journal">
        <h3>{t("Журнал обмена", "Almashinuv jurnali")}</h3>
        <PremiumSelect value={status} width={phone ? "100%" : "200px"} onChange={v => setStatus(v as Status)} aria-label={t("Состояние", "Holat")}
          options={[{ value: "", label: t("все записи", "barcha yozuvlar") }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]} />
      </div>
      {journalQ.isLoadingError ? (
        <SectionNotice kind="error" message={errorText(journalQ.error)} onRetry={() => void journalQ.refetch()} />
      ) : journalQ.data && rows.length === 0 ? (
        <p className="set-hint">{t("Пусто. Заказы попадают сюда после доставки, при следующем обмене.", "Bo'sh. Buyurtmalar yetkazilgach, keyingi almashinuvda tushadi.")}</p>
      ) : phone ? (
        <div className="list-flat">
          {rows.map(r => (
            <RowCard key={r.id} title={what(r)} value={STATUS_LABEL[r.status] ?? r.status} tone={TONE[r.status]}
              note={<>{t("попыток", "urinish")} {r.attempts}{r.lastError ? ` · ${r.lastError}` : ""}</>}>{again(r)}</RowCard>
          ))}
        </div>
      ) : rows.length > 0 && (
        <table className="report-table" data-top="">
          <thead><tr><th>{t("Что", "Nima")}</th><th>{t("Состояние", "Holat")}</th><th className="num">{t("Попыток", "Urinish")}</th><th>{t("Почему", "Nega")}</th><th /></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td style={{ whiteSpace: "nowrap" }}><b>{what(r)}</b></td>
                <td style={{ whiteSpace: "nowrap", color: TONE[r.status] && `var(--color-${TONE[r.status]}-text)` }}>{STATUS_LABEL[r.status] ?? r.status}</td>
                <td className="num" data-quiet="">{r.attempts}</td>
                <td data-quiet="" style={{ overflowWrap: "anywhere" }}>{r.lastError ?? ""}</td>
                <td className="num">{again(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Счётчики обмена — для разбора, когда «встало». */}
      {metricsQ.data && Object.keys(metricsQ.data).length > 0 && (
        <details className="set-details">
          <summary>{t("Счётчики обмена", "Almashinuv hisoblagichlari")}</summary>
          <div className="report-rows">
            {Object.entries(metricsQ.data).map(([name, m]) => <div key={name}><b>{name}</b><span>{m.lastValue} ({m.count})</span></div>)}
          </div>
        </details>
      )}
    </>
  );
}
