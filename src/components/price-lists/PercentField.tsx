import { useState } from "react";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { useTranslate } from "@/i18n";

type Side = "off" | "up";

/**
 * Процент к цене карточки: «Скидка 7» или «Наценка 5». Наружу — «-7» и «5».
 *
 * Скидку набирали минусом, а на цифровой клавиатуре iPhone минуса нет вовсе:
 * правило «−7 %» с телефона было не поставить. Сторону теперь выбирают
 * словом; набранный или вставленный минус по-прежнему понятен.
 */
export function PercentField({ value, onValueChange, label, placeholder = "7", "data-testid": testId }: {
  value: string; onValueChange: (value: string) => void; label: string; placeholder?: string; "data-testid"?: string;
}) {
  const t = useTranslate();
  const [kept, setKept] = useState<Side>("off");
  const n = Number(value);
  // Пусто или ноль — стороны у числа нет, помним выбранную.
  const side: Side = !n ? kept : n < 0 ? "off" : "up";
  const digits = value.replace(/^-/, "");
  const put = (next: Side, d: string) => {
    setKept(next);
    onValueChange(next === "off" && Number(d) > 0 ? `-${d}` : d);
  };

  return (
    <div className="pct-field">
      <div className="seg" role="group" aria-label={label}>
        <button type="button" aria-pressed={side === "off"} onClick={() => put("off", digits)}>{t("Скидка", "Chegirma")}</button>
        <button type="button" aria-pressed={side === "up"} onClick={() => put("up", digits)}>{t("Наценка", "Ustama")}</button>
      </div>
      <label className="pct-box">
        <DecimalInput className="neo-input" aria-label={label} placeholder={placeholder} value={digits} data-testid={testId}
          onValueChange={v => put(v.startsWith("-") ? "off" : side, v.replace(/^-/, ""))} />
        <span aria-hidden="true">%</span>
      </label>
    </div>
  );
}
