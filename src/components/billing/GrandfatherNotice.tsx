import { CalendarClock, Loader2 } from "lucide-react";
import { FIELD_PRICE_UZS, formatDay, formatSum, type TenantPrice } from "@contracts/pricing";
import { KpiIcon } from "@/components/KpiIcon";
import { plural } from "@/lib/plural";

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
  const n = pricing.fieldUsers;
  return (
    <section className="section-card bill-was" data-testid="grandfather-notice">
      <KpiIcon icon={CalendarClock} color="blue" size={48} iconSize={23} />
      <div>
        <h2>{t(`Ваш тариф ${planName} действует по прежней цене до ${until}`, `${planName} tarifingiz ${until} gacha avvalgi narxda amal qiladi`)}</h2>
        <p>{t("До этой даты не меняется ничего: ни цена, ни пределы.", "Shu sanagacha hech narsa o'zgarmaydi: na narx, na limitlar.")}</p>
        <p>
          {t(`Затем — ${formatSum(FIELD_PRICE_UZS)} сум за каждого, кто в поле. У вас это `, `Keyin — dalada ishlaydigan har bir kishi uchun ${formatSum(FIELD_PRICE_UZS)} so'm. Sizda bu `)}
          <b data-testid="grandfather-next">{n} {t(plural(n, "человек", "человека", "человек"), "kishi")} — {formatSum(pricing.nextMonthly)} {t("сум в месяц", "so'm oyiga")}</b>.
        </p>
      </div>
      <button type="button" className="neo-btn" disabled={isPending} onClick={onRenew} data-testid={`plan-request-${pricing.plan}`}>
        {isPending && <Loader2 size={16} className="animate-spin" />}
        {t(`Продлить ${planName} — ${formatSum(pricing.monthly)} сум/мес`, `${planName}ni uzaytirish — ${formatSum(pricing.monthly)} so'm/oy`)}
      </button>
    </section>
  );
}
