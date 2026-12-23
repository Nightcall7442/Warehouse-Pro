import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import type { SheetRow } from "@/lib/arrival-sheet";

/**
 * Строка прихода на телефоне.
 *
 * При разгрузке с телефоном в руке нужно одно: сколько пришло. Поэтому
 * крупно — «По накладной» и «Пришло», а цены, партия и срок — под строкой с
 * итогом, раскрываются нажатием. Таблица в тысячу точек шириной показывала
 * на телефоне название и полтора столбца.
 */
export function ArrivalRowCard({ index, row, readOnly, sum, markup, open, onToggle, parts }: {
  index: number; row: SheetRow; readOnly?: boolean; sum: number; markup: string; open: boolean; onToggle: () => void;
  parts: Record<"expected" | "quantity" | "boxes" | "mark" | "cost" | "sale" | "batch" | "expires" | "expiry" | "remove", ReactNode>;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const unit = unitShort(row.unit);
  const plain = (v: string) => Number(v).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
  const prices = [row.costPrice && plain(row.costPrice), row.sellingPrice && plain(row.sellingPrice)].filter(Boolean).join(" → ");
  const lot = [row.batchNumber && t(`партия ${row.batchNumber}`, `partiya ${row.batchNumber}`), row.expiresAt && t(`до ${row.expiresAt.split("-").reverse().join(".")}`, `${row.expiresAt.split("-").reverse().join(".")} gacha`)].filter(Boolean).join(" · ");

  return (
    <div className="row-card sheet-card" data-testid={`arrival-row-${index}`}>
      <div className="row-card-body">
        <div className="sheet-card-head">
          <span className="sheet-no">{index + 1}</span>
          <span className="sheet-title"><b>{row.name}</b><small>{[row.code, unit].filter(Boolean).join(" · ")}</small></span>
          {parts.remove}
        </div>

        {readOnly ? (
          <div className="sheet-card-facts">
            <span><b>{row.quantity ? formatQty(row.quantity) : "0"}</b> {unit}</span>
            {row.expected && <span>{t("по накладной", "hujjatda")} {formatQty(row.expected)}</span>}
            {parts.mark}
          </div>
        ) : (
          <div className="sheet-card-count">
            <label className="field"><span>{t("По накладной", "Hujjatda")}</span>{parts.expected}</label>
            {parts.boxes && <label className="field"><span>{t("Упаковок", "Qadoq")}</span>{parts.boxes}</label>}
            <label className="field" data-main=""><span>{t("Пришло", "Keldi")}</span>{parts.quantity}</label>
            {parts.mark}
          </div>
        )}

        {readOnly ? (
          <div className="row-card-note">{[prices, markup, lot].filter(Boolean).join(" · ")}{parts.expiry}{sum > 0 && <b className="sheet-card-sum">{fmt(sum)}</b>}</div>
        ) : <>
          <button type="button" className="sheet-card-more" onClick={onToggle} aria-expanded={open} data-testid={`arrival-more-${index}`}>
            <span>{prices || t("Цены, партия, срок", "Narxlar, partiya, muddat")}{markup && ` · ${markup}`}{lot && <small>{lot}</small>}</span>
            {!open && parts.expiry}
            {sum > 0 && <b>{fmt(sum)}</b>}
            <ChevronDown size={17} style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : undefined, transition: "transform .15s ease" }} />
          </button>
          {open && (
            <div className="sheet-card-rest">
              <label className="field"><span>{t("Закупка", "Xarid")}</span>{parts.cost}</label>
              <label className="field"><span>{t("Продажа", "Sotuv")}</span>{parts.sale}</label>
              <label className="field"><span>{t("Партия", "Partiya")}</span>{parts.batch}</label>
              <label className="field"><span>{t("Годен до", "Muddati")}</span>{parts.expires}</label>
            </div>
          )}
        </>}
      </div>
    </div>
  );
}
