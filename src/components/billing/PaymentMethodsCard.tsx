import { ArrowLeftRight, Banknote, CreditCard, HandCoins, MousePointerClick, Smartphone, type LucideIcon } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";

/** Чем платят и что будет после заявки: оплату принимает оператор, а не страница. */
export function PaymentMethodsCard({ t }: { t: (ru: string, uz: string) => string }) {
  const ways: [LucideIcon, string][] = [
    [Banknote, t("Наличные", "Naqd pul")], [ArrowLeftRight, t("Перевод", "O'tkazma")], [CreditCard, t("Карта", "Karta")],
    [Smartphone, "Payme"], [MousePointerClick, "Click"],
  ];
  const steps = [
    t("Оставьте заявку кнопкой на нужном сроке", "Kerakli muddatdagi tugma bilan so'rov qoldiring"),
    t("Оператор свяжется с вами и примет оплату", "Operator siz bilan bog'lanadi va to'lovni qabul qiladi"),
    t("После оплаты тариф подключат или продлят", "To'lovdan keyin tarif ulanadi yoki uzaytiriladi"),
  ];

  return (
    <section className="section-card bill-half" data-end="">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={HandCoins} color="teal" size={42} iconSize={20} />
          <div>
            <h2>{t("Способы оплаты", "To'lov usullari")}</h2>
            <p>{t("Любой из пяти — как удобнее", "Beshtadan istalgani — qulayini tanlang")}</p>
          </div>
        </div>
      </div>
      <ul className="bill-list" data-ways="">{ways.map(([Icon, name]) => <li key={name}><Icon size={17} />{name}</li>)}</ul>
      <h3 className="bill-more">{t("Как это происходит", "Bu qanday bo'ladi")}</h3>
      <ol className="bill-steps">{steps.map(s => <li key={s}>{s}</li>)}</ol>
    </section>
  );
}
