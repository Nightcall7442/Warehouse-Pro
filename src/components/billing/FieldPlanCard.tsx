import { Check, Loader2, RefreshCw, Zap, Users, Truck, ClipboardCheck } from "lucide-react";
import { FEATURES, PRODUCT_FEATURES, SERVICE_FEATURES } from "@contracts/constants";
import {
  ANNUAL_DISCOUNT, FIELD_PRICE_UZS, MIN_FIELD_USERS,
  annualPrice, annualSaving, formatSum, monthlyPrice, type FieldRole,
} from "@contracts/pricing";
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

const ROLE_ICON: Record<FieldRole, typeof Users> = { agent: Users, courier: Truck, merchandiser: ClipboardCheck };

/**
 * «Стандарт» — цена за полевого сотрудника (contracts/pricing.ts).
 *
 * Одна карточка вместо трёх тарифов: выбирать нечего, надо знать, сколько
 * выйдет у этой организации. Поэтому крупно — цена за человека, ниже —
 * сколько людей в поле сейчас (по ролям) и что это даёт за месяц и за год.
 * Все числа из модуля цены; сумму в заявке сервер считает заново сам.
 */
export function FieldPlanCard({ fieldUsers, byRole, mode, isPending, onRequest, t, compact = false }: FieldPlanCardProps) {
  const month = monthlyPrice(fieldUsers);
  const year = annualPrice(fieldUsers);
  const saving = annualSaving(fieldUsers);
  const discount = `−${Math.round(ANNUAL_DISCOUNT * 100)}%`;
  const roleLabel: Record<FieldRole, string> = {
    agent: t(plural(byRole.agent, "агент", "агента", "агентов"), "agent"),
    courier: t(plural(byRole.courier, "курьер", "курьера", "курьеров"), "kuryer"),
    merchandiser: t(plural(byRole.merchandiser, "мерчендайзер", "мерчендайзера", "мерчендайзеров"), "merchandayzer"),
  };
  const action = mode === "renew" ? t("Продлить", "Uzaytirish") : mode === "switch" ? t("Перейти сейчас ·", "Hozir o'tish ·") : t("Подключить", "Ulash");
  const icon = isPending ? <Loader2 size={15} className="animate-spin" /> : mode === "renew" ? <RefreshCw size={15} /> : <Zap size={15} />;

  return (
    <section className="report-panel bill-plan" data-testid="field-plan-card" data-compact={compact || undefined}>
      {/* Имя и цена за человека */}
      <div className="bill-price">
        <div>
          <p>{t("Тариф «Стандарт»", "«Standart» tarifi")}</p>
          <p><b data-testid="field-plan-price">{formatSum(FIELD_PRICE_UZS)}</b> <span>{t("сум в месяц", "so'm oyiga")}</span></p>
          <p>{t("за каждого агента, курьера или мерчендайзера", "har bir agent, kuryer yoki merchandayzer uchun")}</p>
        </div>
        <span className="state-pill" data-plain="" data-ok=""><Check size={14} /> {t("Все функции включены", "Barcha funksiyalar kiritilgan")}</span>
      </div>

      {/* Команда в поле */}
      <div className="bill-team">
        <div>
          {(Object.keys(ROLE_ICON) as FieldRole[]).map(r => {
            const RIcon = ROLE_ICON[r];
            return <p key={r} data-testid={`field-plan-role-${r}`}><RIcon size={17} /><span>{roleLabel[r]}</span><b>{byRole[r]}</b></p>;
          })}
        </div>
        <p>
          {t(`Сейчас в поле: ${fieldUsers}. `, `Hozir dalada: ${fieldUsers}. `)}
          {fieldUsers < MIN_FIELD_USERS
            ? t(`Минимум — ${MIN_FIELD_USERS}, к оплате ${MIN_FIELD_USERS}. `, `Eng kami — ${MIN_FIELD_USERS}, to'lovga ${MIN_FIELD_USERS}. `)
            : ""}
          {t("Офис, склад, супервайзеры и директор — бесплатно.", "Ofis, ombor, supervayzerlar va direktor — bepul.")}
        </p>
      </div>

      {/* Месяц и год — две кнопки с суммой на них */}
      <div className="bill-buy">
        <button type="button" className="neo-btn" disabled={isPending} onClick={() => onRequest("month")} data-testid="plan-request-standard">
          <span>{icon}{action} {mode === "switch" ? t("месяц", "bir oy") : t("на месяц", "bir oyga")}</span>
          <span data-testid="field-plan-month"><b>{formatSum(month)}</b> {t("сум/мес", "so'm/oy")}</span>
        </button>
        <button type="button" className="neo-btn-primary" disabled={isPending} onClick={() => onRequest("year")} data-testid="plan-request-standard-year">
          <span>{icon}{action} {mode === "switch" ? t(`год · ${discount}`, `bir yil · ${discount}`) : t(`на год · ${discount}`, `bir yilga · ${discount}`)}</span>
          <span data-testid="field-plan-year"><b>{formatSum(year)}</b> {t(`сум · экономия ${formatSum(saving)}`, `so'm · tejash ${formatSum(saving)}`)}</span>
        </button>
      </div>

      {!compact && (
        <div className="bill-has">
          <h3>{t("Без ограничений по заказам, товарам и сотрудникам", "Buyurtmalar, mahsulotlar va xodimlar bo'yicha cheklovsiz")}</h3>
          <ul>{PRODUCT_FEATURES.map(f => <li key={f}><Check size={15} />{t(FEATURES[f].ru, FEATURES[f].uz)}</li>)}</ul>
          <p>
            {t("По запросу, отдельно: ", "So'rov bo'yicha, alohida: ")}
            {SERVICE_FEATURES.map(f => t(FEATURES[f].ru, FEATURES[f].uz)).join(" · ")}
          </p>
        </div>
      )}
    </section>
  );
}
