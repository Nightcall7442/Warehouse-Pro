import { memo } from "react";
import { AlertCircle, Boxes, CheckSquare, Scale, Square, Tag, Trash2 } from "lucide-react";
import { ProductPhoto } from "./ProductPhoto";
import { formatQty } from "@/lib/format";
import { isLowStock } from "@/lib/low-stock";
import { unitShort } from "@/lib/units";
import { useTranslate } from "@/i18n";

export interface ProductCardProps {
  p: Record<string, unknown>;
  onClick: () => void;
  onDelete?: (id: number) => void;
  selected?: boolean;
  onToggleSelect?: () => void;
  lang: string;
  fmt: (v: string | number, opts?: { decimals?: number }) => string;
}

/**
 * Строка товара — та же, что строка магазина (shops/ShopCard).
 *
 * Владелец сравнил два списка и сказал «сделай товары как магазины». Разница
 * была в трёх вещах: плашка 80 точек с обводкой против 96 без неё; своя тень
 * и своя рамка выделения против .neo-card, который отзывается на наведение
 * как всё приложение; и ряд из четырёх плашек-«чипов» под названием, где
 * остаток стоял вперемешку с категорией и кнопкой удаления.
 *
 * Строка делится на три части: ЧТО, ИТОГ, ДЕЙСТВИЕ. Слева — название, код и
 * сведения строчкой со значками, как адрес и телефон у точки. Справа один
 * правый край: цена, под ней себестоимость, под ней остаток. Остаток
 * повышает голос только когда есть что сказать — ниже точки дозаказа или
 * ноль; обычный остаток — тихая цифра. Удаление вынесено за итог отдельной
 * кнопкой: это действие, а не сведение.
 */
export const ProductCard = memo(function ProductCard({ p, onClick, onDelete, selected, onToggleSelect, lang, fmt }: ProductCardProps) {
  const t = useTranslate();
  const name = String(p.name ?? "");
  const available = Number(p.available ?? 0);
  const low = isLowStock(available, p.reorderPoint);
  const empty = !(available > 0);
  // Короткая единица: «134 шт», а не «134 штук» — в строке она стоит трижды.
  const u = unitShort(p.unit as string, lang);
  const packSize = Number(p.packSize ?? 0);
  const money = (v: unknown) => fmt(String(v), { decimals: Number(v) % 1 ? 2 : 0 });

  return (
    <div className="neo-card wide-row" data-testid="product-row" data-selected={selected || undefined} role="link" tabIndex={0} onClick={onClick}
      onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) onClick(); }}>
      {onToggleSelect && (
        <button type="button" className="wide-row-check" role="checkbox" aria-checked={!!selected} aria-label={`${t("Выбрать", "Tanlash")}: ${name}`} onClick={e => { e.stopPropagation(); onToggleSelect(); }}>
          {selected ? <CheckSquare size={20} color="var(--color-primary-text)" /> : <Square size={20} />}
        </button>
      )}
      <ProductPhoto productId={p.id as number} productName={name} photoUrl={p.photoUrl as string} size="lg" />

      {/* ЧТО */}
      <div className="wide-row-main">
        <b>{name}</b>
        {p.code ? <small>{String(p.code)}</small> : null}
        <div className="wide-row-facts">
          {p.category ? <span><Tag size={12} />{String(p.category)}</span> : null}
          {packSize > 0 && <span><Boxes size={12} />1 {String(p.packLabel || t("упаковка", "qadoq"))} = {formatQty(packSize)} {u}</span>}
          {/* «1 кг = 1 кг» ничего не говорит: масса показывается, только когда единица — не килограмм или вес не единица. */}
          {Number(p.unitWeight) > 0 && !(p.unit === "kg" && Number(p.unitWeight) === 1) && (
            <span><Scale size={12} />1 {u} = {formatQty(p.unitWeight as number, 3)} {t("кг", "kg")}</span>
          )}
        </div>
      </div>

      {/* ИТОГ — один правый край */}
      <div className="wide-row-sum">
        <strong>{money(p.unitPrice)}</strong>
        {Number(p.costPrice) > 0 && <small>{t("себест.", "tannarx")} {money(p.costPrice)}</small>}
        {empty || low
          ? <span className="wide-row-alert"><AlertCircle size={13} />{empty ? t("нет на складе", "omborda yo'q") : `${formatQty(available)} ${u} · ${t("мало", "kam")}`}</span>
          : <span>{formatQty(available)} {u}</span>}
      </div>

      {/* ДЕЙСТВИЕ — только тем, кому его позволит сервер: onDelete не
          передаётся, когда прав нет. */}
      {onDelete && (
        <button type="button" className="wide-row-act" aria-label={t("Удалить", "O'chirish")} title={t("Удалить", "O'chirish")} onClick={e => { e.stopPropagation(); onDelete(Number(p.id)); }}><Trash2 size={17} /></button>
      )}
    </div>
  );
});
