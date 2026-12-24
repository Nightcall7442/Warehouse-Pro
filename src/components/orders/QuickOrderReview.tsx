import { Store } from "lucide-react";
import { PremiumSelect } from "@/components/PremiumSelect";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { useTranslate } from "@/i18n";
import { plural } from "@/lib/plural";
import type { QuickOrderLine } from "@/lib/quick-order";

export type QuickPayment = "cash" | "card" | "transfer" | "debt";

/** Шаг 2: что, кому и за сколько — перед созданием заказа. */
export function QuickOrderReview({ shopName, lines, currency, subtotal, total, discount, onDiscount, payment, onPayment, notes, onNotes }: {
  shopName: string | undefined;
  lines: QuickOrderLine[];
  currency: string;
  subtotal: number;
  total: number;
  discount: string;
  onDiscount: (value: string) => void;
  payment: QuickPayment;
  onPayment: (value: QuickPayment) => void;
  notes: string;
  onNotes: (value: string) => void;
}) {
  const t = useTranslate();
  const sum = (n: number) => `${n.toLocaleString("ru")} ${currency}`;
  return (
    <>
      <div>
        <p className="modal-section">{t("Товары", "Tovarlar")}</p>
        <div className="pick-box" data-h="free">
          <div className="line-row" data-sum="">
            <Store size={17} aria-hidden />
            <span><b>{shopName}</b></span>
            <small>{lines.length} {t(plural(lines.length, "позиция", "позиции", "позиций"), "pozitsiya")}</small>
          </div>
          {lines.map(i => (
            <div key={i.productId} className="line-row">
              <span><b>{i.name}</b><small>{i.unitPrice.toLocaleString("ru")} × {i.quantity}</small></span>
              <strong>{(i.unitPrice * i.quantity).toLocaleString("ru")}</strong>
            </div>
          ))}
        </div>
      </div>

      <div>
        <p className="modal-section">{t("Оплата", "To'lov")}</p>
        <div className="doc-fields">
          <label className="field">
            <span>{t("Способ оплаты", "To'lov usuli")}</span>
            <PremiumSelect
              value={payment}
              onChange={v => onPayment(v as QuickPayment)}
              options={[
                { value: "cash", label: t("Наличные", "Naqd") },
                { value: "card", label: t("Карта", "Karta") },
                { value: "transfer", label: t("Перечисление", "O'tkazma") },
                { value: "debt", label: t("В долг", "Qarzga") },
              ]}
              width="100%"
            />
          </label>
          <label className="field">
            <span>{t("Скидка (%)", "Chegirma (%)")}</span>
            <DecimalInput className="neo-input" value={discount} onValueChange={onDiscount} />
          </label>
          <label className="field" data-wide="">
            <span>{t("Примечание", "Izoh")}</span>
            <textarea className="neo-input" rows={2} value={notes} onChange={e => onNotes(e.target.value)} placeholder={t("Дополнительная информация…", "Qo'shimcha ma'lumot…")} />
          </label>
        </div>
      </div>

      <div className="sums">
        {total !== subtotal && (
          <>
            <p><span>{t("Подитог", "Oraliq summa")}</span><b>{sum(subtotal)}</b></p>
            <p><span>{t("Скидка", "Chegirma")}</span><b data-tone="success">−{sum(subtotal - total)}</b></p>
          </>
        )}
        <p data-total=""><span>{t("Итого к оплате", "Jami to'lovga")}</span><b>{sum(total)}</b></p>
      </div>
    </>
  );
}
