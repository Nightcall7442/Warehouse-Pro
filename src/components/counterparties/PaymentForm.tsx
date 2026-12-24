import { useState } from "react";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { PayWays } from "@/components/ui/PayWays";
import { SumInput } from "@/components/ui/SumInput";
import { money } from "./constants";

export interface PayableSupply {
  id: number;
  supplyNumber: string;
  supplierName: string;
  currency: string;
  debt: number;
}

export interface PaymentValues {
  supplyId: number;
  amount: string;
  paymentMethod: "cash" | "card" | "transfer";
  notes?: string;
  idempotencyKey: string;
}

/**
 * Запись платежа контрагенту.
 *
 * Сумма подставляется полным остатком: чаще всего платят именно его, а если
 * платят часть — поправить одно поле легче, чем набрать длинное число заново.
 *
 * Переплату не пропускает не только сервер, но и форма: сообщить о превышении
 * до отправки честнее, чем принять ввод и вернуть отказ. На сервере проверка
 * всё равно остаётся — форма её дублирует для удобства, а не заменяет.
 */
export function PaymentForm({ open, supply, isPending, lang, onPay, onClose }: {
  open: boolean;
  supply: PayableSupply | null;
  isPending: boolean;
  lang: string;
  onPay: (values: PaymentValues) => void;
  onClose: () => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [amount, setAmount] = useState(() => (supply ? supply.debt.toFixed(2) : ""));
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("transfer");
  const [notes, setNotes] = useState("");
  // Пересоздаётся вместе с окном: тот же ключ на втором платеже подряд
  // получил бы ответ «уже записан» вместо новой записи.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  if (!supply) return null;

  const value = Number(amount);
  const tooMuch = value > supply.debt + 0.005;
  const canPay = value > 0 && !tooMuch && !isPending;

  return (
    <AppModal
      open={open}
      onClose={onClose}
      maxWidth={480}
      title={t("Платёж контрагенту", "Kontragentga to'lov")}
      subtitle={`${supply.supplierName} · ${supply.supplyNumber}`}
      footer={
        <ModalFoot onCancel={onClose} label={t("Записать платёж", "To'lovni yozish")} busy={isPending} disabled={!canPay} testId="payment-submit"
          onSubmit={() => canPay && onPay({ supplyId: supply.id, amount, paymentMethod: method, notes: notes || undefined, idempotencyKey })} />
      }
    >
      <div className="sums"><p data-total=""><span>{t("Остаток долга", "Qarz qoldig'i")}</span><b data-tone="danger">{money(supply.debt, supply.currency)}</b></p></div>

      <div>
        <label className="field">
          <span>{t("Сумма платежа", "To'lov summasi")} ({supply.currency})</span>
          <SumInput data-testid="payment-amount" className="neo-input done-paid" value={amount} onValueChange={setAmount} />
          {tooMuch && <small data-tone="danger">{t("Больше остатка — платёж не пройдёт", "Qoldiqdan ko'p — to'lov o'tmaydi")}</small>}
        </label>
        {/* Частые доли остатка одним нажатием: половина и «всё». Именно так
            обычно и платят — «половину сейчас, остальное потом». */}
        <div className="done-quick">
          {[
            { label: "50%", value: supply.debt / 2 },
            { label: t("Весь остаток", "Butun qoldiq"), value: supply.debt },
          ].map(preset => (
            <button key={preset.label} type="button" onClick={() => setAmount(preset.value.toFixed(2))} className="neo-btn">{preset.label}</button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>{t("Способ оплаты", "To'lov usuli")}</span>
        <PayWays value={method} onPick={setMethod} />
      </div>

      <label className="field">
        <span>{t("Примечание", "Izoh")}</span>
        <input className="neo-input" placeholder={t("Необязательно", "Ixtiyoriy")} value={notes} onChange={e => setNotes(e.target.value)} />
      </label>
    </AppModal>
  );
}
