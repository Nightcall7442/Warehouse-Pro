import { CalendarClock, Loader2, RefreshCw } from "lucide-react";
import type { CSSProperties } from "react";
import { FIELD_PRICE_UZS, formatDay, formatSum, type TenantPrice } from "@contracts/pricing";

interface GrandfatherNoticeProps {
  /** Имя прежнего тарифа: «Pro». */
  planName: string;
  pricing: TenantPrice;
  isPending: boolean;
  /** Продлить прежний тариф по прежней цене. */
  onRenew: () => void;
  t: (ru: string, uz: string) => string;
}

/**
 * Прежний тариф действует до GRANDFATHER_UNTIL — сказать это прямо.
 *
 * Решение владельца 05.10.2026: кто уже платит по Basic / Pro / Exclusive,
 * год живёт по прежней цене и с прежними пределами. Директору важно не
 * «тарифы поменялись», а две вещи: до какого числа у него ничего не меняется
 * и сколько он будет платить потом — по своим людям, а не по прайсу.
 */
export function GrandfatherNotice({ planName, pricing, isPending, onRenew, t }: GrandfatherNoticeProps) {
  const until = formatDay(pricing.grandfatheredUntil ?? "");
  return (
    <section className="report-panel bill-note" data-testid="grandfather-notice">
      <span className="icon-tile" style={{ "--tile": "var(--color-info)" } as CSSProperties} aria-hidden><CalendarClock size={20} /></span>
      <div>
        <h2>{t(`Ваш тариф ${planName} действует по прежней цене до ${until}`, `${planName} tarifingiz ${until} gacha avvalgi narxda amal qiladi`)}</h2>
        <p>
          {t(`Затем — ${formatSum(FIELD_PRICE_UZS)} сум за полевого сотрудника: у вас сейчас `, `Keyin — har bir dala xodimi uchun ${formatSum(FIELD_PRICE_UZS)} so'm: hozir sizda `)}
          <b data-testid="grandfather-next">{pricing.fieldUsers} → {formatSum(pricing.nextMonthly)} {t("сум/мес", "so'm/oy")}</b>.
          {" "}{t("До этой даты не меняется ничего: ни цена, ни пределы.", "Shu sanagacha hech narsa o'zgarmaydi: na narx, na limitlar.")}
        </p>
        <button type="button" className="neo-btn" disabled={isPending} onClick={onRenew} data-testid={`plan-request-${pricing.plan}`}>
          {isPending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
          {t(`Продлить ${planName} — ${formatSum(pricing.monthly)} сум/мес`, `${planName}ni uzaytirish — ${formatSum(pricing.monthly)} so'm/oy`)}
        </button>
      </div>
    </section>
  );
}
