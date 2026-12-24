import { foldText } from "@contracts/search-text";
import type { UiLang } from "@contracts/error-messages";

/*
  Как столбцы и единицы называются в чужих файлах.

  Прайс приходит из 1С, из тетради, от прежней программы, и «Наименование»,
  «Номенклатура», «Товар» и «Nomi» — один и тот же столбец. Узнанные столбцы
  показываются человеку до загрузки, неузнанные — перечисляются: молча
  пропавший столбец «Цена опт.» выяснялся по нулям в каталоге.
*/

export type ImportType = "products" | "shops";
/** Что за число в столбце: от этого зависит, как читать «150.000» (lib/import-number.ts). */
export type NumberKind = "money" | "weight" | "count";
/** ru и uz — как столбец назван в шаблоне; also — как его называют в жизни. */
interface Field { ru: string; uz: string; also?: string; number?: NumberKind }

const PRODUCTS = {
  code: { ru: "Код", uz: "Kod", also: "code, артикул, арт, sku, код товара, артикул товара, artikul, tovar kodi, mahsulot kodi" },
  barcode: { ru: "Штрихкод", uz: "Shtrix-kod", also: "barcode, штрих код, баркод, ean, ean 13, ean13, shtrixkod, shtrix kodi" },
  name: { ru: "Название", uz: "Nomi", also: "name, наименование, наименование товара, название товара, товар, номенклатура, продукт, nom, tovar, mahsulot, tovar nomi, mahsulot nomi, номи, маҳсулот, товар номи, маҳсулот номи" },
  category: { ru: "Категория", uz: "Kategoriya", also: "category, группа, группа товаров, товарная группа, вид товара, toifa, guruh, turkum, тоифа, гуруҳ" },
  costPrice: { ru: "Себестоимость (сум)", uz: "Tannarx (so'm)", also: "cost, costprice, cost price, закупка, закуп, цена закупки, закупочная цена, цена прихода, приходная цена, kelish narxi, olish narxi, xarid narxi, tannarxi, таннарх, келиш нархи", number: "money" },
  unitPrice: { ru: "Цена продажи (сум)", uz: "Sotish narxi (so'm)", also: "цена, price, unitprice, unit price, продажа, продажная цена, оптовая цена, цена опт, розничная цена, цена за единицу, narx, narxi, sotuv narxi, нарх, нархи, сотиш нархи", number: "money" },
  unit: { ru: "Ед. измерения", uz: "O'lchov birligi", also: "unit, единица, единица измерения, ед изм, ед, o'lchov, birlik, birligi, ўлчов бирлиги, бирлик" },
  unitWeight: { ru: "Вес (кг)", uz: "Og'irligi (kg)", also: "weight, unitweight, unit weight, вес единицы, масса, og'irlik, vazn, vazni, оғирлиги, вазни", number: "weight" },
  reorderPoint: { ru: "Мин. остаток", uz: "Min. qoldiq", also: "минимальный остаток, reorder, reorderpoint, reorder point, точка заказа, порог, порог дозаказа, minimal qoldiq, eng kam qoldiq", number: "count" },
  initialStock: { ru: "Остаток на складе", uz: "Ombordagi qoldiq", also: "stock, остаток, остатки, начальный остаток, количество, кол во, qty, quantity, qoldiq, soni, miqdor, miqdori, қолдиқ, сони", number: "count" },
  description: { ru: "Описание", uz: "Tavsif", also: "description, комментарий, примечание, izoh, тавсиф, изоҳ" },
  photoUrl: { ru: "Фото URL", uz: "Rasm havolasi", also: "фото, photo, photourl, photo url, image, картинка, изображение, rasm, surat" },
  ikpu: { ru: "ИКПУ (17 цифр)", uz: "MXIK (17 raqam)", also: "мхик, икпу мхик, ikpu, mxik kodi, код икпу, код мхик" },
  packageCode: { ru: "Код упаковки", uz: "Qadoq kodi", also: "package code, packagecode" },
  vatRate: { ru: "Ставка НДС (12 / 0 / без НДС)", uz: "QQS stavkasi (12 / 0 / QQSsiz)", also: "ндс, vat, vatrate, qqs" },
} as const satisfies Record<string, Field>;

