/**
 * Ширина числа в его же кегле: цифра Manrope — 0,62, пробел — 0,2, запятая — 0,32.
 *
 * Долг в миллиардах вылезал из плитки: кегль один на все числа. Плитка —
 * контейнер (container: stat), и число уменьшается ровно настолько, чтобы
 * в неё встать: min(1em, 100cqw / ширина).
 */
export const fitEm = (text: string, unit = "") => {
  const ems = (s: string, letter: number) => [...s].reduce((n, c) => n + (/\s/.test(c) ? .2 : /[.,]/.test(c) ? .32 : letter), 0);
  return `min(1em, calc(100cqw / ${Math.max(1, ems(text, .62) + ems(unit, .64) / 2).toFixed(2)}))`;
};
