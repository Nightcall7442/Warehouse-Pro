import { AlertCircle, CheckSquare, Square, Trash2 } from "lucide-react";
import { formatQty } from "@/lib/format";
import { isLowStock } from "@/lib/low-stock";
import { unitShort } from "@/lib/units";
import { useTranslate } from "@/i18n";
import { ProductPhoto } from "./ProductPhoto";
import type { ProductCardProps } from "./ProductCard";

/**
 * Товар на телефоне: название целиком, под ним код и категория, ниже — цена и
 * остаток.
 *
 * Строка большого экрана ставила рядом галочку, фото в 96 точек, цену и
 * корзину — и на названии оставалось две точки ширины: товара в списке
 * товаров не было видно вовсе.
 */
export function ProductPhoneCard({ p, onClick, onDelete, selected, onToggleSelect, lang, fmt }: ProductCardProps) {
  const t = useTranslate();
  const available = Number(p.available ?? 0);
  const empty = !(available > 0);
  const low = isLowStock(available, p.reorderPoint);
  const u = unitShort(p.unit as string, lang);
  const pack = Number(p.packSize ?? 0);
  const money = (v: unknown) => fmt(String(v), { decimals: Number(v) % 1 ? 2 : 0 });
  const about = [p.code, p.category, pack > 0 && `1 ${p.packLabel || t("упаковка", "qadoq")} = ${formatQty(pack)} ${u}`].filter(Boolean).join(" · ");

  return (
    <div className="row-card product-phone" data-testid="product-row" data-selected={selected || undefined} role="link" tabIndex={0} onClick={onClick}
      onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) onClick(); }}>
      {onToggleSelect && (
        <button type="button" className="product-phone-check" role="checkbox" aria-checked={!!selected}
          aria-label={`${t("Выбрать", "Tanlash")}: ${String(p.name)}`} onClick={e => { e.stopPropagation(); onToggleSelect(); }}>
          {selected ? <CheckSquare size={20} color="var(--color-primary-text)" /> : <Square size={20} color="var(--color-text-tertiary)" />}
        </button>
      )}
      <ProductPhoto productId={p.id as number} productName={String(p.name ?? "")} photoUrl={p.photoUrl as string} size="md" />
      <div className="row-card-body">
        <div className="row-card-top">
          <b className="row-card-title">{String(p.name)}</b>
          {onDelete && (
            <button type="button" className="product-phone-delete" aria-label={`${t("Удалить", "O'chirish")}: ${String(p.name)}`}
              onClick={e => { e.stopPropagation(); onDelete(Number(p.id)); }}><Trash2 size={16} /></button>
          )}
        </div>
        {about && <div className="row-card-note">{about}</div>}
        <div className="product-phone-foot">
          <span className="product-phone-price">{money(p.unitPrice)}</span>
          {empty || low
            ? <span className="product-phone-low"><AlertCircle size={12} />{empty ? t("нет на складе", "omborda yo'q") : `${formatQty(available)} ${u} · ${t("мало", "kam")}`}</span>
            : <span className="product-phone-stock">{formatQty(available)} {u}</span>}
        </div>
        {Number(p.costPrice) > 0 && <div className="product-phone-cost">{t("себест.", "tannarx")} {money(p.costPrice)}</div>}
      </div>
    </div>
  );
}