const SHOPS = {
  name: { ru: "Название", uz: "Nomi", also: "name, магазин, название магазина, наименование, точка, торговая точка, клиент, контрагент, покупатель, do'kon, do'kon nomi, mijoz, номи, дўкон, дўкон номи, мижоз" },
  ownerName: { ru: "Владелец", uz: "Egasi", also: "owner, ownername, owner name, хозяин, контактное лицо, контакт, фио, do'kon egasi, mas'ul shaxs, эгаси" },
  phone: { ru: "Телефон", uz: "Telefon", also: "phone, тел, номер телефона, номер, tel, telefon raqami, raqami, телефон рақами" },
  city: { ru: "Город", uz: "Shahar", also: "city, шаҳар" },
  district: { ru: "Район", uz: "Tuman", also: "district, туман" },
  address: { ru: "Адрес", uz: "Manzil", also: "address, улица, manzili, ko'cha, манзил" },
  debt: { ru: "Долг", uz: "Qarz", also: "debt, сумма долга, задолженность, дебиторка, qarzi, қарз, қарзи", number: "money" },
  gpsLat: { ru: "Широта", uz: "Kenglik", also: "lat, latitude, gpslat, кенглик" },
  gpsLng: { ru: "Долгота", uz: "Uzunlik", also: "lng, lon, long, longitude, gpslng, узунлик" },
  place: { ru: "Координаты", uz: "Koordinatalar", also: "gps, геолокация, геопозиция, локация, location, lokatsiya, koordinata, локация ссылка, координата" },
  territory: { ru: "Территория", uz: "Hudud", also: "territory, зона, ҳудуд" },
  notes: { ru: "Примечания", uz: "Izohlar", also: "notes, примечание, заметки, комментарий, izoh, изоҳ" },
  taxId: { ru: "ИНН/ПИНФЛ (9 или 14 цифр)", uz: "STIR/JSHSHIR (9 yoki 14 raqam)", also: "инн, пинфл, стир, stir, inn, pinfl, jshshir, taxid, tax id" },
  vatPayer: { ru: "Плательщик НДС (да/нет)", uz: "QQS to'lovchi (ha/yo'q)", also: "ндс, vatpayer, vat payer" },
} as const satisfies Record<string, Field>;

export type ProductField = keyof typeof PRODUCTS;
export type ShopField = keyof typeof SHOPS;
const FIELDS: Record<ImportType, Record<string, Field>> = { products: PRODUCTS, shops: SHOPS };

/** Имя столбца так, как оно стоит в шаблоне: этими словами строка и отказывает. */

