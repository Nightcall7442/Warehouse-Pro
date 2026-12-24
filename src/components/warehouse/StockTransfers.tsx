import { useState } from "react";
import { ArrowLeftRight, ArrowRight, Check, Loader2, Plus, Truck } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { format } from "@/lib/business-time";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { notify } from "@/lib/toast";
import { unitShort } from "@/lib/units";
import { TransferWindow, type TransferWarehouse } from "./TransferWindow";

/** Столько последних строк отдаёт сервер; дальше — «Движение товара» в отчётах. */
const LAST = 100;

/**
 * Перемещения между складами — документ в один шаг.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 * Одно перемещение — один товар; «создать», потом «принять» на другом складе;
 * между шагами товар нигде; только директор. Владелец: «цепочка раздражает».
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 * Откуда → куда, список позиций с остатком склада-отправителя рядом, одна
 * кнопка «Провести» (TransferWindow). Товар сразу на складе-получателе. Делает
 * директор или оператор с правом «Править остатки» (warehouse.adjust).
 *
 * Строки, застрявшие «в пути» до этой правки, показываются отдельно с кнопкой
 * «Провести» — чтобы ничего не потерялось при переходе.
 */
export function StockTransfers({ warehouses, canTransfer = true }: { warehouses: TransferWarehouse[]; canTransfer?: boolean }) {
  const { lang } = useLang();
  const t = useTranslate();
  const isMobile = useIsMobile();
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);

  const listQ = trpc.warehouseMulti.listTransfers.useQuery({ status: "all", limit: LAST });

  const refresh = () => {
    utils.warehouseMulti.listTransfers.invalidate();
    // Остаток изменился на обоих складах — список и сравнение обязаны это показать.
    utils.warehouseMulti.getStock.invalidate();
    utils.warehouse.valuation.invalidate();
  };
  const complete = trpc.warehouseMulti.completeTransfer.useMutation({
    onSuccess: () => { notify.success(t("Перемещение проведено", "Ko'chirish o'tkazildi")); refresh(); },
    onError: e => notify.error(errorText(e)),
  });

  const rows = listQ.data ?? [];
  const pending = rows.filter(r => r.status === "pending");
  const done = rows.filter(r => r.status !== "pending");
  type Row = (typeof rows)[number];

  const nameOf = (id: number, fallback: string | null) => warehouses.find(w => w.id === id)?.name ?? fallback ?? String(id);
  const way = (r: Row) => (
    <span className="way">{nameOf(r.fromWarehouseId, r.fromName)}<ArrowRight size={13} aria-label={t("на", "ga")} />{nameOf(r.toWarehouseId, r.toName)}</span>
  );
  const amount = (r: Row) => `${formatQty(r.quantity)}${r.unit ? ` ${unitShort(r.unit, lang)}` : ""}`;
  const when = (r: Row) => format(new Date(r.completedAt ?? r.createdAt), "dd.MM.yyyy HH:mm");
  const busy = (r: Row) => complete.isPending && complete.variables?.transferId === r.id;

  return (
    <div className="stock-stack">
      {/* Застрявшие «в пути» — только если такие есть. */}
      {pending.length > 0 && (
        <SectionCard icon={Truck} color="orange" testId="transfer-pending"
          title={t("В пути", "Yo'lda")}
          note={t("Заведены до перехода на документы и ждут проведения", "Hujjatlarga o'tishdan oldin yaratilgan, o'tkazishni kutmoqda")}>
          <div className="list-flat">
            {pending.map(r => (
              <RowCard key={r.id} title={r.productName} value={amount(r)} note={way(r)}>
                {canTransfer && (
                  <span className="row-card-actions">
                    <button type="button" className="row-btn row-btn-main" onClick={() => complete.mutate({ transferId: r.id })} disabled={complete.isPending}>
                      {busy(r) ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}{t("Провести", "O'tkazish")}
                    </button>
                  </span>
                )}
              </RowCard>
            ))}
          </div>
        </SectionCard>
      )}

      <SectionCard icon={ArrowLeftRight} color="blue"
        title={t("Перемещения", "Ko'chirishlar")}
        note={t("Один документ: откуда, куда, позиции. Товар сразу на складе-получателе.", "Bitta hujjat: qayerdan, qayerga, pozitsiyalar. Mahsulot darhol qabul qiluvchi omborda.")}
        actions={canTransfer && (
          <button type="button" className="neo-btn-primary card-main" onClick={() => setOpen(true)} data-testid="transfer-new">
            <Plus size={17} /> {t("Новое перемещение", "Yangi ko'chirish")}
          </button>
        )}>
        {listQ.isError ? (
          <SectionNotice kind="error" message={t("Не удалось загрузить перемещения", "Ko'chirishlarni yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
        ) : listQ.isLoading ? (
          <div className="rows-wait" aria-busy><i /><i /><i /></div>
        ) : done.length === 0 ? (
          <SectionNotice kind="empty" message={t("Перемещений пока не было", "Hali ko'chirishlar bo'lmagan")} />
        ) : isMobile ? (
          <div className="list-flat" data-testid="transfer-history">
            {done.map(r => (
              <RowCard key={r.id} title={r.productName} value={amount(r)} note={way(r)}>
                <span>{when(r)}</span>
                {r.notes && <span>{r.notes}</span>}
              </RowCard>
            ))}
          </div>
        ) : (
          <table className="report-table" data-testid="transfer-history">
            <thead>
              <tr>
                <th>{t("Дата", "Sana")}</th>
                <th>{t("Товар", "Mahsulot")}</th>
                <th>{t("Откуда и куда", "Qayerdan va qayerga")}</th>
                <th className="num">{t("Количество", "Miqdor")}</th>
              </tr>
            </thead>
            <tbody>
              {done.map(r => (
                <tr key={r.id}>
                  <td data-quiet="" className="whitespace-nowrap">{when(r)}</td>
                  <td><b>{r.productName}</b>{r.notes && <small>{r.notes}</small>}</td>
                  <td>{way(r)}</td>
                  <td className="num"><b>{amount(r)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length >= LAST && (
          <p className="how-counted">
            {t(`Показаны последние ${LAST}. Более ранние — в «Отчётах», раздел движения товара.`, `Oxirgi ${LAST} tasi ko'rsatilgan. Oldingilari — «Hisobotlar»da, tovar harakati bo'limida.`)}
          </p>
        )}
      </SectionCard>

      {open && (
        <TransferWindow warehouses={warehouses} onClose={() => setOpen(false)}
          onDone={count => {
            notify.success(t(`Перемещение проведено: позиций ${count}`, `Ko'chirish o'tkazildi: ${count} pozitsiya`));
            refresh();
            setOpen(false);
          }} />
      )}
    </div>
  );
}
