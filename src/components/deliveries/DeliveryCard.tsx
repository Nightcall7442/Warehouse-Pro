import type { CSSProperties, ReactNode } from "react";
import { MapPin, Package, Truck } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { deliveryStatusWord, deliveryTone } from "@/components/phone/tones";
import { formatQty } from "@/lib/format";

export type Delivery = inferRouterOutputs<AppRouter>["courier"]["listMyDeliveries"][number];

/** Доставка: заказ, магазин, адрес, сумма. Действия под чертой даёт страница — у «ждёт» и «в пути» они разные. */
export function DeliveryCard({ order, action, children, withCourier }: {
  order: Delivery; action?: ReactNode; children?: ReactNode;
  /** Назвать курьера: директор и оператор видят доставки всех сразу. */
  withCourier?: boolean;
}) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const status = order.deliveryStatus ?? "";
  return (
    <article className="place-card">
      <div className="place-top">
        <span className="place-main">
          <span className="place-name">{order.orderNumber}</span>
          <small>{order.shopName ?? "—"}</small>
        </span>
        <span className="state-pill" style={{ "--pill": deliveryTone(status).text } as CSSProperties}>{deliveryStatusWord(status, lang)}</span>
      </div>
      <div className="place-facts">
        {order.shopAddress && <p><MapPin size={15} />{order.shopAddress}{order.shopCity ? `, ${order.shopCity}` : ""}</p>}
        {withCourier && order.courierName && <p><Truck size={15} />{t("Курьер", "Kuryer")}: {order.courierName}</p>}
        {Number(order.totalWeightKg ?? 0) > 0 && <p><Package size={15} />{formatQty(order.totalWeightKg)} {t("кг", "kg")}</p>}
      </div>
      <span className="place-sum">{fmt(order.total)}</span>
      {(order.shopAddress || action) && (
        <div className="place-actions">
          {order.shopAddress && (
            <a href={`https://yandex.ru/maps/?text=${encodeURIComponent(order.shopAddress)}`} target="_blank" rel="noopener noreferrer" className="row-btn row-btn-tall">
              <MapPin size={16} />{t("На карте", "Xaritada")}
            </a>
          )}
          {action}
        </div>
      )}
      {children}
    </article>
  );
}
