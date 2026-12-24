import { ArrowDown, ArrowUp, Minus, Plus, ShoppingCart, Trash2, X } from "lucide-react";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { formatQty } from "@/lib/format";
import { QuantityInput } from "@/components/ui/DecimalInput";
import { unitLabel } from "./types";
import type { OrderItem } from "./types";

/**
 * Корзина нового заказа — одна разметка на два места: колонка рядом с товарами
 * на большом экране и шторка снизу на телефоне. Отличаются крестиком и меткой
 * поля количества: шторка рисуется поверх колонки, а не вместо неё, и с одной
 * меткой сквозная проверка находила бы два поля на одно число.
 *
 * Точное количество набирается именно здесь: на карточке товара только «−» и
 * «+», чтобы телефон не выбрасывал клавиатуру на пол-экрана, пока агент
 * набирает товары один за другим.
 */
export function OrderCart({ items, inSheet, stockOf, onClose, onClear, onStep, onSet, onMove, onRemove }: {
  items: OrderItem[];
  inSheet: boolean;
  /** Остаток по каталогу; товара в нём нет — берём тот, что был при добавлении. */
  stockOf: (productId: number) => number | undefined;
  onClose: () => void;
  onClear: () => void;
  onStep: (productId: number, delta: number) => void;
  onSet: (productId: number, value: string) => void;
  onMove: (productId: number, direction: -1 | 1) => void;
  onRemove: (productId: number) => void;
}) {
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const lines = items.filter(i => i.productId > 0);
  const weightKg = lines.reduce((s, i) => s + Number(i.quantity) * (i.unitWeight || 1), 0);
  const total = lines.reduce((s, i) => s + Number(i.unitPrice) * Number(i.quantity), 0);

  return (
    <>
      <div className="order-cart-head">
        <h3>{t("Корзина", "Savat")}{lines.length > 0 && ` (${lines.length})`}</h3>
        {lines.length > 0 && <button type="button" className="row-btn row-btn-danger row-btn-tall" onClick={onClear}>{t("Очистить", "Tozalash")}</button>}
        {inSheet && <button type="button" className="tool-btn" data-testid="cart-sheet-close" aria-label={t("Закрыть", "Yopish")} onClick={onClose}><X size={18} /></button>}
      </div>

      {lines.length === 0 ? (
        <div className="order-cart-empty">
          <ShoppingCart size={28} />
          <p>{t("Корзина пуста", "Savat bo'sh")}</p>
          <small>{t("Нажмите на товар — он окажется здесь", "Mahsulotni bosing — u shu yerda paydo bo'ladi")}</small>
        </div>
      ) : (
        <>
          <div className="order-cart-lines">
            {lines.map((item, at) => {
              const stock = stockOf(item.productId) ?? Number(item.available);
              const unit = unitLabel(item.unit, lang);
              return (
                <div key={item.productId} className="order-cart-line">
                  <p><b>{item.productName}</b><strong>{fmt((Number(item.unitPrice) * Number(item.quantity)).toFixed(2))}</strong></p>
                  <small>{fmt(item.unitPrice)}/{unit}</small>
                  {/* Просят больше, чем лежит: сервер отклонит весь заказ — говорим до отправки. */}
                  {Number.isFinite(stock) && Number(item.quantity) > stock && (
                    <small data-tone="danger" data-testid={`cart-short-${item.productId}`}>{t(`на складе только ${formatQty(stock)} ${unit}`, `omborda faqat ${formatQty(stock)} ${unit}`)}</small>
                  )}
                  <div>
                    <span className="stepper">
                      <button type="button" aria-label={t("Меньше", "Kamroq")} onClick={() => onStep(item.productId, -1)}><Minus size={16} /></button>
                      {/* Пусто и «0» строку не убирают: с нуля начинается и «0,5». Для этого есть корзина рядом. */}
                      <QuantityInput
                        data-testid={`cart-qty-${item.productId}${inSheet ? "-sheet" : ""}`}
                        aria-label={t("Количество", "Miqdori")}
                        value={Number(item.quantity) || 0} onFocus={e => e.currentTarget.select()} onValueChange={n => onSet(item.productId, n ? String(n) : "")}
                      />
                      <button type="button" aria-label={t("Больше", "Ko'proq")} onClick={() => onStep(item.productId, 1)}><Plus size={16} /></button>
                    </span>
                    {lines.length > 1 && (
                      <span className="order-cart-move">
                        <button type="button" aria-label={t("Выше", "Yuqoriga")} disabled={at === 0} onClick={() => onMove(item.productId, -1)}><ArrowUp size={16} /></button>
                        <button type="button" aria-label={t("Ниже", "Pastga")} disabled={at === lines.length - 1} onClick={() => onMove(item.productId, 1)}><ArrowDown size={16} /></button>
                      </span>
                    )}
                    <button type="button" className="sheet-remove" aria-label={t("Убрать", "Olib tashlash")} onClick={() => onRemove(item.productId)}><Trash2 size={17} /></button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="sums">
            {weightKg > 0 && <p><span>{t("Вес", "Og'irlik")}</span><b>{formatQty(weightKg)} {t("кг", "kg")}</b></p>}
            <p data-total=""><span>{t("Итого", "Jami")}</span><b>{fmt(total.toFixed(2))}</b></p>
          </div>
        </>
      )}
    </>
  );
}
