import { ClipboardList, Gauge, Package, Users } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { UsageBar } from "./UsageBar";

interface UsageSectionProps {
  usage: { users: number; products: number; orders: number };
  limits: { maxUsers: number | null; maxProducts: number | null; maxOrdersMonth: number | null };
  /*
    Докупленное сверх тарифа. Предел в limits уже с надбавкой — иначе полоса
    упёрлась бы в тарифные пятьдесят при разрешённых семидесяти. Здесь только
    объяснение, откуда взялось число: без него человек видит 70 у тарифа,
    который обещает 50, и не понимает, кому верить.
  */
  extra?: { users: number; products: number; priceMonthly: number };
  t: (ru: string, uz: string) => string;
}

export function UsageSection({ usage, limits, extra, t }: UsageSectionProps) {
  return (
    <section className="section-card bill-half">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={Gauge} color="indigo" size={42} iconSize={20} />
          <div>
            <h2>{t("Использование в этом месяце", "Shu oydagi foydalanish")}</h2>
            <p>{t("Пределы вашего прежнего тарифа", "Avvalgi tarifingiz limitlari")}</p>
          </div>
        </div>
      </div>
      <div className="section-card-body">
        <UsageBar
          icon={Users} color="blue"
          used={usage.users}
          max={limits.maxUsers}
          label={t("Пользователи", "Foydalanuvchilar")}
          atLimit={t("На пределе новых сотрудников не добавить — докупите места или перейдите на «Стандарт».",
            "Limitda yangi xodim qo'shib bo'lmaydi — joy sotib oling yoki «Standart»ga o'ting.")}
          noLimit={t("Без ограничения по числу сотрудников", "Xodimlar soni cheklanmagan")}
          note={extra && extra.users > 0
            ? t(`включая ${extra.users} докупленных сверх тарифа`, `tarifdan tashqari ${extra.users} ta qo'shilgan`)
            : undefined}
        />
        <UsageBar
          icon={Package} color="amber"
          used={usage.products}
          max={limits.maxProducts}
          label={t("Товары (SKU)", "Mahsulotlar (SKU)")}
          atLimit={t("На пределе новый товар в каталог не заведётся.",
            "Limitda katalogga yangi mahsulot qo'shilmaydi.")}
          noLimit={t("Без ограничения по числу позиций", "Mahsulot soni cheklanmagan")}
          note={extra && extra.products > 0
            ? t(`включая ${extra.products} докупленных сверх тарифа`, `tarifdan tashqari ${extra.products} ta qo'shilgan`)
            : undefined}
        />
        <UsageBar
          icon={ClipboardList} color="green"
          used={usage.orders}
          max={limits.maxOrdersMonth}
          label={t("Заказы (мес.)", "Buyurtmalar (oy)")}
          atLimit={t("На пределе заказы этого месяца перестанут проводиться. Счёт обнуляется первого числа.",
            "Limitda shu oy buyurtmalari o'tmay qoladi. Hisob oyning birinchi kunida yangilanadi.")}
          noLimit={t("Без ограничения по числу заказов", "Buyurtmalar soni cheklanmagan")}
        />
      </div>
    </section>
  );
}
