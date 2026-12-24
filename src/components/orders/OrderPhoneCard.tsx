import { CheckSquare, Square } from "lucide-react";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { StatusBadge } from "./theme";
import { PAYMENT, STATUS } from "./theme-tokens";
import { colorMix } from "@/lib/color-mix";

/**
 * Заказ на телефоне: магазин и сумма — первой строкой, их и ищут глазами.
 *
 * Прежняя карточка начиналась с номера, сумма стояла в самом низу, а магазин
 * обрезался на 160 точках. Полоска статуса слева и галочка — на своих местах.
 */
export function OrderPhoneCard({ order: o, lang, total, selected, onToggle, onOpen, selectLabel }: {
  order: { orderNumber: string; status: string; shopName?: string | null; agentName?: string | null; createdAt?: string | Date | null; paymentMethod?: string | null };
  lang: "ru" | "uz"; total: string; selected?: boolean; onToggle?: () => void; onOpen: () => void; selectLabel: string;
}) {
  const pay = o.paymentMethod ? PAYMENT[o.paymentMethod] : undefined;
  return (
    <div className="order-card" data-selected={selected || undefined} style={{ "--strip": STATUS[o.status]?.dot ?? "var(--color-text-tertiary)" } as React.CSSProperties} onClick={onOpen}>
      {onToggle && (
        <button type="button" className="order-card-check" role="checkbox" aria-checked={!!selected} aria-label={selectLabel} onClick={e => { e.stopPropagation(); onToggle(); }}>
          {selected ? <CheckSquare size={20} color="var(--color-primary-text)" /> : <Square size={20} color="var(--color-text-tertiary)" />}
        </button>
      )}
      <div className="order-card-body" style={{ paddingLeft: onToggle ? 0 : 16 }}>
        <div className="flex items-baseline justify-between gap-3">
          <b className="line-clamp-2" style={{ fontSize: 15.5, fontWeight: 700, lineHeight: 1.3, overflowWrap: "anywhere", color: "var(--color-text-primary)" }}>{o.shopName ?? "—"}</b>
          <span data-testid="order-card-total" className="font-data flex-shrink-0" style={{ fontSize: 15.5, fontWeight: 800, color: "var(--color-text-primary)", whiteSpace: "nowrap" }}>{total}</span>
        </div>
        <p className="truncate" style={{ fontSize: 12.5, color: "var(--color-text-secondary)", margin: "3px 0 9px" }}>
          {o.orderNumber}{o.createdAt ? ` · ${format(new Date(o.createdAt), "d MMM", { locale: dateLocale(lang) })}` : ""}{o.agentName ? ` · ${o.agentName}` : ""}
        </p>
        <div className="flex items-center gap-2">
          <StatusBadge status={o.status} lang={lang} />
          {pay && <span style={{ fontSize: 11.5, fontWeight: 600, padding: "4px 9px", borderRadius: 999, color: pay.color, background: colorMix(pay.color, 9) }}>{pay[lang]}</span>}
        </div>
      </div>
    </div>
  );
}
