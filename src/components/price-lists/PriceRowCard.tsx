import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslate } from "@/i18n";
import type { PriceRow } from "@/lib/price-sheet";

/**
 * Товар прайс-листа на телефоне: имя, поле цены и три числа рядом.
 *
 * Таблица в 860 точек показывала на телефоне название и одну колонку, а
 * сама цена, ради которой страницу открыли, пряталась справа.
 */
export function PriceRowCard({ row, input, cardPrice, toCard, margin, loss, cost, onClear }: {
  row: PriceRow; input: ReactNode; cardPrice: string; toCard: ReactNode; margin: ReactNode;
  /** Продажа ниже себестоимости: на телефоне подсказки при наведении нет, пишем словами. */
  loss: boolean; cost: string; onClear?: () => void;
}) {
  const t = useTranslate();
  return (
    <div className="row-card sheet-card price-card" data-testid={`price-row-${row.productId}`}>
      <div className="row-card-body">
        <div className="sheet-card-head">
          <span className="sheet-title">
            <b>{row.name}</b>
            <small>{[row.code, row.category, row.tiers > 0 && t(`ступеней: ${row.tiers}`, `pog'onalar: ${row.tiers}`)].filter(Boolean).join(" · ")}</small>
          </span>
          {onClear && <button type="button" className="sheet-remove" onClick={onClear} aria-label={t("Убрать свою цену", "O'z narxini olib tashlash")}><X size={17} /></button>}
        </div>
        <div className="price-card-row">
          <label className="field" data-main=""><span>{t("Цена в списке", "Ro'yxatdagi narx")}</span>{input}</label>
          <dl>
            <div><dt>{t("Карточка", "Karta")}</dt><dd>{cardPrice}</dd></div>
            <div><dt>{t("К карточке", "Kartaga")}</dt><dd>{toCard}</dd></div>
            <div data-tone={loss ? "danger" : undefined}><dt>{t("Маржа", "Marja")}</dt><dd>{margin}</dd></div>
          </dl>
        </div>
        {loss && <p className="price-card-loss">{t(`Ниже себестоимости: ${cost}`, `Tannarxdan past: ${cost}`)}</p>}
      </div>
    </div>
  );
}
