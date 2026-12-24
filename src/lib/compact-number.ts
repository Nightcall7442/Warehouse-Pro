/** «18,4 млн» — коротко и по-русски: латинская M посреди русского экрана чужая. Валюты здесь нет — её добавляет useCurrency. */
export function compactNumber(num: number, lang: "ru" | "uz"): string {
  const abs = Math.abs(num);
  const cut = (by: number, word: { ru: string; uz: string }) => `${(num / by).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ${word[lang]}`;
  return abs >= 1_000_000_000 ? cut(1_000_000_000, { ru: "млрд", uz: "mlrd" })
    : abs >= 1_000_000 ? cut(1_000_000, { ru: "млн", uz: "mln" })
    : abs >= 1_000 ? cut(1_000, { ru: "тыс.", uz: "ming" })
    : num.toLocaleString("ru-RU");
}