/** «Ед.изм», «Ед. изм.» и «ед изм» — одно. */
const plain = (title: string) => foldText(title).replace(/[^\p{L}\p{N}']+/gu, " ").trim();
const bare = (title: string) => plain(title.replace(/\([^)]*\)/g, " ").replace(/,\s*(сум|сўм|so.?m|uzs|кг|kg|шт|dona)\.?\s*$/i, ""));

/** «Цена, $» — не сумы: такой столбец лучше назвать неузнанным, чем прочитать в сто двадцать раз дешевле. */
export const FOREIGN_MONEY = /usd|\$|€|\beur|у\.\s?е|доллар|руб|₽/i;

const lookup = (type: ImportType) => {
  const exact = new Map<string, string>(), close = new Map<string, string>();
  for (const [field, f] of Object.entries(FIELDS[type])) {
    for (const title of [f.ru, f.uz]) { exact.set(plain(title), field); exact.set(bare(title), field); }
    for (const word of (f.also ?? "").split(",")) if (word.trim()) close.set(plain(word), field);
  }
  return { exact, close };
};
const LOOKUP: Record<ImportType, ReturnType<typeof lookup>> = { products: lookup("products"), shops: lookup("shops") };

export interface ImportColumn { field: string; index: number; title: string }

/**
 * Какие столбцы файла — наши.
 *
 * Сначала — подписанные точно как в шаблоне, потом похожие: рядом с «Цена
 * продажи» столбец «Цена» — не второй ценник, а чужой столбец. Прежде
 * побеждал тот, что правее.
 */
export function matchColumns(headers: string[], type: ImportType): { columns: ImportColumn[]; ignored: string[] } {
  const { exact, close } = LOOKUP[type];
  const taken = new Map<string, ImportColumn>();
  const matched = new Set<number>();
  for (const words of [exact, close]) {
    headers.forEach((title, index) => {
      if (matched.has(index) || !title || FOREIGN_MONEY.test(title)) return;
      const field = words.get(plain(title)) ?? words.get(bare(title));
      if (!field || taken.has(field)) return;
      taken.set(field, { field, index, title });
      matched.add(index);
    });
  }
  return {
    columns: [...taken.values()].sort((a, b) => a.index - b.index),
    ignored: headers.filter((h, i) => h && !matched.has(i)),
  };
}

/** Похожа ли строка на заголовки: без «Названия» — нет, иначе — сколько столбцов узнано. */
export function headingScore(headers: string[], type: ImportType): number {
  const { columns } = matchColumns(headers, type);
  return columns.some(c => c.field === "name") ? columns.length : 0;
}

export const columnLabel = (type: ImportType, field: string, lang: UiLang) => FIELDS[type][field][lang];
export const numberKind = (type: ImportType, field: string): NumberKind | undefined => FIELDS[type][field].number;
/** Столбцы шаблона по порядку. «Координаты» — запасной ход для чужих файлов, в шаблоне их две. */
export const templateFields = (type: ImportType) => Object.keys(FIELDS[type]).filter(f => f !== "place");

// ── Единицы измерения ───────────────────────────────────────────────────────

export type Unit = "kg" | "l" | "pcs" | "box" | "pack" | "m" | "block";

const UNIT_WORDS: Record<Unit, string> = {
  pcs: "шт, штук, штука, штуки, ед, единица, pcs, pc, piece, dona, ta, дона, та",
  kg: "кг, килограмм, килограммы, kg, kilogramm, kilogram",
  l: "л, литр, литры, литров, l, litr, liter, litre",
  box: "ящ, ящик, ящики, кор, короб, коробка, коробки, box, quti, yashik, korobka, қути, яшик",
  pack: "упак, уп, упк, упаковка, упаковки, пач, пачка, пачки, пакет, pack, paket, pachka, qadoq, қадоқ",
  m: "м, метр, метры, метров, пог м, m, metr, meter, metre",
  block: "бл, блок, блоки, block, blok",
};
/** Одна такая — одна штука. О замене говорится вслух. */
const COUNTED_AS_PIECES = "бут, бутылка, бутылки, банка, банки, бан, мешок, мешки, рулон, рулоны, пара, пары, комплект, набор, тюбик, ведро, канистра, butilka, shisha, banka, qop, rulon, juft, to'plam, қоп, жуфт";

const UNITS = new Map<string, Unit>();
for (const [unit, words] of Object.entries(UNIT_WORDS)) for (const w of words.split(",")) UNITS.set(plain(w), unit as Unit);
const PIECES = new Set(COUNTED_AS_PIECES.split(",").map(plain));

export const UNIT_CHOICES: Record<UiLang, string> = {
  ru: "шт, кг, л, м, ящик, упаковка, блок",
  uz: "dona, kg, l, m, quti, qadoq, blok",
};

/**
 * Единица из ячейки; пусто — штуки. null — такой единицы нет.
 *
 * Незнакомая («т», «гр») молча становилась штуками: тонна сахара ложилась в
 * каталог одной штукой.
 */
export function importUnit(text: string): { unit: Unit; instead?: string } | null {
  const word = plain(text);
  if (!word) return { unit: "pcs" };
  const unit = UNITS.get(word);
  if (unit) return { unit };
  return PIECES.has(word) ? { unit: "pcs", instead: text } : null;
}
