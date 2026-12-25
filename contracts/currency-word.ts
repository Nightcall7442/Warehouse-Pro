/**
 * Слово валюты на языке читающего.
 *
 * У организации валюта записана одним словом — «сум», а читают по-русски и
 * по-узбекски: «52 000 сум» посреди узбекского экрана, уведомления или ответа
 * бота — русское слово. Чужие знаки ($, €) не трогаются.
 */
const SUM = { ru: "сум", uz: "so'm" } as const;
/** Как это слово пишут в настройках: апострофов у узбекского o' полдюжины. */
const SPELLINGS = ["сум", "сўм", "so'm", "soʻm", "so‘m", "so’m", "soʼm"];

export function currencySymbolFor(stored: string | null | undefined, lang: "ru" | "uz"): string {
  if (!stored?.trim()) return SUM[lang];
  return SPELLINGS.includes(stored.trim().toLowerCase()) ? SUM[lang] : stored;
}
