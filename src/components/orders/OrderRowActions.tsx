import { Check, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { useTranslate } from "@/i18n";
import { OPEN_STATUSES } from "./theme-tokens";

/**
 * Действия в строке заказа: взять в работу, выполнить, удалить, восстановить.
 *
 * На планшете слова не помещаются — остаются значки, слово уходит в подсказку.
 */
export function OrderRowActions({ order: o, isOperatorOrCeo, canDelete, compact, busy, onStart, onComplete, onDelete, onRestore }: {
  order: { id: number; status: string; deletedAt?: unknown };
  isOperatorOrCeo: boolean; canDelete: boolean; compact: boolean;
  /** Эта строка сейчас записывается: второе нажатие не нужно. */
  busy: boolean;
  onStart: () => void; onComplete: () => void; onDelete: () => void; onRestore: () => void;
}) {
  const t = useTranslate();
  const remove = canDelete && (
    <button type="button" className="row-btn row-btn-danger" onClick={onDelete} disabled={busy} aria-label={t("Удалить заказ", "Buyurtmani o'chirish")}>
      <Trash2 size={15} />
    </button>
  );

  if (o.deletedAt) {
    return canDelete ? (
      <button type="button" className="row-btn" style={{ color: "var(--color-success-text)" }} onClick={onRestore} disabled={busy}>
        <RotateCcw size={15} />{t("Восстановить", "Tiklash")}
      </button>
    ) : null;
  }

  if (OPEN_STATUSES.includes(o.status)) {
    /*
      «В работу» и «Выполнен» меняют статус, а order.updateStatus —
      operatorQuery. Супервайзер видел обе кнопки и получал отказ: первая
      сразу, вторая — уже после заполнения окна приёмки.
    */
    if (!isOperatorOrCeo) return null;
    const start = t("В работу", "Jarayonga");
    const done = t("Выполнен", "Bajarildi");
    return (
      <div className="cell-actions">
        {o.status === "new" && (
          <button type="button" className="row-btn" onClick={onStart} disabled={busy} aria-label={start} title={compact ? start : undefined}>
            {compact ? <RefreshCw size={15} /> : start}
          </button>
        )}
        <button type="button" className="row-btn row-btn-main" onClick={onComplete} disabled={busy} aria-label={done} title={compact ? done : undefined}>
          <Check size={15} strokeWidth={2.5} />{!compact && done}
        </button>
        {remove}
      </div>
    );
  }

  const deletable = o.status === "new" || o.status === "processing" || o.status === "cancelled";
  return (deletable && remove) || null;
}
