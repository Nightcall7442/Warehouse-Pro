import * as React from "react";
import { normalizeDecimalInput } from "@/lib/decimal-input";

/**
 * Поле для цены, суммы, веса и количества.
 *
 * Отличие от type="number" в том, что введённое не пропадает. Браузер с
 * русской локалью на «12,5» отдаёт пустую строку и не считает это ошибкой —
 * см. lib/decimal-input.ts. Здесь запятая просто становится точкой.
 *
 * inputMode="decimal" оставляет на телефоне цифровую клавиатуру, а type="text"
 * не даёт браузеру вмешиваться в содержимое поля.
 */
type Props = Omit<React.ComponentProps<"input">, "type" | "onChange" | "value"> & {
  value: string;
  /** Получает уже приведённое значение: с точкой, без пробелов. */
  onValueChange: (value: string) => void;
};

/**
 * То же для тех, кто хранит число, а не строку: «1.» посреди набора «1.5»
 * числом не выразить, и без памяти о набранном точка исчезала бы.
 */
export function QuantityInput({ value, onValueChange, onBlur, ...props }: Omit<Props, "value" | "onValueChange"> & {
  /** Ноль показывается пустым полем. */
  value: number;
  onValueChange: (value: number) => void;
}) {
  const [typed, setTyped] = React.useState<string | null>(null);
  // Родитель ограничил число («больше заказанного нельзя») — показываем его.
  const shown = typed !== null && (Number(typed) || 0) === value ? typed : value ? String(value) : "";
  return (
    <DecimalInput
      {...props}
      value={shown}
      onValueChange={v => { setTyped(v); onValueChange(Number(v) || 0); }}
      onBlur={e => { setTyped(null); onBlur?.(e); }}
    />
  );
}

export function DecimalInput({ value, onValueChange, onBlur, ...props }: Props) {
  return (
    <input
      {...props}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={e => onValueChange(normalizeDecimalInput(e.target.value))}
      // «12.» — недописанная дробь: сервер такую строку числом не считает.
      onBlur={e => { if (value.endsWith(".")) onValueChange(value.slice(0, -1)); onBlur?.(e); }}
    />
  );
}
