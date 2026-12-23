import { CirclePause } from "lucide-react";
import { holdReasonText } from "@contracts/hold-reason";

/**
 * Заказ ждёт офиса: причина — на виду, чтобы директор подтверждал не вслепую.
 *
 * Причина лежит в базе русской строкой (contracts/hold-reason.ts): скидка
 * выше порога, просроченный долг или обе через «; ». Узбекскому экрану она
 * переводится здесь, по тем же шаблонам, какими собиралась.
 *
 * Подсказку «переведите в „новый“» видит только тот, кто может это сделать —
 * директор и оператор (order.updateStatus).
 */
export function HoldReasonBanner({ status, holdReason, lang, canConfirm }: {
  status: string;
  holdReason: string | null | undefined;
  lang: string;
  canConfirm: boolean;
}) {
  if (status !== "pending" || !holdReason) return null;
  return (
    <div className="notice" data-tone="warning" data-testid="order-hold-reason">
      <CirclePause size={18} />
      <p>
        <b>{lang === "uz" ? "Ofis tasdig'ini kutmoqda" : "Ждёт подтверждения офиса"}</b>: {holdReasonText(holdReason, lang)}
        {canConfirm && (lang === "uz" ? " — tasdiqlash uchun holatni «yangi»ga o'tkazing" : " — чтобы подтвердить, переведите в «новый»")}
      </p>
    </div>
  );
}
