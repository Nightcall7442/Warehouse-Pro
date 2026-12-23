import { Fragment } from "react";
import { DaysRing, type RingTone } from "./DaysRing";
import { PLANS } from "@contracts/constants";
import { formatSum } from "@contracts/pricing";
import { bizDateText } from "@/lib/business-time";
import { plural } from "@/lib/plural";

interface HeroStatusCardProps {
  daysLeft: number;
  isExpired: boolean;
  trialActive: boolean;
  planName: string;
  /** Цена текущего тарифа в сумах. */
  price: number;
  /** Доплата за докупленное сверх прежнего тарифа. */
  extraMonthly?: number;
  /** Когда кончается — пробный период или оплаченный срок; null — срока нет. */
  endsAt: Date | string | null;
  lang: string;
  t: (ru: string, uz: string) => string;
}

/** «25-dekabr» не рвётся по дефису: перенос — только между словами. */
const whole = (text: string) => text.split(" ").map((w, i) => <Fragment key={i}>{i > 0 && " "}<span className="whitespace-nowrap">{w}</span></Fragment>);

/** За столько дней до конца кольцо становится оранжевым. */
const SOON = 3;

/**
 * Состояние подписки: сколько дней, до какого числа и сколько платят сейчас.
 *
 * Дата и цена приходили с сервера и выбрасывались: по одному «осталось 12 дней»
 * директор открывал календарь и считал, к какому числу платить.
 */
export function HeroStatusCard({
  daysLeft, isExpired, trialActive, planName, price, extraMonthly = 0, endsAt, lang, t,
}: HeroStatusCardProps) {
  const date = endsAt ? new Date(endsAt) : null;
  const dateText = date && !Number.isNaN(date.getTime())
    ? bizDateText(date, lang === "uz" ? "uz" : "ru", { day: "numeric", month: "long", year: "numeric" })
    : null;
  /*
    Оплаченный тариф без даты конца — бессрочный: калитка его пускает
    (contracts/subscription-access.ts), а экран писал «Подписка истекла».
  */
  const endless = !trialActive && !isExpired && !dateText;
  const tone: RingTone = isExpired ? "danger" : !endless && daysLeft <= SOON ? "warning" : "success";
  const unit = t(plural(daysLeft, "день", "дня", "дней"), "kun");
  const total = trialActive ? PLANS.trial.durationDays : daysLeft > 31 ? 365 : 30;

  return (
    <section className="section-card bill-hero" data-tone={tone}>
      <div className="bill-hero-main">
        <DaysRing days={endless ? null : daysLeft} total={total} tone={tone} unit={unit} />
        <div>
          <h2>{trialActive ? t("Пробный период", "Sinov davri") : planName}</h2>
          <p>
            {isExpired
              ? t("Подписка истекла — продлите доступ", "Obuna tugadi — kirishni uzaytiring")
              : endless
                ? t("Активна, срок не ограничен", "Faol, muddati cheklanmagan")
                : trialActive
                  ? t(`${plural(daysLeft, "Остался", "Осталось", "Осталось")} ${daysLeft} ${unit}, открыты все функции`, `${daysLeft} kun qoldi, barcha funksiyalar ochiq`)
                  : t(`Активна ещё ${daysLeft} ${unit}`, `Yana ${daysLeft} kun faol`)}
          </p>
        </div>
      </div>
      {/* Дата и цена — то, по чему планируют платёж. */}
      <dl className="bill-facts">
        {dateText && (
          <div>
            <dt>{isExpired ? t("Срок вышел", "Muddat tugagan") : t("Действует до", "Amal qiladi")}</dt>
            <dd>{whole(isExpired ? dateText : t(dateText, `${dateText}gacha`))}</dd>
          </div>
        )}
        <div>
          <dt>{isExpired ? t("В месяц", "Oyiga") : t("Сейчас в месяц", "Hozir oyiga")}</dt>
          <dd>
            {price > 0 ? <>{formatSum(price)} {t("сум", "so'm")}</> : t("Бесплатно", "Bepul")}
            {extraMonthly > 0 && <small>{t(`и ещё ${formatSum(extraMonthly)} сум за докупленное`, `va qo'shimcha uchun yana ${formatSum(extraMonthly)} so'm`)}</small>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
