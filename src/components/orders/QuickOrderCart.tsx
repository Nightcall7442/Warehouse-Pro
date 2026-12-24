import { useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useTranslate } from "@/i18n";
import type { QuickOrderLine } from "@/lib/quick-order";

/**
 * The quantity, typed rather than clicked.
 *
 * The steppers stay — they are the right tool for "one more" — but a
 * distributor ordering fifty units was pressing plus fifty times. The number
 * between them is now the input.
 *
 * It keeps its own draft while focused, because committing on every keystroke
 * makes the field impossible to edit: clearing it to type a new number would
 * pass 0 upward, and 0 removes the line from the cart. So an empty box is a
 * legal intermediate state, and only a real number is passed on. Leaving the
 * box empty falls back to 1 on blur — removing a line is what the trash button
 * is for, and it should not happen because someone tabbed away mid-edit.
 */
function QtyInput({ value, onChange, label }: {
  value: number; onChange: (qty: number) => void; label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={draft ?? String(value)}
      onFocus={e => e.currentTarget.select()}
      onChange={e => {
        // Digits only: a stray letter or minus would otherwise sit in the box
        // looking accepted while the cart quietly kept the old number.
        const digits = e.target.value.replace(/\D/g, "").slice(0, 5);
        setDraft(digits);
        if (digits !== "") onChange(Number(digits));
      }}
      onBlur={() => {
        if (draft === "" || draft === "0") onChange(1);
        setDraft(null);
      }}
      onKeyDown={e => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/** Корзина быстрого заказа: количество правится на месте, итог — под строками. */
export function QuickOrderCart({ lines, freeOf, total, currency, onQty }: {
  lines: QuickOrderLine[];
  /** Свободный остаток строки; NaN — каталог ещё не ответил. */
  freeOf: (line: QuickOrderLine) => number;
  total: number;
  currency: string;
  /** Ноль убирает строку. */
  onQty: (productId: number, qty: number) => void;
}) {
  const t = useTranslate();
  return (
    <div className="pick-box cart-box">
      <div>
        {lines.map(line => {
          /*
            Строка повтора может просить больше, чем лежит: руками такую не
            набрать («+» глохнет на нуле), а повтор кладёт прошлое количество
            как есть. Сервер откажет всему заказу — пометка говорит об этом до
            «Создать».
          */
          const free = freeOf(line);
          return (
            <div key={line.productId} className="cart-row">
              <b>{line.name}</b>
              <button type="button" className="sheet-remove" aria-label={t("Убрать", "Olib tashlash")} onClick={() => onQty(line.productId, 0)}><Trash2 size={16} /></button>
              <p>
                {line.unitPrice.toLocaleString("ru")} × {line.quantity}
                {Number.isFinite(free) && line.quantity > free && (
                  <small data-testid={`quick-order-short-${line.productId}`}>{t(`на складе ${free}`, `omborda ${free}`)}</small>
                )}
              </p>
              <span className="stepper">
                <button type="button" aria-label={t("Меньше", "Kamaytirish")} onClick={() => onQty(line.productId, line.quantity - 1)}><Minus size={15} /></button>
                <QtyInput value={line.quantity} onChange={qty => onQty(line.productId, qty)} label={t("Количество", "Miqdori")} />
                <button type="button" aria-label={t("Больше", "Ko'paytirish")} onClick={() => onQty(line.productId, line.quantity + 1)}><Plus size={15} /></button>
              </span>
            </div>
          );
        })}
        {lines.length === 0 && <p className="pick-empty">{t("Пусто", "Bo'sh")}</p>}
      </div>
      <div className="sums"><p data-total=""><span>{t("Итого", "Jami")}</span><b>{total.toLocaleString("ru")} {currency}</b></p></div>
    </div>
  );
}
