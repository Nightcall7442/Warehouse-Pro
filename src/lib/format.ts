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
