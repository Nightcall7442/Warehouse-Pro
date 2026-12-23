import { AlertTriangle, SlidersHorizontal, Trash2 } from "lucide-react";
import { formatQty } from "@/lib/format";
import { useTranslate } from "@/i18n";

/**
 * Товар на складе, телефон: название и сколько свободно — первой строкой.
 *
 * Прежняя карточка ставила три числа одинаковой величины с подписями в 10
 * точек, а кнопки «Скорр.» и удаления отбирали место у названия. Теперь одно
 * число главное, остальные — подписью; на экран встаёт вдвое больше товаров.
 */
export function StockPhoneCard({ name, category, available, reserved, total, unit, low, onAdjust, onDelete, deleting }: {
  name: string; category?: string | null; available: string | number | null; reserved: string | number | null; total: string | number | null;
  unit: string; low: boolean; onAdjust?: () => void; onDelete?: () => void; deleting?: boolean;
}) {
  const t = useTranslate();
  return (
    <div className="stock-card" data-low={low || undefined}>
      <div className="flex items-baseline justify-between gap-3">
        <b className="stock-card-name">{low && <AlertTriangle size={14} aria-label={t("Ниже порога", "Chegaradan past")} />}{name}</b>
        <span className="stock-card-qty">{formatQty(available)} <small>{unit}</small></span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="stock-card-note">{category ? `${category} · ` : ""}{t("резерв", "zahira")} {formatQty(reserved)} · {t("всего", "jami")} {formatQty(total)}</p>
        <span className="flex gap-1 flex-shrink-0">
          {onAdjust && <button type="button" className="row-btn row-btn-main" style={{ width: 40, height: 40, padding: 0 }} onClick={onAdjust} aria-label={`${t("Скорректировать остаток", "Qoldiqni tuzatish")}: ${name}`}><SlidersHorizontal size={16} /></button>}
          {onDelete && <button type="button" className="row-btn row-btn-danger" style={{ width: 40, height: 40 }} onClick={onDelete} disabled={deleting} aria-label={`${t("Удалить товар", "Mahsulotni o'chirish")}: ${name}`}><Trash2 size={16} /></button>}
        </span>
      </div>
    </div>
  );
}
