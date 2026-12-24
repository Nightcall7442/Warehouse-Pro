import { trpc } from "@/providers/trpc";
import { useNavigate } from "react-router";
import { AlertTriangle, X, Zap } from "lucide-react";
import { useState } from "react";
import { useTranslate } from "@/i18n";
import { expiryWarning } from "@contracts/subscription-access";
import { plural } from "@/lib/plural";

/*
  Сколько дней до конца срока полоса уже видна. Оплаченному — за неделю:
  продлевают заявкой, и между «нажал» и «включили» проходит звонок и перевод.
  Письма уходят за 7, 3 и 1 день (api/cron/trial-reminders.ts).
*/
const TRIAL_WARN_DAYS = 3;
const PAID_WARN_DAYS  = 7;

export function TrialBanner() {
  const t = useTranslate();
  const { data: sub }       = trpc.stripe.getSubscription.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });
  const [dismissed, setDismissed] = useState(false);
  const navigate = useNavigate();
  if (!sub) return null;

  /*
    Срок подписки истёк — 24 часа до закрытия доступа (решение владельца
    10.10.2026, contracts/subscription-access). Полоса на каждой странице и
    без крестика: её убирает только продление. Текст и время закрытия — те
    же, что в объявлении у мобилки.
  */
  if (sub.access?.state === "grace" && sub.access.closesAt) {
    const isCeo = sub.access.canRenew;
    const w = expiryWarning(new Date(sub.access.closesAt), isCeo);
    return (
      <div role="alert" data-testid="expiry-warning" className="page-strip" data-tone="danger">
        <AlertTriangle size={19} />
        <p><b>{t(w.title, w.titleUz)}.</b> {t(w.body, w.bodyUz)}</p>
        {isCeo && (
          <button type="button" data-testid="expiry-renew" onClick={() => navigate("/billing")}>
            <Zap size={15} />{t("Продлить", "Uzaytirish")}
          </button>
        )}
      </div>
    );
  }

  if (dismissed) return null;

  /*
    Оплаченный срок — по дате, как пробный.

    Раньше «active» значило «молчать» всегда: у платящей организации полоса
    не появлялась ни за неделю, ни в последний день, и о конце срока она
    узнавала по запертому входу. Stripe продлевает списанием сам — там
    по-прежнему тихо. Оплаченный без даты конца — бессрочный (калитка
    lib/feature-gating.ts его пускает): ему тоже тихо, а не «Подписка
    неактивна» красным без крестика.
  */
  const days      = sub.daysLeft ?? 0;
  const paid      = sub.status === "active" && !sub.stripeSubscriptionId;
  if (sub.status === "active" && (!paid || sub.daysLeft === null)) return null;
  if (sub.isTrialing && days > TRIAL_WARN_DAYS) return null;
  if (paid && days > PAID_WARN_DAYS) return null;

  // Canceled — always show
  const isCanceled   = sub.isCanceled;
  const isPastDue    = sub.isPastDue;
  const expired      = (sub.isTrialing || paid) && days === 0;
  const trialUrgent  = sub.isTrialing && days > 0;
  const paidEnding   = paid && days > 0;

  let message = "";
  let urgent  = false;

  if (isCanceled || expired) {
    message = t("Подписка неактивна. Обновите тариф чтобы продолжить работу.", "Obuna faol emas. Ishni davom ettirish uchun tarifni yangilang.");
    urgent  = true;
  } else if (isPastDue) {
    message = t("Ошибка оплаты. Обновите платёжные данные.", "To'lovda xatolik. To'lov ma'lumotlarini yangilang.");
    urgent  = true;
  } else if (trialUrgent) {
    message = t(`Пробный период заканчивается через ${days}\u00A0${plural(days, "день", "дня", "дней")}`, `Sinov muddati tugashiga ${days} kun qoldi`);
    urgent  = days <= 1;
  } else if (paidEnding) {
    message = t(`Оплаченный срок заканчивается через ${days}\u00A0${plural(days, "день", "дня", "дней")}`, `To'langan muddat tugashiga ${days} kun qoldi`);
    urgent  = days <= 1;
  }

  if (!message) return null;

  return (
    <div role="status" className="page-strip" data-tone={urgent ? "danger" : "warning"}>
      <AlertTriangle size={19} />
      <p>{message}</p>
      {/* Тарифы в сумах и заявка. /settings/billing — Stripe в долларах,
          который здесь не настроен: «Подключить» там отвечало ошибкой. */}
      <button type="button" onClick={() => navigate("/billing")}>
        <Zap size={15} />{paid ? t("Продлить", "Uzaytirish") : t("Подключить", "Ulash")}
      </button>
      {!urgent && (
        <button type="button" data-close="" onClick={() => setDismissed(true)} aria-label={t("Закрыть", "Yopish")}><X size={18} /></button>
      )}
    </div>
  );
}
