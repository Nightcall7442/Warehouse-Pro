import { z } from "zod";
import { checkPlanLimits } from "./lib/plan-limits";
import { existingSpelling } from "./lib/category";
import { TRPCError } from "@trpc/server";
import { createRouter, operatorQuery, can } from "./middleware";
import { getDb } from "./queries/connection";
import { products, shops, warehouses, territories, payments } from "@db/schema";
import { eq, and, sql } from "drizzle-orm";
import { cache } from "./lib/cache";
import { recordStockMovement, setStock } from "./services/stock-ledger";
import { recalcShopDebt } from "./services/shop-debt";
import { parseImportNumber } from "./lib/import-number";
import { isSafePhotoValue } from "./lib/photo-value";
import { zipDeclaredSize } from "./lib/zip-declared-size";
// Type-only: exceljs itself stays behind the dynamic imports below so it never
// lands in the boot bundle.
import type { CellValue } from "exceljs";

import { firstRow } from "./lib/db-rows";
import { uploadBase64ToS3 } from "./lib/photo-upload";
import { invalidateReports } from "./lib/report-cache";
import { SHOP_TEXT_MAX } from "@contracts/shop-text";
import { IKPU_ERROR, IKPU_RE, PACKAGE_CODE_MAX, TAX_ID_ERROR, TAX_ID_RE, onlyDigitsInput, parseVatRate, type VatRate } from "@contracts/tax-requisites";
/**
 * A spreadsheet cell is whatever exceljs hands back — a string or number for
 * the templates we publish, but also a Date, a formula result or rich text for
 * files people actually upload. Every consumer below funnels these through
 * String()/Number(), so the union is carried rather than narrowed here.
 */
type ParsedRow = Record<string, CellValue>;

/**
 * Кладёт картинку из файла в хранилище и отдаёт адрес.
 *
 * Хранилища нет — строка данных остаётся строкой данных и ложится в базу, как
 * это делает ручная загрузка фото товара (product.uploadPhoto). Прежде здесь
 * возвращалась пустая строка, и снимок пропадал молча.
 */

/**
 * Значение колонки «фото», которое браузер сможет показать.
 *
 * Раньше ячейка бралась как есть. А стоит в ней обычно не картинка: имя файла
 * из папки, откуда собирали прайс («IMG_0042.jpg»), или ссылка по http. И то,
 * и другое доезжало до тега img на экране — имя достраивалось до адреса
 * текущей страницы и давало 404, http молча блокировала политика безопасности
 * страницы, — и товар навсегда оставался с не загрузившейся картинкой.
 *
 * Отброшенное считаем: «фото не подхватилось» человек должен узнать от нас, а
 * не по серым карточкам через неделю.
 */
function usablePhoto(raw: unknown, rejected: { count: number }): string | undefined {
  const value = String(raw ?? "").trim();
  if (!value) return undefined;
  if (isSafePhotoValue(value)) return value;
  rejected.count++;
  return undefined;
}

// ── Column mappings (all supported columns) ──────────────────────────────────
const PRODUCT_COLUMNS: Record<string, string> = {
  "код": "code", "code": "code", "артикул": "code",
  "название": "name", "name": "name", "наименование": "name",
  "категория": "category", "category": "category",
  "цена продажи": "unitPrice", "цена продажи (сум)": "unitPrice", "цена": "unitPrice", "price": "unitPrice", "unitprice": "unitPrice", "продажа": "unitPrice",
  "себестоимость": "costPrice", "cost": "costPrice", "costprice": "costPrice", "себестоимость (сум)": "costPrice",
  "ед. измерения": "unit", "unit": "unit", "единица": "unit",
  "вес (кг)": "unitWeight", "weight": "unitWeight", "unitweight": "unitWeight", "вес": "unitWeight",
  "штрихкод": "barcode", "barcode": "barcode", "баркод": "barcode",
  "мин. остаток": "reorderPoint", "reorder": "reorderPoint", "reorderpoint": "reorderPoint",
  "остаток на складе": "initialStock", "stock": "initialStock", "количество": "initialStock", "qty": "initialStock", "кол-во": "initialStock", "остаток": "initialStock",
  "описание": "description", "description": "description",
  "фото": "photoUrl", "photo": "photoUrl", "photoUrl": "photoUrl", "фото url": "photoUrl", "image": "photoUrl", "картинка": "photoUrl",
  "икпу": "ikpu", "мхик": "ikpu", "икпу (мхик)": "ikpu", "икпу (17 цифр)": "ikpu", "ikpu": "ikpu", "mxik": "ikpu",
  "код упаковки": "packageCode", "package code": "packageCode", "packagecode": "packageCode", "qadoq kodi": "packageCode",
  "ставка ндс": "vatRate", "ставка ндс (12 / 0 / без ндс)": "vatRate", "ндс": "vatRate", "vat": "vatRate", "vatrate": "vatRate", "qqs": "vatRate", "qqs stavkasi": "vatRate",
};

const SHOP_COLUMNS: Record<string, string> = {
  "название": "name", "name": "name",
  "владелец": "ownerName", "owner": "ownerName", "ownername": "ownerName",
  "телефон": "phone", "phone": "phone",
  "город": "city", "city": "city",
  "район": "district", "district": "district",
  "адрес": "address", "address": "address",
  "долг": "debt", "debt": "debt",
  "широта": "gpsLat", "lat": "gpsLat", "gpslat": "gpsLat",
  "долгота": "gpsLng", "lng": "gpsLng", "gpslng": "gpsLng",
  "территория": "territory", "territory": "territory",
  "примечания": "notes", "notes": "notes",
  "инн": "taxId", "пинфл": "taxId", "инн/пинфл": "taxId", "инн / пинфл": "taxId", "инн/пинфл (9 или 14 цифр)": "taxId",
  "стир": "taxId", "stir": "taxId", "inn": "taxId", "pinfl": "taxId", "jshshir": "taxId", "taxid": "taxId",
  "плательщик ндс": "vatPayer", "плательщик ндс (да/нет)": "vatPayer", "ндс": "vatPayer", "vatpayer": "vatPayer", "vat payer": "vatPayer", "qqs to'lovchi": "vatPayer",
};

