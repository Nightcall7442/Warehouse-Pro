/*
  Как сравнивается то, что человек набрал в поиске, — одно правило для сервера
  (api/lib/search-text.ts) и для списков, которые уже на экране.

  Узбекские oʻ и gʻ пишут кто чем: ' с клавиатуры компьютера, ʻ с узбекской
  раскладки телефона, ’ вставляет сам айфон. Для глаза «O'tkir», «Oʻtkir» и
  «O’tkir» — одно имя, для сравнения строк — три разных, и магазин не
  находился. Русские «ё» и «е» — та же история.
*/

export const APOSTROPHES = /['’‘ʻʼ`´]/g;

/** Строка в том виде, в каком её сравнивают: без регистра, видов апострофа, «ё» и лишних пробелов. */
export function foldText(text: string): string {
  return text.toLowerCase().replace(APOSTROPHES, "'").replace(/ё/g, "е").replace(/\s+/g, " ").trim();
}

/**
 * Цифры номера, если строка похожа на телефон; иначе null.
 *
 * Номер записан как пришлось: «+998901234567», «90-123-45-67» — поэтому и
 * строка, и номер сводятся к цифрам.
 */
export function phoneDigits(raw: string, atLeast = 5): string | null {
  const s = raw.trim();
  if (!/^[\d\s+()\-.]+$/.test(s)) return null;
  let digits = s.replace(/\D/g, "");
  if (digits.length < atLeast) return null;
  // Полный номер с кодом страны находит и записанный без кода: «+998 90 123
  // 45 67» → «901234567», а это подстрока обеих записей.
  if (digits.length === 12 && digits.startsWith("998")) digits = digits.slice(3);
  return digits;
}

/*
  Три цифры, а не пять: пять нужны там, где рядом номера заказов («1490» — это
  заказ №1490, а не чей-то телефон). В списке людей, магазинов и поставщиков
  номеров заказов нет, и последние четыре цифры телефона — обычный вопрос.
*/
export const PHONE_TAIL = 3;

type Field = string | null | undefined;

/**
 * Поиск по списку, который уже на экране. Строка готовится один раз, поля
 * сверяются по одному:
 *
 *   const hit = finder(search);
 *   shops.filter(s => hit(s.name, s.ownerName) || hit.phone(s.phone))
 *
 * Пустая строка подходит под всё. Пробел в конце не мешает: его ставит сама
 * клавиатура телефона после подсказанного слова.
 */
export function finder(query: string) {
  const q = foldText(query);
  const digits = phoneDigits(query, PHONE_TAIL);
  const hit = (...fields: Field[]) => !q || fields.some(f => !!f && foldText(f).includes(q));
  return Object.assign(hit, {
    /** Есть ли что искать. */
    any: q !== "",
    starts: (field: Field) => !!q && !!field && foldText(field).startsWith(q),
    /** С начала любого слова: «ра» — это «Рахмат», а не «возвРАты». */
    word: (field: Field) => !!q && !!field && ` ${foldText(field)}`.includes(` ${q}`),
    phone: (phone: Field) => !!digits && !!phone && phone.replace(/\D/g, "").includes(digits),
  });
}
