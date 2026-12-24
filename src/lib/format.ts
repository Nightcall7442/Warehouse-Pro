const QTY: Record<number, Intl.NumberFormat> = {};

/**
 * Количество или вес для показа: не больше `maxDecimals` знаков, без хвостовых
 * нулей («200», а не «200.00»), с запятой и разрядами — «85,5», «1 480».
 *
 * Раньше здесь печаталось число как в коде: рядом с «1 250 000 сум» стояло
 * «1480 шт» и «85.5 кг», и точка читалась то дробью, то разрядом.
 *
 * Только для показа. В поле ввода, на сервер и в Excel уходит само число.
 */
export function formatQty(value: number | string | null | undefined, maxDecimals = 2): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  // Сначала округлить, потом печатать: «−0» вместо «0» — от остатка в −0,001.
  const rounded = Number(num.toFixed(maxDecimals)) || 0;
  return (QTY[maxDecimals] ??= new Intl.NumberFormat("ru-RU", { maximumFractionDigits: maxDecimals })).format(rounded).replace("-", "−");
}

/**
 * Процент для показа: «26,4%», «−15%», со знаком — «+13,6%»; числа нет — «—».
 *
 * Каждый экран печатал его сам: «75.0%» в отчётах, «26,4%» в прибыли, «-15%»
 * дефисом в прайс-листе. Точка и лишний «.0» — вид кода, а не бумаги.
 */
export function formatPct(value: number | string | null | undefined, { digits = 1, signed = false }: { digits?: number; signed?: boolean } = {}): string {
  if (value == null || value === "" || !Number.isFinite(Number(value))) return "—";
  const text = formatQty(value, digits);
  return `${signed && Number(value) > 0 && text !== "0" ? "+" : ""}${text}%`;
}
