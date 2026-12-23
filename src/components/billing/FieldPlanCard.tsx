import {
  ArrowLeftRight, BadgeCheck, BarChart3, Building2, Check, ClipboardCheck, Code2, FileSpreadsheet, Headphones, Loader2, Mail,
  MapPin, MessageCircle, Palette, PieChart, Server, Smartphone, Truck, UserPlus, Users, Wallet, Warehouse, type LucideIcon,
} from "lucide-react";
import { FEATURES, PRODUCT_FEATURES, SERVICE_FEATURES, type FeatureKey } from "@contracts/constants";
import {
  ANNUAL_DISCOUNT, FIELD_PRICE_UZS, MIN_FIELD_USERS,
  annualPrice, annualSaving, billedFieldUsers, formatSum, monthlyPrice, type FieldRole,
} from "@contracts/pricing";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { plural } from "@/lib/plural";

export type PlanPeriod = "month" | "year";

interface FieldPlanCardProps {
  /** Активные полевые сейчас и по ролям — с сервера (billing.status). */
  fieldUsers: number;
  byRole: Record<FieldRole, number>;
  /**
   * connect — пробный или новый: «Подключить»;
   * renew — уже на «Стандарте»: «Продлить»;
   * switch — прежний тариф: перейти раньше даты.
   */
  mode: "connect" | "renew" | "switch";
  isPending: boolean;
  onRequest: (period: PlanPeriod) => void;
  t: (ru: string, uz: string) => string;
  /** Экран блокировки: без списка функций — там важна кнопка. */
  compact?: boolean;
}

const ROLES: { role: FieldRole; icon: LucideIcon; color: KpiColor }[] = [
  { role: "agent", icon: Users, color: "blue" },
  { role: "courier", icon: Truck, color: "orange" },
  { role: "merchandiser", icon: ClipboardCheck, color: "purple" },
];

const FEATURE_ICON: Record<FeatureKey, LucideIcon> = {
  warehouse: Warehouse, mobile: Smartphone, reportsBasic: BarChart3, supportEmail: Mail, gps: MapPin, onec: ArrowLeftRight,
  analytics: PieChart, supportChat: MessageCircle, api: Code2, whiteLabel: Palette,
  supportPriority: Headphones, dataMigration: FileSpreadsheet, dedicatedServer: Server,
};

/**
 * «Стандарт» — цена за полевого сотрудника (contracts/pricing.ts).
 *
 * Выбирать из тарифов нечего, надо знать, сколько выйдет у этой организации:
 * слева — как складывается сумма (люди по ролям, офис бесплатно), справа —
 * два способа платить: месяц или год. Все числа из модуля цены; сумму в
 * заявке сервер считает заново сам.
 *
 * Карточки стоят в сетке страницы (.bill-grid), а не друг в друге.
 */
