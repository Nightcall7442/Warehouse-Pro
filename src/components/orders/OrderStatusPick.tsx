import type { CSSProperties } from "react";
import { useLang } from "@/i18n";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { STATUS } from "@/components/orders/theme-tokens";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { colorMix } from "@/lib/color-mix";

/** Состояние заказа рядом с его именем: офису — список, остальным — та же метка без выбора. */
export function OrderStatusPick({ status, canChange, onChange, tall }: {
  status: string; canChange: boolean; onChange: (status: string) => void;
  /** Телефон: под палец. */
  tall?: boolean;
}) {
  const { lang } = useLang();
  const color = STATUS[status]?.dot ?? "var(--color-text-secondary)";
  if (!canChange) return <span className="state-pill" style={{ "--pill": color } as CSSProperties}>{labelled(ORDER_STATUS_LABEL, status, lang)}</span>;
  return (
    <Select value={status} onValueChange={next => { if (next !== status) onChange(next); }}>
      <SelectTrigger className="status-select" data-testid="order-status" aria-label={lang === "uz" ? "Buyurtma holati" : "Статус заказа"}
        style={{ width: "auto", height: tall ? 40 : 36, padding: "0 12px 0 14px", border: "none", borderRadius: 999, boxShadow: "none", fontSize: tall ? 14 : 13, fontWeight: 700, color, background: colorMix(color, 13) }}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(ORDER_STATUS_LABEL).map(([key, label]) => (
          <SelectItem key={key} value={key} style={{ minHeight: tall ? 44 : 36, fontSize: 13.5 }}>{lang === "uz" ? label.uz : label.ru}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
