import { History } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { format } from "@/lib/business-time";
import { ADJUSTMENT_TYPE_LABEL } from "@/lib/entity-labels";

/** Что меняли в заказе после оформления: частичная доставка, цена, количество. Не меняли — нет и блока. */
export function OrderAdjustments({ orderId }: { orderId: number }) {
  const { lang } = useLang();
  const { data } = trpc.order.getAdjustments.useQuery({ orderId }, { enabled: orderId > 0 });
  if (!data || data.length === 0) return null;
  return (
    <section className="section-card">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={History} color="purple" size={38} /><h2>{lang === "uz" ? "Tuzatmalar tarixi" : "История корректировок"}</h2></div>
      </div>
      <div className="line-list">
        {data.map(a => {
          const label = ADJUSTMENT_TYPE_LABEL[a.type] ?? { ru: a.type, uz: a.type };
          return (
            <div key={a.id} className="line-row">
              <span><b>{lang === "uz" ? label.uz : label.ru}</b>{a.reason && <small>«{a.reason}»</small>}</span>
              <small className="line-when">{a.createdAt && format(new Date(a.createdAt), "dd.MM.yyyy HH:mm")}{a.adjustedByName && <><br />{a.adjustedByName}</>}</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}