export function FieldPlanCard({ fieldUsers, byRole, mode, isPending, onRequest, t, compact = false }: FieldPlanCardProps) {
  const month = monthlyPrice(fieldUsers), year = annualPrice(fieldUsers), saving = annualSaving(fieldUsers);
  const billed = billedFieldUsers(fieldUsers), missing = billed - fieldUsers;
  const people = (n: number) => t(plural(n, "человек", "человека", "человек"), "kishi");
  const label: Record<FieldRole, string> = {
    agent: t(plural(byRole.agent, "агент", "агента", "агентов"), "agent"),
    courier: t(plural(byRole.courier, "курьер", "курьера", "курьеров"), "kuryer"),
    merchandiser: t(plural(byRole.merchandiser, "мерчендайзер", "мерчендайзера", "мерчендайзеров"), "merchandayzer"),
  };
  const verb = mode === "renew" ? ["Продлить", "uzaytirish"] : mode === "switch" ? ["Перейти", "o'tish"] : ["Подключить", "ulash"];
  const sum = t("сум", "so'm");
  const busy = isPending && <Loader2 size={16} className="animate-spin" />;

  return (
    <div className="bill-plan" data-testid="field-plan-card">
      <section className="section-card">
        <div className="section-card-head">
          <div className="card-title">
            <KpiIcon icon={Wallet} color="amber" size={42} iconSize={20} />
            <div>
              <h2>{t("Тариф «Стандарт»", "«Standart» tarifi")}</h2>
              <p><b data-testid="field-plan-price">{formatSum(FIELD_PRICE_UZS)}</b> {t("сум в месяц за каждого, кто работает в поле", "so'm oyiga — dalada ishlaydigan har bir kishi uchun")}</p>
            </div>
          </div>
        </div>
        <div className="bill-who">
          {ROLES.map(({ role, icon, color }) => (
            <p key={role} data-testid={`field-plan-role-${role}`} data-none={byRole[role] === 0 || undefined}>
              <KpiIcon icon={icon} color={color} size={36} iconSize={17} />
              <span>{byRole[role]} {label[role]}</span>
              <strong>{formatSum(byRole[role] * FIELD_PRICE_UZS)}</strong>
            </p>
          ))}
          {missing > 0 && (
            <p>
              <KpiIcon icon={UserPlus} color="gray" size={36} iconSize={17} />
              <span>
                {t(`Минимум — ${MIN_FIELD_USERS} ${people(MIN_FIELD_USERS)}`, `Eng kami — ${MIN_FIELD_USERS} kishi`)}
                <small>{t(`до минимума — ещё ${missing}`, `eng kamigacha yana ${missing}`)}</small>
              </span>
              <strong>{formatSum(missing * FIELD_PRICE_UZS)}</strong>
            </p>
          )}
          <p>
            <KpiIcon icon={Building2} color="gray" size={36} iconSize={17} />
            <span>{t("Офис, склад, супервайзеры и директор", "Ofis, ombor, supervayzerlar va direktor")}</span>
            <strong data-free="">{t("бесплатно", "bepul")}</strong>
          </p>
          <p data-total=""><span>{t("Итого в месяц", "Jami oyiga")}</span><strong>{formatSum(month)} {sum}</strong></p>
        </div>
      </section>

      <section className="section-card bill-offer">
        <h3>{t("На месяц", "Bir oyga")}</h3>
        <p data-testid="field-plan-month"><b>{formatSum(month)}</b> {sum}</p>
        <small>{t(`за ${billed} ${people(billed)}`, `${billed} kishi uchun`)}</small>
        <ul>
          <li><Check size={15} />{t(`По ${formatSum(FIELD_PRICE_UZS)} сум за человека`, `Har kishiga ${formatSum(FIELD_PRICE_UZS)} so'mdan`)}</li>
          <li><Check size={15} />{t("Все функции включены", "Barcha funksiyalar kiritilgan")}</li>
        </ul>
        <button type="button" className="neo-btn" disabled={isPending} onClick={() => onRequest("month")} data-testid="plan-request-standard">
          {busy}{t(`${verb[0]} на месяц`, `Bir oyga ${verb[1]}`)}
        </button>
      </section>

      <section className="section-card bill-offer" data-lead="">
        <h3>{t("На год", "Bir yilga")}<span className="state-pill" data-plain="">−{Math.round(ANNUAL_DISCOUNT * 100)} %</span></h3>
        <p data-testid="field-plan-year"><b>{formatSum(year)}</b> {sum}</p>
        <small>{t("вместо", "o'rniga")} <s>{formatSum(year + saving)}</s></small>
        <ul>
          <li><Check size={15} />{t(`Экономия ${formatSum(saving)} сум`, `Tejash ${formatSum(saving)} so'm`)}</li>
          <li><Check size={15} />{t(`Выходит ${formatSum(year / 12)} сум в месяц`, `Oyiga ${formatSum(year / 12)} so'mdan`)}</li>
        </ul>
        <button type="button" className="neo-btn-primary" disabled={isPending} onClick={() => onRequest("year")} data-testid="plan-request-standard-year">
          {busy}{t(`${verb[0]} на год`, `Bir yilga ${verb[1]}`)}
        </button>
      </section>

      {!compact && (
        <section className="section-card bill-half">
          <div className="section-card-head">
            <div className="card-title">
              <KpiIcon icon={BadgeCheck} color="green" size={42} iconSize={20} />
              <div>
                <h2>{t("Все функции включены", "Barcha funksiyalar kiritilgan")}</h2>
                <p>{t("Без ограничений по заказам, товарам и сотрудникам", "Buyurtmalar, mahsulotlar va xodimlar bo'yicha cheklovsiz")}</p>
              </div>
            </div>
          </div>
          <FeatureList keys={PRODUCT_FEATURES} t={t} />
          <h3 className="bill-more">{t("По запросу, отдельно", "So'rov bo'yicha, alohida")}</h3>
          <FeatureList keys={SERVICE_FEATURES} t={t} />
        </section>
      )}
    </div>
  );
}

function FeatureList({ keys, t }: { keys: readonly FeatureKey[]; t: (ru: string, uz: string) => string }) {
  return (
    <ul className="bill-list">
      {keys.map(f => { const Icon = FEATURE_ICON[f]; return <li key={f}><Icon size={17} />{t(FEATURES[f].ru, FEATURES[f].uz)}</li>; })}
    </ul>
  );
}
