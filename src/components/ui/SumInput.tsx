import { useState } from "react";
import type { ComponentProps } from "react";
import { sumText, sumView } from "@/lib/decimal-input";

/**
 * Поле для денег.
 *
 * Суммы набирают с разрядами: «150 000», «150.000», «1.250.000». Общее поле
 * чисел (DecimalInput) видело в точке дробь, и оплата «150.000» записывалась
 * как сто пятьдесят. Здесь правило денег (parseSum): точка или запятая перед
 * тремя цифрами — разряды.
 *
 * Наружу всегда уходит готовое число строкой: «150.000» → «150000». Поэтому
 * тем, кто считает и отправляет, ничего знать о разрядах не нужно. Пока
 * набирают, в поле стоит набранное; вышли — число с разрядами: лишний ноль в
 * «1250000» глазом не поймать, в «1 250 000» видно сразу.
 */
type Props = Omit<ComponentProps<"input">, "type" | "onChange" | "value"> & {
  value: string;
  /** Готовое число: без пробелов и разрядов, дробь — через точку; пусто — "". */
  onValueChange: (value: string) => void;
  /** Разрешён минус: встречная запись, исправляющая ошибочную выдачу. */
  signed?: boolean;
};

export function SumInput({ value, onValueChange, signed = false, onBlur, placeholder, ...props }: Props) {
  const [typed, setTyped] = useState<string | null>(null);
  // Значение сменили снаружи («Вся сумма») — показываем его, а не набранное.
  const shown = typed !== null && sumText(typed, signed) === value ? typed : sumView(value);
  return (
    <input
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder === undefined ? undefined : sumView(placeholder)}
      value={shown}
      onChange={e => {
        const raw = e.target.value.replace(signed ? /[^\d.,\s\u00A0\u202F\u2212\u2013-]/g : /[^\d.,\s\u00A0\u202F]/g, "");
        setTyped(raw);
        onValueChange(sumText(raw, signed));
      }}
      onBlur={e => { setTyped(null); onBlur?.(e); }}
    />
  );
}
