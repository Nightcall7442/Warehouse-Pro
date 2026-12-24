import type { CSSProperties } from "react";
import { useLang } from "@/i18n";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { STATUS } from "@/components/orders/theme-tokens";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { colorMix, tintInk } from "@/lib/color-mix";

/** Состояние заказа рядом с его именем: офису — список, остальным — та же метка без выбора. */
export function OrderStatusPick({ status, canChange, onChange, tall, row }: {
  status: string; canChange: boolean; onChange: (status: string) => void;
  /** Телефон: под палец. */
  tall?: boolean;
  /** В строке списка: чей это статус (для чтения с экрана), и размер поменьше. */
  row?: string;
}) {
  const { lang } = useLang();
  const color = STATUS[status]?.dot ?? "var(--color-text-secondary)";
  if (!canChange) return <span className="state-pill" style={{ "--pill": color } as CSSProperties}>{labelled(ORDER_STATUS_LABEL, status, lang)}</span>;
  return (
    <Select value={status} onValueChange={next => { if (next !== status) onChange(next); }}>
      <SelectTrigger className="status-select" data-testid={row ? undefined : "order-status"} aria-label={`${lang === "uz" ? "Buyurtma holati" : "Статус заказа"}${row ? ` ${row}` : ""}`}
        style={{ width: "auto", height: row ? 34 : tall ? 40 : 36, padding: row ? "0 10px 0 12px" : "0 12px 0 14px", border: "none", borderRadius: 999, boxShadow: "none", whiteSpace: "nowrap", fontSize: row ? 12.5 : tall ? 14 : 13, fontWeight: row ? 600 : 700, color: tintInk(color), background: colorMix(color, 13) }}>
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