/*
  Налоговые реквизиты из файла.

  Неверный ИНН, ИКПУ или ставка — отказ строке с названной причиной, а не
  молчаливое «без реквизитов»: такие столбцы заполняют ради ЭСФ, и строка,
  вставшая без них, выглядит принятой. Правила — те же, что у ручек
  (contracts/tax-requisites.ts).

  ИКПУ числом не принимается вовсе. Это 17 цифр, а Excel хранит число с
  точностью до 15 знаков: последние цифры он уже заменил нулями, а ноль в
  начале кода срезал — восстановить из такой ячейки нечего.
*/
type TaxCell = CellValue | undefined;

/** Столбцы реквизитов в шаблоне: названия сразу говорят формат; номера — текстом (см. ниже). */
const PRODUCT_TAX_HEADERS = ["ИКПУ (17 цифр)", "Код упаковки", "Ставка НДС (12 / 0 / без НДС)"];
const SHOP_TAX_HEADERS = ["ИНН/ПИНФЛ (9 или 14 цифр)", "Плательщик НДС (да/нет)"];
const TEXT_COLUMNS = new Set(["ИКПУ (17 цифр)", "Код упаковки", "ИНН/ПИНФЛ (9 или 14 цифр)"]);
function importTaxId(raw: TaxCell): string | null | Error {
  const v = onlyDigitsInput(String(raw ?? "").trim());
  if (!v) return null;
  return TAX_ID_RE.test(v) ? v : new Error(`ИНН/ПИНФЛ «${v}»: ${TAX_ID_ERROR}`);
}
function importIkpu(raw: TaxCell): string | null | Error {
  if (typeof raw === "number") return new Error("ИКПУ записан числом — Excel теряет в нём последние цифры и ноль в начале; задайте столбцу формат «Текстовый» и впишите код заново");
  const v = onlyDigitsInput(String(raw ?? "").trim());
  if (!v) return null;
  return IKPU_RE.test(v) ? v : new Error(`ИКПУ «${v}»: ${IKPU_ERROR}`);
}
function importPackageCode(raw: TaxCell): string | null | Error {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  return v.length <= PACKAGE_CODE_MAX ? v : new Error(`Код упаковки длиннее ${PACKAGE_CODE_MAX} знаков`);
}
function importVatRate(raw: TaxCell): VatRate | null | Error {
  const r = parseVatRate(raw);
  return r === undefined ? new Error(`Ставка НДС «${String(raw).trim()}»: допустимо 12, 0 или «без НДС»`) : r;
}
function importYesNo(raw: TaxCell): boolean | null | Error {
  const v = String(raw ?? "").trim().toLowerCase();
  if (!v) return null;
  if (["да", "yes", "ha", "true", "1", "+"].includes(v)) return true;
  if (["нет", "no", "yo'q", "yoq", "false", "0", "-"].includes(v)) return false;
  return new Error(`Плательщик НДС «${v}»: напишите «да» или «нет»`);
}

function mapColumns(headers: string[], mapping: Record<string, string>): Record<string, number> {
  const result: Record<string, number> = {};
  headers.forEach((h, i) => {
    const key = h.toLowerCase().trim();
    const field = mapping[key];
    if (field) result[field] = i;
  });
  return result;
}

function parseRow(cells: CellValue[], colMap: Record<string, number>): ParsedRow {
  const row: ParsedRow = {};
  for (const [field, idx] of Object.entries(colMap)) {
    row[field] = cells[idx] ?? null;
  }
  return row;
}

/**
 * Неотрицательное число из ячейки: пусто — `fallback`, неразборчиво или
 * меньше нуля — ошибка с названием колонки (lib/import-number.ts).
 */
function importAmount(raw: CellValue | undefined, label: string, fallback: number): number | Error {
  const n = parseImportNumber(raw);
  if (n === undefined) return fallback;
  if (n === null) return new Error(`${label}: «${String(raw)}» — не число`);
  if (n < 0) return new Error(`${label}: ${String(raw)} — не может быть меньше нуля`);
  return n;
}

const SHOP_COLUMN: Record<keyof typeof SHOP_TEXT_MAX, string> = {
  name: "Название", ownerName: "Владелец", phone: "Телефон", city: "Город", district: "Район", address: "Адрес", notes: "Заметки",
};

/** Что в строке длиннее, чем помещается в карточку магазина; базе такое не отдаём — она отвечает по-английски. */
function tooLongShopText(row: ParsedRow): string | null {
  const field = (Object.keys(SHOP_TEXT_MAX) as (keyof typeof SHOP_TEXT_MAX)[])
    .find(key => String(row[key] ?? "").trim().length > SHOP_TEXT_MAX[key]);
  return field ? `${SHOP_COLUMN[field]} — не длиннее ${SHOP_TEXT_MAX[field]} символов` : null;
}

