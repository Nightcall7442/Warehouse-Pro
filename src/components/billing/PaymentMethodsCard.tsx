import type { CSSProperties } from "react";
import { Wallet } from "lucide-react";

export function PaymentMethodsCard({ t }: { t: (ru: string, uz: string) => string }) {
  return (
    <section className="report-panel bill-note">
      <span className="icon-tile" style={{ "--tile": "var(--color-primary)" } as CSSProperties} aria-hidden><Wallet size={20} /></span>
      <div>
        <h2>{t("Способы оплаты", "To'lov usullari")}</h2>
        <p>
          {t("Оплатить можно наличными, переводом, картой, через Payme или Click. Оставьте заявку — оператор свяжется с вами и после оплаты подключит или продлит тариф.",
            "Naqd pul, o'tkazma, karta, Payme yoki Click orqali to'lash mumkin. So'rov qoldiring — operator siz bilan bog'lanadi va to'lovdan keyin tarifni ulaydi yoki uzaytiradi.")}
        </p>
      </div>
    </section>
  );
}
