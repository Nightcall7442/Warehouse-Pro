import type { Cell as SheetCell, Worksheet } from "exceljs";
import type { UiLang } from "@contracts/error-messages";
import { columnLabel, numberKind, templateFields, UNIT_CHOICES, type ImportType, type ProductField, type ShopField } from "./import-columns";
import { HELP_SHEETS } from "./import-file";
import { bothIn, type Both } from "./import-row";

/*
  Шаблон Excel.

  На первом листе — только заголовки. Прежде там лежали тридцать шесть чужих
  товаров и тридцать магазинов с долгами: кто не стёр их перед загрузкой,
  получал чужой каталог и придуманные долги. Примеры теперь на своём листе,
  и загрузка его не читает.
*/

type Hint = readonly [what: string, example: string];

const productHints = (both: Both): Record<ProductField, Hint> => ({
  code: [both("Ваш код товара. Пусто — программа выдаст номер сама", "Mahsulot kodingiz. Bo'sh bo'lsa — dastur o'zi raqam beradi"), "TOM-001"],
  barcode: [both("Цифры под штрихкодом", "Shtrix-kod ostidagi raqamlar"), "4780123456789"],
  name: [both("Обязательно. До 255 знаков", "Majburiy. 255 belgigacha"), both("Помидоры свежие", "Pomidor")],
  category: [both("Одинаковое название — одна категория", "Bir xil nom — bitta kategoriya"), both("Овощи", "Sabzavotlar")],
  costPrice: [both("Цена закупки за единицу, в сумах", "Bir birlik uchun xarid narxi, so'mda"), "8500"],
  unitPrice: [both("Цена продажи за единицу, в сумах. Пусто — товар встанет без цены", "Bir birlik uchun sotish narxi, so'mda. Bo'sh bo'lsa — narxsiz kiritiladi"), "12000"],
  unit: [`${both("Одно из", "Shulardan biri")}: ${both(UNIT_CHOICES.ru, UNIT_CHOICES.uz)}`, both("кг", "kg")],
  unitWeight: [both("Сколько весит одна единица — для погрузочного листа", "Bir birlik og'irligi — yuklash varaqasi uchun"), "1"],
  reorderPoint: [both("При каком остатке товар пора заказать. Пусто — как в настройках организации", "Qancha qolganda buyurtma berish kerak. Bo'sh bo'lsa — tashkilot sozlamasidagidek"), "50"],
  initialStock: [both("Сколько лежит на основном складе сейчас", "Hozir asosiy omborda qancha bor"), "100"],
  description: [both("Любые слова о товаре", "Mahsulot haqida istalgan so'zlar"), both("Первый сорт", "Birinchi nav")],
  photoUrl: [both("Ссылка на картинку, начинается с https://", "Rasmga havola, https:// bilan boshlanadi"), ""],
  ikpu: [both("17 цифр из каталога tasnif.soliq.uz", "tasnif.soliq.uz katalogidan 17 raqam"), ""],
  packageCode: [both("Код упаковки из того же каталога", "O'sha katalogdan qadoq kodi"), ""],
  vatRate: [both("12, 0 или «без НДС»", "12, 0 yoki «QQSsiz»"), ""],
});

const shopHints = (both: Both): Record<Exclude<ShopField, "place">, Hint> => ({
  name: [both("Обязательно. До 255 знаков", "Majburiy. 255 belgigacha"), "Рахмат Савдо"],
  ownerName: [both("Кто хозяин или с кем говорить", "Egasi yoki kim bilan gaplashish kerak"), "Ибрагимов Рустам"],
  phone: [both("Один номер. По нему и названию магазин узнаётся при повторной загрузке", "Bitta raqam. Qayta yuklashda do'kon shu raqam va nomi bilan taniladi"), "+998911000005"],
  city: ["", both("Ташкент", "Toshkent")],
  district: [both("Он же станет территорией, если столбец «Территория» пуст", "«Hudud» ustuni bo'sh bo'lsa, u hudud ham bo'ladi"), both("Сергели", "Sergeli")],
  address: [both("Улица и дом", "Ko'cha va uy"), "Алмазар 8"],
  debt: [both("Сколько магазин должен вам сегодня, в сумах. Запишется начальным долгом", "Do'kon bugun sizga qancha qarz, so'mda. Boshlang'ich qarz sifatida yoziladi"), "150000"],
  gpsLat: [both("Первое число координат", "Koordinataning birinchi soni"), "41.2934"],
  gpsLng: [both("Второе число координат", "Koordinataning ikkinchi soni"), "69.2564"],
  territory: [both("Новая территория заведётся сама", "Yangi hudud o'zi ochiladi"), both("Юг", "Janub")],
  notes: [both("Любые слова о магазине", "Do'kon haqida istalgan so'zlar"), ""],
  taxId: [both("ИНН — 9 цифр, ПИНФЛ — 14", "STIR — 9 raqam, JSHSHIR — 14"), ""],
  vatPayer: [both("да или нет", "ha yoki yo'q"), both("нет", "yo'q")],
});