/** Ключи, по которым магазин из файла узнаётся среди уже заведённых. */
function shopKeys(s: { name: string; phone?: string | null; address?: string | null; taxId?: string | null }): string[] {
  const name = s.name.toLowerCase().replace(/\s+/g, " ").trim();
  const phone = String(s.phone ?? "").replace(/\D/g, "").slice(-9);
  const address = String(s.address ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const keys: string[] = [];
  if (s.taxId) keys.push(`inn:${s.taxId}`);
  if (phone.length >= 7) keys.push(`np:${name}|${phone}`);
  else keys.push(`na:${name}|${address}`);
  return keys;
}

/*
  Пределы импорта. Файл — не больше 6 МБ (base64 ~8 МБ; прайс на десять
  тысяч строк весит сотни килобайт); xlsx перед разбором сверяется с
  собственным оглавлением: обещает распаковаться больше чем в 60 МБ —
  отказ до распаковки (zip-бомба, аудит 20.09.2026); строк — не больше
  20 000: остальное режется с предупреждением, а не перемалывается часами.
*/
export const IMPORT_MAX_BASE64 = 8 * 1024 * 1024;
export const IMPORT_MAX_UNZIPPED = 60 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;

/** Parse file (CSV or XLSX) into headers + rows */
async function parseFile(base64: string, filename: string): Promise<{ headers: string[]; rows: CellValue[][] }> {
  const isXlsx = filename.toLowerCase().endsWith(".xlsx") || filename.toLowerCase().endsWith(".xls");

  if (isXlsx) {
    const ExcelJS = await import("exceljs");
    const workbook = new ExcelJS.Workbook();
    const bytes = Buffer.from(base64, "base64");
    const declared = zipDeclaredSize(bytes);
    if (declared === null || declared > IMPORT_MAX_UNZIPPED) {
      throw new TRPCError({ code: "BAD_REQUEST", message: declared === null ? "Файл не похож на xlsx" : "Файл слишком большой для импорта: разбейте его на части" });
    }
    // exceljs declares its own `Buffer extends ArrayBuffer`, so it wants the
    // bytes themselves rather than a Node view over a pooled allocation.
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Файл пуст" });
    const headers: string[] = [];
    const rows: CellValue[][] = [];
    sheet.eachRow((row, rowNumber) => {
      // `values` is typed for its setter, which also takes a keyed object; the
      // getter always returns the 1-indexed array whose first slot is padding.
      const values: CellValue[] = Array.isArray(row.values) ? row.values.slice(1) : [];
      if (rowNumber === 1) {
        headers.push(...values.map(h => String(h ?? "").trim()));
      } else {
        const filtered = values.map(c => c ?? null);
        if (filtered.some(c => c !== null && c !== "")) {
          rows.push(filtered);
        }
      }
    });
    if (headers.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Файл пуст" });
    if (rows.length > IMPORT_MAX_ROWS) throw new TRPCError({ code: "BAD_REQUEST", message: `Слишком много строк: ${rows.length}, предел ${IMPORT_MAX_ROWS}. Разбейте файл на части` });
    return { headers, rows };
  }

  // CSV
  // Proper CSV parser that handles quoted fields with commas inside.
  //
  // Разделитель — по строке заголовков: Excel с русской или узбекской
  // настройкой сохраняет CSV через «;» (запятая там — десятичная), и файл
  // целиком читался одной колонкой — «нет названия» на каждой строке.
  let delimiter = ",";
  function parseCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        result.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  }

  const decoded = Buffer.from(base64, "base64").toString("utf-8");
  const lines = decoded.replace(/\r\n/g, "\n").split("\n").filter(Boolean);
  if (lines.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Файл пуст" });
  const firstLine = lines[0].replace(/^\uFEFF/, "");
  const count = (ch: string) => firstLine.split(ch).length - 1;
  if (count(";") > count(",")) delimiter = ";";
  const headers = parseCsvLine(firstLine).map(h => h.replace(/^"|"$/g, ""));
  const rows = lines.slice(1).map(line => parseCsvLine(line).map(c => c.replace(/^"|"$/g, "")));
  if (rows.length > IMPORT_MAX_ROWS) throw new TRPCError({ code: "BAD_REQUEST", message: `Слишком много строк: ${rows.length}, предел ${IMPORT_MAX_ROWS}. Разбейте файл на части` });
  return { headers, rows };
}

export const importRouter = createRouter({
  /** Download template as base64 CSV with full test data */
  downloadTemplate: operatorQuery
    .input(z.object({ type: z.enum(["products", "shops"]) }))
    .query(async ({ input }) => {
      const headers = input.type === "products"
        ? ["Код", "Штрихкод", "Название", "Категория", "Себестоимость (сум)", "Цена продажи (сум)", "Ед. измерения", "Вес (кг)", "Мин. остаток", "Остаток на складе", "Описание", "Фото URL", ...PRODUCT_TAX_HEADERS]
        : ["Название", "Владелец", "Телефон", "Город", "Район", "Адрес", "Долг", "Широта", "Долгота", "Территория", "Примечания", ...SHOP_TAX_HEADERS];

      const examples = input.type === "products"
        ? [
            ["TOM-001", "4780123456789", "Помидоры свежие", "Овощи", "8500", "12000", "kg", "1.000", "50", "100", "Первый сорт, свежий урожай", ""],
            ["OGU-001", "4780123456790", "Огурцы тепличные", "Овощи", "7200", "10500", "kg", "1.000", "40", "80", "Тепличные, хрустящие", ""],
            ["KAP-001", "4780123456791", "Капуста белокочанная", "Овощи", "3500", "5500", "kg", "1.000", "60", "90", "Свежая капуста", ""],
            ["MOR-001", "4780123456792", "Морковь мытая", "Овощи", "4200", "6800", "kg", "1.000", "45", "70", "Мытая, высший сорт", ""],
            ["LUK-001", "4780123456793", "Лук репчатый", "Овощи", "2800", "4500", "kg", "1.000", "80", "120", "Репчатый, желтый", ""],
            ["KAR-001", "4780123456794", "Картофель молодой", "Овощи", "5000", "7500", "kg", "1.000", "100", "150", "Молодой картофель", ""],
            ["YAB-001", "4780123456795", "Яблоко Гала", "Фрукты", "9500", "14000", "kg", "1.000", "30", "50", "Сладкие яблоки Гала", ""],
            ["BAN-001", "4780123456796", "Банан Эквадор", "Фрукты", "14000", "19500", "kg", "1.000", "25", "40", "Спелые бананы из Эквадора", ""],
            ["VIN-001", "4780123456797", "Виноград Кишмиш", "Фрукты", "18000", "26000", "kg", "1.000", "20", "30", "Без косточки, сладкий", ""],
            ["ARB-001", "4780123456798", "Арбуз зимний", "Фрукты", "3200", "5500", "kg", "1.000", "15", "25", "Зимний арбуз из Ирана", ""],
            ["MAN-001", "4780123456799", "Мандарин Марокко", "Фрукты", "16000", "22000", "kg", "1.000", "20", "30", "Мандарины из Марокко", ""],
            ["MLK-001", "4780123456800", "Молоко Eataly 1л", "Молочные продукты", "8200", "11500", "pcs", "1.030", "50", "80", "Свежее молоко 2.5%", ""],
            ["SME-001", "4780123456801", "Сметана 20% 300г", "Молочные продукты", "9500", "13500", "pcs", "0.300", "40", "65", "Сметана жирность 20%", ""],
            ["TVO-001", "4780123456802", "Творог 5% 400г", "Молочные продукты", "11000", "15500", "pcs", "0.400", "30", "50", "Творог 5% жирности", ""],
            ["KEF-001", "4780123456803", "Кефир 1л", "Молочные продукты", "7800", "11000", "pcs", "1.020", "35", "55", "Кефир однодневный", ""],
            ["SYR-001", "4780123456804", "Сыр Российский 500г", "Молочные продукты", "28000", "38000", "pcs", "0.500", "20", "30", "Сыр твердый", ""],
            ["GOV-001", "4780123456805", "Говядина охлаждённая", "Мясо", "68000", "85000", "kg", "1.000", "15", "25", "Охлаждённая говядина", ""],
            ["KUR-001", "4780123456806", "Курица бёдра (филе)", "Мясо", "32000", "45000", "kg", "1.000", "25", "40", "Куриные бёдра без кожи", ""],
            ["BAR-001", "4780123456807", "Баранина (лопатка)", "Мясо", "75000", "95000", "kg", "1.000", "10", "15", "Баранья лопатка", ""],
            ["KOL-001", "4780123456808", "Колбаса Докторская 500г", "Мясо", "22000", "32000", "pcs", "0.500", "30", "50", "Вареная колбаса", ""],
            ["VOD-001", "4780123456809", "Вода Орол 1.5л", "Напитки", "2800", "4200", "pcs", "1.500", "100", "160", "Питьевая вода", ""],
            ["SOK-001", "4780123456810", "Сок Инжир яблочный 1л", "Напитки", "6200", "8900", "pcs", "1.030", "60", "95", "100% яблочный сок", ""],
            ["CHA-001", "4780123456811", "Чай Greenfield 100 пакетиков", "Напитки", "32000", "45000", "pcs", "0.250", "20", "30", "Чай в пакетиках", ""],
            ["KOF-001", "4780123456812", "Кофе Nescafe Classic 100г", "Напитки", "45000", "62000", "pcs", "0.100", "15", "25", "Растворимый кофе", ""],
            ["PEP-001", "4780123456813", "Пепси 1.5л", "Напитки", "3500", "5500", "pcs", "1.500", "80", "130", "Газированный напиток", ""],
            ["MUK-001", "4780123456814", "Мука высший сорт Олтин Дон", "Бакалея", "5400", "6800", "kg", "1.000", "200", "320", "Пшеничная мука", ""],
            ["RIS-001", "4780123456815", "Рис Лазер Хорезм", "Бакалея", "13500", "17000", "kg", "1.000", "150", "240", "Рис круглозёрный", ""],
            ["SAH-001", "4780123456816", "Сахар-песок", "Бакалея", "8900", "10800", "kg", "1.000", "300", "480", "Сахар белый", ""],
            ["MAS-001", "4780123456817", "Масло подсолнечное Шарк 1л", "Бакалея", "11500", "15200", "pcs", "0.920", "80", "130", "Подсолнечное масло рафинированное", ""],
            ["MAK-001", "4780123456818", "Макароны Barilla 500г", "Бакалея", "7800", "11000", "pcs", "0.500", "40", "65", "Итальянские макароны", ""],
            ["PEC-001", "4780123456819", "Печенье Юбилейное 400г", "Кондитерия", "9200", "13900", "pcs", "0.400", "40", "65", "Печенье сдобное", ""],
            ["SHO-001", "4780123456820", "Шоколад Спартак молочный 90г", "Кондитерия", "6500", "9800", "pcs", "0.090", "50", "80", "Молочный шоколад", ""],
            ["KON-001", "4780123456821", "Конфеты Барни 250г", "Кондитерия", "18000", "25000", "pcs", "0.250", "25", "40", "Конфеты ассорти", ""],
            ["MED-001", "4780123456822", "Мёд натуральный 500г", "Кондитерия", "52000", "72000", "pcs", "0.500", "10", "15", "Натуральный мёд", ""],
            ["XLE-001", "4780123456823", "Хлеб Лепёшка нарезной 500г", "Хлеб", "3200", "5000", "pcs", "0.500", "60", "95", "Нарезной хлеб", ""],
            ["LAV-001", "4780123456824", "Лаваш тонкий 400г", "Хлеб", "2500", "4000", "pcs", "0.400", "50", "80", "Тонкий лаваш", ""],          ]
        : [
            ["Олтин Дала savdo", "Эркаев Дилшод", "+998911000001", "Ташкент", "Юнусабад", "Беруни кўчаси 22", "0", "41.3603", "69.2853", "Ташкент", ""],
            ["Барока Market", "Юсупова Дилноза", "+998911000002", "Ташкент", "Шайхонтохур", "Амир Темур 5", "850000", "41.3111", "69.2797", "Ташкент", "Постоянный клиент"],
            ["Файз Продукт", "Рашидов Алишер", "+998911000003", "Ташкент", "Мирзо Улугбек", "Навои 41", "320000", "41.3367", "69.3389", "Ташкент", ""],
            ["Гулистон do'koni", "Назарова Зулфия", "+998911000004", "Ташкент", "Шайхонтохур", "Навои 17", "0", "41.3046", "69.2781", "Ташкент", ""],
            ["Рахмат Савдо", "Ибрагимов Рустам", "+998911000005", "Ташкент", "Сергели", "Алмазар 8", "150000", "41.2934", "69.2564", "Ташкент", ""],
            ["Чойхона Марказий", "Каримова Гулнара", "+998911000006", "Ташкент", "Юнусабад", "Мустақиллик 33", "0", "41.3552", "69.2878", "Ташкент", ""],
            ["Dokon Super", "Холматов Бекзод", "+998911000007", "Ташкент", "Олмазор", "Фарғона Йўли 112", "570000", "41.3199", "69.3363", "Ташкент", ""],
            ["Умид Мағозин", "Тўхтасинова Нилуфар", "+998911000008", "Ташкент", "Бектемир", "Бектемир 19", "0", "41.2803", "69.3198", "Ташкент", ""],
            ["Кўпчilik Market", "Салимов Акмал", "+998911000009", "Ташкент", "Чиланзар", "Чиланзар 45", "200000", "41.2875", "69.2673", "Ташкент", ""],
            ["Навруз Савдо", "Дустматова Гулзода", "+998911000010", "Ташкент", "Яшнобод", "Яшнобод 7", "0", "41.3042", "69.3521", "Ташкент", ""],
            ["Регистан Маркет", "Шарипов Мирзокирим", "+998912000001", "Самарканд", "Марказий", "Регистон 3", "0", "39.6542", "66.9756", "Самарканд", ""],
            ["Самарқанд Таомлари", "Назарова Дилдор", "+998912000002", "Самарканд", "Марказий", "Амир Темур 28", "430000", "39.6520", "66.9770", "Самарканд", ""],
            ["Хўжа Дийдор savdo", "Абдуллаев Сардор", "+998912000003", "Самарканд", "Самарқанд", "Бўстонсарай 12", "0", "39.6517", "66.9842", "Самарканд", ""],
            ["Лазервёрк Маркет", "Тўраева Гулчеҳра", "+998912000004", "Самарканд", "Марказий", "Сиёб 55", "175000", "39.6470", "66.9615", "Самарканд", ""],
            ["Нуроний Market", "Эргашев Бахром", "+998912000005", "Самарканд", "Самарқанд", "Улугбек 8", "0", "39.6530", "66.9698", "Самарканд", ""],
            ["Дўстлик Савдо", "Исмоилова Малика", "+998912000006", "Самарканд", "Марказий", "Дўстлик 21", "80000", "39.6488", "66.9720", "Самарканд", ""],
            ["Олтин Сари Маркет", "Худойдодов Жамшид", "+998912000007", "Самарканд", "Самарқанд", "Пойариқ 14", "0", "39.6460", "66.9590", "Самарканд", ""],
            ["Фермер Маркет", "Ботирова Шохина", "+998912000008", "Самарканд", "Марказий", "Афросиёб 31", "620000", "39.6610", "66.9805", "Самарканд", ""],
            ["Истиклол Маркет", "Камилов Акбар", "+998913000001", "Бухара", "Марказий", "Истиклол 9", "0", "39.7747", "64.4217", "Бухара", ""],
            ["Бухоро Таомлари", "Сатторова Фируза", "+998913000002", "Бухара", "Марказий", "Коракўл 18", "290000", "39.7762", "64.4231", "Бухара", ""],
            ["Самоний Market", "Рустамов Дилшод", "+998913000003", "Бухара", "Бухоро", "Алишер Навоий 6", "0", "39.7735", "64.4189", "Бухара", ""],
            ["Пойтахт Савдо", "Махмудова Гулнора", "+998913000004", "Бухара", "Марказий", "Навоий 42", "150000", "39.7700", "64.4175", "Бухара", ""],
            ["Чойхона Мир", "Тўхтаев Феруз", "+998913000005", "Бухара", "Бухоро", "Мир Аравалон 3", "0", "39.7780", "64.4250", "Бухара", ""],
            ["Бозор Маркет", "Холматова Малика", "+998913000006", "Бухара", "Марказий", "Таџик 15", "480000", "39.7715", "64.4200", "Бухара", ""],
            ["Роҳат Мағозин", "Эргашева Дилноза", "+998913000007", "Бухара", "Бухоро", "Ал-Bukhari 27", "0", "39.7755", "64.4210", "Бухара", ""],
          ];

      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(input.type === "products" ? "Товары" : "Магазины");

      const headerRow = ws.addRow(headers);
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, size: 11, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
        cell.border = {
          top: { style: "thin", color: { argb: "FF4F46E5" } },
          bottom: { style: "thin", color: { argb: "FF4F46E5" } },
          left: { style: "thin", color: { argb: "FF4F46E5" } },
          right: { style: "thin", color: { argb: "FF4F46E5" } },
        };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      });
      headerRow.height = 24;

      // Примеры реквизитов не выдумываем: пустые ячейки — «не задано».
      const taxBlanks = (input.type === "products" ? PRODUCT_TAX_HEADERS : SHOP_TAX_HEADERS).map(() => "");
      examples.forEach((row, idx) => {
        const dataRow = ws.addRow([...row, ...taxBlanks]);
        const isEven = idx % 2 === 0;
        dataRow.eachCell((cell) => {
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isEven ? "FFF1F5F9" : "FFFFFFFF" } };
          cell.border = {
            top: { style: "thin", color: { argb: "FFD1D5DB" } },
            bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
            left: { style: "thin", color: { argb: "FFD1D5DB" } },
            right: { style: "thin", color: { argb: "FFD1D5DB" } },
          };
          cell.alignment = { vertical: "middle" };
        });
      });

      ws.columns = headers.map((h) => ({ width: Math.max(h.length + 4, 14) }));
      // ИКПУ и ИНН — текстом: числом Excel режет ноль в начале и цифры после
      // пятнадцатой, и импорт такую ячейку не примет.
      headers.forEach((h, i) => { if (TEXT_COLUMNS.has(h)) ws.getColumn(i + 1).numFmt = "@"; });

      const buffer = await wb.xlsx.writeBuffer();
      const base64 = Buffer.from(buffer).toString("base64");
      return { base64, filename: `template-${input.type}.xlsx` };
    }),

  /** Preview first 5 rows without importing */
  previewImport: operatorQuery
    .input(z.object({
      type: z.enum(["products", "shops"]),
      base64: z.string().max(IMPORT_MAX_BASE64),
      filename: z.string(),
    }))
    .mutation(async ({ input }) => {
      try {
        const { headers, rows } = await parseFile(input.base64, input.filename);
        const mapping = input.type === "products"
          ? mapColumns(headers, PRODUCT_COLUMNS)
          : mapColumns(headers, SHOP_COLUMNS);

        const preview = rows.slice(0, 5).map(cells => parseRow(cells, mapping));
        return { headers, preview, totalRows: rows.length };
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : "Не удалось прочитать файл.";
        throw new TRPCError({ code: "BAD_REQUEST", message });
      }
    }),

  /** Execute import in transaction */
  executeImport: operatorQuery.use(can("import.run"))
    .input(z.object({
      type: z.enum(["products", "shops"]),
      base64: z.string().max(IMPORT_MAX_BASE64),
      filename: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const db = getDb();

      const { headers, rows: dataRows } = await parseFile(input.base64, input.filename);
      const mapping = input.type === "products"
        ? mapColumns(headers, PRODUCT_COLUMNS)
        : mapColumns(headers, SHOP_COLUMNS);

      let success = 0;
      const errors: string[] = [];
      const skipped: string[] = [];
      /** Сколько ячеек «фото» пришлось отбросить — о них надо сказать вслух. */
      const unusablePhotos = { count: 0 };

      if (input.type === "products") {
        const parsedRows: Array<{
          rowNum: number; name: string; code: string; barcode?: string;
          category?: string; costPrice: string; unitPrice: string; unit: string;
          unitWeight: string; reorderPoint: string; initialStock: string;
          description?: string; photoUrl?: string;
          ikpu: string | null; packageCode: string | null; vatRate: VatRate | null;
        }> = [];

        // Auto-generate product codes for rows without one
        let nextCodeNum = 1;
        const currentMax = await db.execute<{ maxCode: string | null }>(sql`
          SELECT MAX(CAST(code AS UNSIGNED)) AS maxCode FROM products
          WHERE tenant_id = ${tenantId} AND code REGEXP '^[0-9]+$'
        `);
        // db.execute отдаёт кортеж mysql2 [rows, fields], поэтому [0] — это
        // МАССИВ строк, а сама строка лежит в [0][0]. Прежний код читал maxCode
        // прямо с массива, получал undefined и через ?? 0 приходил к нулю —
        // тихо, без ошибки. Значит nextCodeNum всегда оставался единицей, и
        // ВТОРОЙ импорт товаров без кодов выдавал те же 000001, 000002…
        // На products стоит уникальный индекс uq_product_code_tenant, так что
        // второй импорт просто падал по дубликату ключа.
        const maxVal = Number(firstRow<{ maxCode: string | null }>(currentMax)?.maxCode ?? 0);
        if (maxVal > 0) nextCodeNum = maxVal + 1;

        /*
          Товар без кода узнаётся по названию.

          Код ему выдаётся новый на каждой загрузке, поэтому уникальный индекс
          по коду повтора не видит: тот же прайс без кодов, загруженный
          второй раз, давал второй комплект тех же товаров с кодами 000037…
          Товар с кодом стережёт сам индекс.
        */
        const nameKey = (n: string) => n.toLowerCase().replace(/\s+/g, " ").trim();
        const knownNames = new Set((await db.select({ name: products.name }).from(products)
          .where(eq(products.tenantId, tenantId))).map(p => nameKey(String(p.name))));

        for (let i = 0; i < dataRows.length; i++) {
          const rowNum = i + 2;
          const row = parseRow(dataRows[i], mapping);
          const name = String(row.name ?? "").trim();
          const rawCode = String(row.code ?? "").trim();
          if (!name) { errors.push(`Строка ${rowNum}: нет названия`); continue; }
          if (!rawCode) {
            if (knownNames.has(nameKey(name))) { skipped.push(`Строка ${rowNum}: «${name}» — уже есть`); continue; }
          }
          const code = rawCode || String(nextCodeNum++).padStart(6, "0");

          const price = importAmount(row.unitPrice, "Цена продажи", 0);
          const cost = importAmount(row.costPrice, "Себестоимость", 0);
          const weight = importAmount(row.unitWeight, "Вес", 0);
          const reorder = importAmount(row.reorderPoint, "Точка заказа", 10);
          const opening = importAmount(row.initialStock, "Начальный остаток", 0);
          const numError = [price, cost, weight, reorder, opening].find((v): v is Error => v instanceof Error);
          if (numError) { errors.push(`Строка ${rowNum}: ${numError.message}`); continue; }
          const validUnits = ["kg", "l", "pcs", "box", "pack", "m", "block"];
          const unitTranslations: Record<string, string> = {
            "шт": "pcs", "штук": "pcs", "дона": "pcs",
            "кг": "kg", "kilogram": "kg",
            "л": "l", "литр": "l", "litr": "l",
            "ящ": "box", "ящик": "box", "quti": "box",
            "упак": "pack", "упаковка": "pack", "pachka": "pack",
            "м": "m", "метр": "m", "metr": "m",
            "бл": "block", "блок": "block", "blok": "block",
          };
          const rawUnit = String(row.unit ?? "pcs").trim().toLowerCase();
          const unit = unitTranslations[rawUnit] ?? (validUnits.includes(rawUnit) ? rawUnit : "pcs");

          const ikpu = importIkpu(row.ikpu);
          const packageCode = importPackageCode(row.packageCode);
          const vatRate = importVatRate(row.vatRate);
          const taxError = [ikpu, packageCode, vatRate].find((v): v is Error => v instanceof Error);
          if (taxError) { errors.push(`Строка ${rowNum}: ${taxError.message}`); continue; }

          if (!rawCode) knownNames.add(nameKey(name));
          parsedRows.push({
            rowNum, name, code,
            barcode: String(row.barcode ?? "").trim() || undefined,
            category: String(row.category ?? "").trim() || undefined,
            costPrice: String(cost),
            unitPrice: String(price),
            unit,
            unitWeight: String(weight),
            reorderPoint: String(reorder),
            initialStock: String(opening),
            description: String(row.description ?? "").trim() || undefined,
            /*
              В колонке «фото» чаще всего стоит имя файла («IMG_0042.jpg») или
              ссылка по http — ни то, ни другое браузер показать не может: имя
              достраивается до адреса текущей страницы и даёт 404, а http
              молча блокирует политика безопасности страницы. Раньше такое
              значение доезжало до тега img, и товар выглядел с не
              загрузившейся картинкой — насовсем.
            */
            photoUrl: usablePhoto(row.photoUrl, unusablePhotos),
            ikpu: ikpu as string | null, packageCode: packageCode as string | null, vatRate: vatRate as VatRate | null,
          });
        }

        // Import products — no transaction to avoid MySQL error state cascading
        // Each row has its own try/catch for partial success
        {
          // Get or create default warehouse
          let [defaultWarehouse] = await db.select({ id: warehouses.id })
            .from(warehouses)
            .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.isDefault, true)))
            .limit(1);

          if (!defaultWarehouse) {
            const [created] = await db.insert(warehouses).values({
              tenantId, name: "Основной склад", isDefault: true, status: "active",
            });
            defaultWarehouse = { id: Number(created.insertId) };
          }

          /*
            Написания категорий, уже принятые у арендатора.

            Категория — свободная строка, и список собирается GROUP BY:
            «Напитки» из выгрузки и «напитки», набранные руками, дают в
            выпадающем списке две строки. Читаем принятые написания один
            раз и подставляем их, а не то, что пришло в файле.
          */
          const knownCategories = (await db.select({ category: products.category })
            .from(products)
            .where(eq(products.tenantId, tenantId)).groupBy(products.category)).map(r => r.category);

          /*
            Сколько позиций тариф ещё позволяет завести.

            Читается ОДИН раз до цикла и уменьшается по мере вставки:
            спрашивать базу на каждой строке — тысяча запросов на тысячной
            выгрузке. Что не поместилось, не пропадает молча, а называется
            отдельной строкой в ответе: файл на тысячу строк, из которого
            встали сорок, иначе выглядит как поломка импорта.
          */
          const planRoom = await checkPlanLimits(db, tenantId, "products");
          let room = planRoom.limit === null ? Number.POSITIVE_INFINITY : Math.max(0, planRoom.limit - planRoom.current);
          let blockedByPlan = 0;

          /*
            Пачками по сто строк в одной транзакции, а не по одной с автокоммитом.

            На каждый товар — четыре-пять запросов (товар, остаток, партии,
            движение); две тысячи строк давали десять тысяч автокоммитов, и
            каждый — fsync на управляемой базе: минута-две внутри одного
            HTTP-запроса. В транзакции коммит один на сотню строк. Ошибка
            одной строки (дубль кода) транзакцию в MySQL не роняет — ловится
            по месту, остальные строки пачки идут дальше. Фото в S3 —
            заранее, снаружи транзакции: сеть держать под открытой
            транзакцией незачем.
          */
          const CHUNK = 100;
          const noteRowError = (row: { code: string; rowNum: number }, err: unknown) => {
            const e = err as { cause?: { message?: string }; message?: string; sqlMessage?: string; code?: string };
            const causeMsg = e?.cause?.message || "";
            const fullMsg = [e?.message, causeMsg, e?.sqlMessage].filter(Boolean).join(" | ");
            if (causeMsg.includes("Duplicate") || fullMsg.includes("Duplicate") || fullMsg.includes("uq_product") || e?.code === "ER_DUP_ENTRY") {
              skipped.push(`${row.code} — уже существует`);
            } else {
              errors.push(`Строка ${row.rowNum}: ${fullMsg}`);
            }
          };
          for (let i = 0; i < parsedRows.length; i += CHUNK) {
            const chunk = parsedRows.slice(i, i + CHUNK);
            const photos = new Map<number, string | undefined>();
            for (const row of chunk) {
              let photoUrl = row.photoUrl;
              if (photoUrl && photoUrl.startsWith("data:image/")) {
                try { photoUrl = await uploadBase64ToS3(photoUrl, "products", tenantId); } catch { photoUrl = undefined; }
              }
              photos.set(row.rowNum, photoUrl);
            }
            await db.transaction(async (tx) => {
              for (const row of chunk) {
                if (room <= 0) { blockedByPlan++; continue; }
                try {
                  const [r] = await tx.insert(products).values({
                    tenantId, code: row.code, name: row.name, barcode: row.barcode,
                    category: existingSpelling(row.category, knownCategories), costPrice: row.costPrice, unitPrice: row.unitPrice,
                    unit: (["kg", "l", "pcs", "box", "pack", "m", "block"].includes(row.unit) ? row.unit : "pcs") as "kg" | "l" | "pcs" | "box" | "pack" | "m" | "block", unitWeight: row.unitWeight,
                    reorderPoint: row.reorderPoint, description: row.description,
                    ikpu: row.ikpu, packageCode: row.packageCode, vatRate: row.vatRate,
                    photoUrl: photos.get(row.rowNum), status: "active",
                  });
                  const productId = Number(r.insertId);
                  // Начальный остаток — через дверь: строку заводит она сама.
                  // Товар только что заведён, резерва у него нет — отказ двери
                  // «ниже резерва» здесь невозможен.
                  await setStock(tx, {
                    tenantId, warehouseId: defaultWarehouse.id,
                    productId, quantity: row.initialStock,
                  });
                  if (Number(row.initialStock) > 0) {
                    // An import states the opening count, so it enters the ledger the
                    // same way a manual correction does.
                    await recordStockMovement(tx, {
                      tenantId, warehouseId: defaultWarehouse.id, productId,
                      type: "adjustment", quantity: row.initialStock,
                      reason: "import", notes: `Импорт: начальный остаток ${row.initialStock}`,
                    });
                  }
                  success++;
                  room--;
                } catch (err: unknown) {
                  noteRowError(row, err);
                }
              }
            });
          }

          if (blockedByPlan > 0) {
            skipped.push(
              `${blockedByPlan} позиций не заведено: предел тарифа — ${planRoom.limit} товаров. ` +
              `Перейдите на старший тариф или докупите позиции.`,
            );
          }
        }
      } else {
        // Shops import — optimized with batch operations
        // Pre-load territories for this tenant for name lookup
        const allTerritories = await db.select({ id: territories.id, name: territories.name })
          .from(territories)
          .where(eq(territories.tenantId, tenantId));
        const territoryMap = new Map(allTerritories.map(t => [t.name.toLowerCase().trim(), t.id]));

        // Phase 1: Parse all rows and collect unique districts for auto-creation
        type ParsedShop = {
          rowNum: number; name: string; ownerName?: string; phone?: string;
          city?: string; district?: string; address?: string; debt: string;
          gpsLat?: string; gpsLng?: string; territoryId?: number; notes?: string;
          taxId: string | null; vatPayer: boolean;
        };
        const parsedShops: ParsedShop[] = [];
        const newDistricts = new Set<string>();

        for (let i = 0; i < dataRows.length; i++) {
          const rowNum = i + 2;
          const row = parseRow(dataRows[i], mapping);
          const name = String(row.name ?? "").trim();
          if (!name || name.toLowerCase() === "итого" || name.toLowerCase() === "итог") { continue; }

          const taxId = importTaxId(row.taxId);
          const vatPayer = importYesNo(row.vatPayer);
          const debt = importAmount(row.debt, "Долг", 0);
          const taxError = [taxId, vatPayer, debt].find((v): v is Error => v instanceof Error);
          if (taxError) { errors.push(`Строка ${rowNum}: ${taxError.message}`); continue; }
          const tooLong = tooLongShopText(row);
          if (tooLong) { errors.push(`Строка ${rowNum}: ${tooLong}`); continue; }

          // Resolve territory
          let territoryId: number | undefined;
          const terrName = String(row.territory ?? "").trim();
          if (terrName) {
            territoryId = territoryMap.get(terrName.toLowerCase());
            if (!territoryId) newDistricts.add(terrName);
          }

          const districtName = String(row.district ?? "").trim();
          if (!territoryId && districtName) {
            territoryId = territoryMap.get(districtName.toLowerCase());
            if (!territoryId) newDistricts.add(districtName);
          }

          parsedShops.push({
            rowNum, name,
            ownerName: String(row.ownerName ?? "").trim() || undefined,
            phone: String(row.phone ?? "").trim() || undefined,
            city: String(row.city ?? "").trim() || undefined,
            district: districtName || undefined,
            address: String(row.address ?? "").trim() || undefined,
            debt: (debt as number).toFixed(2),
            gpsLat: row.gpsLat ? String(row.gpsLat) : undefined,
            gpsLng: row.gpsLng ? String(row.gpsLng) : undefined,
            territoryId,
            notes: String(row.notes ?? "").trim() || undefined,
            taxId: taxId as string | null, vatPayer: vatPayer === true,
          });
        }

        // Phase 2: Batch create missing territories
        for (const districtName of newDistricts) {
          try {
            const [newTerr] = await db.insert(territories).values({ tenantId, name: districtName });
            territoryMap.set(districtName.toLowerCase(), Number(newTerr.insertId));
          } catch {
            // Duplicate — fetch existing
            const [existing] = await db.select({ id: territories.id }).from(territories)
              .where(and(eq(territories.tenantId, tenantId), eq(territories.name, districtName))).limit(1);
            if (existing) territoryMap.set(districtName.toLowerCase(), existing.id);
          }
        }

        /*
          Phase 3: магазины — пачками по двести в одной транзакции, построчно.

          ── Долг из файла — строкой журнала, а не числом на магазине ──────────
          Стояло `debt: shop.debt` прямо в shops. Но долг магазина — не поле, а
          итог: recalcShopDebt пересчитывает его с нуля по заказам и платежам
          при первой же оплате или заказе, и импортированные 850 000 молча
          становились нулём (бизнес-аудит 19.11.2026). Начальный долг —
          запись «долг» без заказа, как ручное «новый долг»; долг на магазине
          выводит из неё тот же пересчёт.

          ── Повторная загрузка ────────────────────────────────────────────────
          Уникального индекса по названию у магазинов нет, и тот же файл,
          загруженный дважды, давал полный второй комплект магазинов — с
          долгами. Магазин узнаётся по ИНН, иначе по названию с телефоном,
          без телефона — по названию с адресом (shopKeys); узнанный
          пропускается и называется в ответе.

          Построчно, а не одной вставкой на пачку: у каждого магазина с долгом
          нужен его id, а id пачки MySQL не обещает. Транзакция на пачку
          держит коммит один на двести строк.
        */
        const known = new Set<string>();
        for (const e of await db.select({ name: shops.name, phone: shops.phone, address: shops.address, taxId: shops.taxId })
          .from(shops).where(eq(shops.tenantId, tenantId))) {
          for (const k of shopKeys({ name: String(e.name), phone: e.phone, address: e.address, taxId: e.taxId })) known.add(k);
        }

        const BATCH_SIZE = 200;
        for (let batch = 0; batch < parsedShops.length; batch += BATCH_SIZE) {
          const chunk = parsedShops.slice(batch, batch + BATCH_SIZE);
          await db.transaction(async (tx) => {
            for (const shop of chunk) {
              const keys = shopKeys(shop);
              if (keys.some(k => known.has(k))) {
                skipped.push(`${shop.rowNum}: «${shop.name}» — уже есть`);
                continue;
              }
              let tid = shop.territoryId;
              if (!tid && shop.district) tid = territoryMap.get(shop.district.toLowerCase());
              try {
                const [r] = await tx.insert(shops).values({
                  tenantId, name: shop.name, ownerName: shop.ownerName, phone: shop.phone,
                  city: shop.city, district: shop.district, address: shop.address, debt: "0.00",
                  gpsLat: shop.gpsLat, gpsLng: shop.gpsLng, territoryId: tid ?? null,
                  notes: shop.notes, status: "active", taxId: shop.taxId, vatPayer: shop.vatPayer,
                });
                const shopId = Number(r.insertId);
                if (Number(shop.debt) > 0) {
                  await tx.insert(payments).values({
                    tenantId, shopId, orderId: null, amount: shop.debt, type: "debt",
                    notes: "Начальный долг (импорт)", createdBy: ctx.user.id,
                  });
                  await recalcShopDebt(tx, tenantId, shopId);
                }
                for (const k of keys) known.add(k);
                success++;
              } catch (e: unknown) {
                const msg = (e as { message?: string })?.message ?? "";
                if (msg.includes("Duplicate")) skipped.push(`${shop.rowNum}: «${shop.name}» — дубликат`);
                else errors.push(`${shop.rowNum}: ${msg.substring(0, 100)}`);
              }
            }
          });
        }
      }

      // Invalidate server-side cache so lists reflect imported data
      cache.invalidatePrefix(`products:${tenantId}`);
      cache.invalidatePrefix(`product_cats:${tenantId}`);
      cache.invalidatePrefix(`shops:${tenantId}`);
      cache.invalidatePrefix(`shop_cities:${tenantId}`);
      cache.invalidatePrefix(`shop_districts:${tenantId}`);
      cache.invalidatePrefix(`warehouse:${tenantId}`);
      await invalidateReports(tenantId, "import");
      cache.invalidatePrefix(`warehouse_valuation:${tenantId}`);

      if (unusablePhotos.count > 0) {
        skipped.push(
          `Фото не подхватилось у ${unusablePhotos.count} товаров — в колонке «фото» ` +
          `нужна ссылка по https или сама картинка внутри файла, а не имя файла на диске`,
        );
      }

      return { success, errors, skipped, total: dataRows.length };
    }),
});
