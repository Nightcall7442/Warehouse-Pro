/** Самый длинный товарный код — ITF-14, на коробе. */
const LONGEST = 14;

/**
 * Как ещё может быть записан тот же штрих-код. Прочитанный вид — первым.
 *
 * Двенадцать цифр на упаковке — это тринадцатизначный код с нулём впереди.
 * Камера iPhone этот ноль отбрасывает, таблица теряет при импорте, а
 * сканер-пистолет отдаёт как есть: товар лежал в каталоге, а сканер отвечал
 * «не найден».
 *
 * Короткие коды — свои, складские: там «001» и «01» — разные товары.
 */
export function barcodeVariants(code: string): string[] {
  const plain = code.trim();
  const bare = plain.replace(/^0+/, "");
  if (!/^\d{7,}$/.test(bare)) return [plain];
  const all = Array.from({ length: Math.max(1, LONGEST - bare.length + 1) }, (_, i) => bare.padStart(bare.length + i, "0"));
  return [plain, ...all.filter(v => v !== plain)];
}
