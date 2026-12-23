import { CheckCircle2, AlertTriangle, CalendarDays, Wallet } from "lucide-react";
import { DaysRing } from "./DaysRing";
import { bizDateText } from "@/lib/business-time";

interface HeroStatusCardProps {
  daysLeft: number;
  isExpired: boolean;
  trialActive: boolean;
  planName: string;
  /** Цена текущего тарифа в сумах. */
  price: number;
  /** Когда кончается — пробный период или оплаченный срок. */
  endsAt: Date | string | null;
  lang: string;
  t: (ru: string, uz: string) => string;
}

/**
 * Состояние подписки: сколько дней, до какого числа и сколько платят сейчас.
 *
 * Дата и цена приходили с сервера и выбрасывались: по одному «осталось 12 дней»
 * директор открывал календарь и считал, к какому числу платить.
 */
export function HeroStatusCard({
  daysLeft, isExpired, trialActive, planName, price, endsAt, lang, t,
}: HeroStatusCardProps) {
  const date = endsAt ? new Date(endsAt) : null;
  const dateText = date && !Number.isNaN(date.getTime())
    ? bizDateText(date, lang === "uz" ? "uz" : "ru", { day: "numeric", month: "long", year: "numeric" })
    : null;

  return (
    <section className="report-panel bill-now" data-expired={isExpired || undefined}>
      <DaysRing daysLeft={daysLeft} danger={isExpired} />
      <div>
        <h2>{isExpired ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}{planName}</h2>
        <p>
          {isExpired
            ? t("Подписка истекла — продлите доступ", "Obuna tugadi — kirishni uzaytiring")
            : trialActive
              ? t(`Пробный период, осталось ${daysLeft} дн.`, `Sinov muddati, ${daysLeft} kun qoldi`)
              : t(`Активна ещё ${daysLeft} дн.`, `Yana ${daysLeft} kun faol`)}
        </p>
        {/* Дата и цена — то, по чему планируют платёж. */}
        {(dateText || price > 0) && (
          <ul>
            {dateText && (
              <li>
                <CalendarDays size={15} />
                {isExpired ? t(`истекла ${dateText}`, `${dateText} tugadi`) : t(`до ${dateText}`, `${dateText} gacha`)}
              </li>
            )}
            {price > 0 && <li><Wallet size={15} />{price.toLocaleString("ru")} {t("сум/мес", "so'm/oy")}</li>}
          </ul>
        )}
      </div>
    </section>
  );
}