const PRODUCT_ROWS = [
  ["TOM-001", "4780123456789", "Помидоры свежие", "Овощи", 8500, 12000, "кг", 1, 50, 100, "Первый сорт"],
  ["", "4780123456800", "Молоко Eataly 1л", "Молочные продукты", 8200, 11500, "шт", 1.03, 50, 80, ""],
  ["VOD-001", "4780123456809", "Вода 1.5л", "Напитки", 2800, 4200, "шт", 1.5, 100, 160, "Без газа"],
  ["PEP-006", "4780123456813", "Пепси 1.5л, упаковка 6 шт", "Напитки", 21000, 33000, "упаковка", 9, 20, 40, ""],
  ["MUK-001", "", "Мука высший сорт", "Бакалея", 5400, 6800, "кг", 1, 200, 320, ""],
];
const SHOP_ROWS = [
  ["Олтин Дала savdo", "Эркаев Дилшод", "+998911000001", "Ташкент", "Юнусабад", "Беруни 22", 0, 41.3603, 69.2853, "Север", ""],
  ["Барока Market", "Юсупова Дилноза", "+998911000002", "Ташкент", "Шайхонтохур", "Амир Темур 5", 850000, 41.3111, 69.2797, "Центр", "Постоянный клиент"],
  ["Рахмат Савдо", "Ибрагимов Рустам", "+998911000005", "Ташкент", "Сергели", "Алмазар 8", 150000, 41.2934, 69.2564, "Юг", ""],
];

/** Чем Excel портит длинные цифры: код, штрихкод, телефон и реквизиты — текстом с первого дня. */
const AS_TEXT = new Set(["code", "barcode", "phone", "ikpu", "packageCode", "taxId"]);
/** Подсказка в ячейке — список, но вписать можно и другое: прочтёт сама загрузка. */
const CHOICES: Record<string, Record<UiLang, string>> = {
  unit: UNIT_CHOICES,
  vatRate: { ru: "12, 0, без НДС", uz: "12, 0, QQSsiz" },
  vatPayer: { ru: "да, нет", uz: "ha, yo'q" },
};

const INK = "FF26241F", GOLD = "FFE2B857", LINE = "FFD9D3C7";
const edge = { style: "thin", color: { argb: LINE } } as const;
const paint = (cell: SheetCell, required: boolean) => {
  cell.font = { bold: true, size: 11, color: { argb: required ? INK : "FFFFFFFF" } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: required ? GOLD : INK } };
  cell.border = { top: edge, bottom: edge, left: edge, right: edge };
  cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
};

function headed(sheet: Worksheet, type: ImportType, lang: UiLang) {
  const fields = templateFields(type);
  const row = sheet.addRow(fields.map(f => columnLabel(type, f, lang)));
  row.height = 34;
  fields.forEach((field, i) => {
    paint(row.getCell(i + 1), field === "name");
    const column = sheet.getColumn(i + 1);
    column.width = field === "name" || field === "description" || field === "address" ? 30 : Math.max(14, Math.min(20, columnLabel(type, field, lang).length + 2));
    if (AS_TEXT.has(field)) column.numFmt = "@";
    else if (numberKind(type, field) === "money") column.numFmt = "#,##0.##";
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  return fields;
}

export async function buildTemplate(type: ImportType, lang: UiLang): Promise<{ base64: string; filename: string }> {
  const ExcelJS = (await import("exceljs")).default;
  const both = bothIn(lang), goods = type === "products";
  const book = new ExcelJS.Workbook();

  const blank = book.addWorksheet(goods ? both("Товары", "Mahsulotlar") : both("Магазины", "Do'konlar"));
  const fields = headed(blank, type, lang);
  // Проверка данных у exceljs есть, а в описании типов её забыли.
  const lists = (blank as unknown as { dataValidations: { add(range: string, rule: object): void } }).dataValidations;
  fields.forEach((field, i) => {
    if (!CHOICES[field]) return;
    const letter = blank.getColumn(i + 1).letter;
    lists.add(`${letter}2:${letter}5000`, { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`"${CHOICES[field][lang].replace(/, /g, ",")}"`] });
  });

  const guide = book.addWorksheet(HELP_SHEETS.guide[lang]);
  const top = guide.addRow([both("Столбец", "Ustun"), both("Что писать", "Nima yoziladi"), both("Пример", "Namuna")]);
  top.height = 24;
  top.eachCell(cell => paint(cell, false));
  const hints: Record<string, Hint> = goods ? productHints(both) : shopHints(both);
  for (const field of fields) {
    const row = guide.addRow([columnLabel(type, field, lang), ...hints[field]]);
    row.getCell(1).font = { bold: true };
    row.eachCell(cell => { cell.alignment = { vertical: "top", wrapText: true }; });
  }
  guide.addRow([]);
  for (const line of [
    both("Столбцы можно переставлять и удалять — обязателен только «Название».", "Ustunlarni almashtirish va o'chirish mumkin — faqat «Nomi» majburiy."),
    both("Перед загрузкой программа покажет, что новое, что уже есть и что нужно исправить. До этого ничего не записывается.", "Yuklashdan oldin dastur nima yangi, nima allaqachon bor va nimani tuzatish kerakligini ko'rsatadi. Ungacha hech narsa yozilmaydi."),
    both("Тот же файл можно загрузить ещё раз: уже заведённое не повторится и не изменится.", "Shu faylni yana yuklash mumkin: kiritilganlari takrorlanmaydi va o'zgarmaydi."),
  ]) guide.addRow([line]);
  guide.columns.forEach((column, i) => { column.width = [30, 70, 24][i]; });

  const example = book.addWorksheet(HELP_SHEETS.example[lang]);
  headed(example, type, lang);
  for (const row of goods ? PRODUCT_ROWS : SHOP_ROWS) example.addRow(row);

  const buffer = await book.xlsx.writeBuffer();
  return {
    base64: Buffer.from(buffer).toString("base64"),
    filename: goods ? both("Шаблон товаров.xlsx", "Mahsulotlar shabloni.xlsx") : both("Шаблон магазинов.xlsx", "Do'konlar shabloni.xlsx"),
  };
}
