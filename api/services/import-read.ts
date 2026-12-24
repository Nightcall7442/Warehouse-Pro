import { eq } from "drizzle-orm";
import { products, shops, territories } from "@db/schema";
import { localizeServerMessage, type UiLang } from "@contracts/error-messages";
import { parseLocationFromUrl } from "@contracts/parse-location";
import { PRODUCT_TEXT_MAX } from "@contracts/product-text";
import { foldText } from "@contracts/search-text";
import { SHOP_TEXT_MAX } from "@contracts/shop-text";
import { IKPU_ERROR, IKPU_RE, PACKAGE_CODE_MAX, TAX_ID_ERROR, TAX_ID_RE, onlyDigitsInput, parseVatRate, type VatRate } from "@contracts/tax-requisites";
import type { getDb } from "../queries/connection";
import { existingSpelling } from "../lib/category";
import { headingScore, importUnit, matchColumns, UNIT_CHOICES, type ImportType, type Unit } from "../lib/import-columns";
import { cellText, readTable } from "../lib/import-file";
import { atRow, openRow, bothIn, type Both, type OpenRow, type OpenSheet } from "../lib/import-row";
import { isSafePhotoValue } from "../lib/photo-value";
import { defaultReorderPoint } from "./reorder";

/*
  Что из файла загрузится, а что нет, — ещё до записи.

  Предпросмотр показывал пять строк и «120 строк для импорта», а ошибки
  всплывали после нажатия, когда половина файла уже в базе. Теперь файл
  целиком читают одни и те же функции и перед загрузкой, и во время неё:
  сколько новых, сколько уже есть, что и в какой строке поправить.
*/

type Db = ReturnType<typeof getDb>;

export interface ProductRow {
  no: number; code: string; barcode: string | null; name: string; category: string | null;
  costPrice: string; unitPrice: string; unit: Unit; unitWeight: string; reorderPoint: string; initialStock: string;
  description: string | null; photoUrl?: string;
  ikpu: string | null; packageCode: string | null; vatRate: VatRate | null;
}

export interface ShopRow {
  no: number; name: string; ownerName: string | null; phone: string | null; city: string | null; district: string | null;
  address: string | null; debt: string; gpsLat: string | null; gpsLng: string | null; territory: string | null;
  notes: string | null; taxId: string | null; vatPayer: boolean;
}

export interface Reading<Row> {
  ready: Row[];
  /** Строки, которые не загрузятся, пока их не поправят в файле. */
  errors: string[];
  /** Уже заведённое: тот же файл второй раз ничего не удваивает. */
  skipped: string[];
  /** Загрузится, но не совсем так, как написано. */
  notes: string[];
}

/** Файл открыт, столбцы узнаны. */
export async function openImport(type: ImportType, base64: string, lang: UiLang): Promise<OpenSheet & { ignored: string[] }> {
  const table = await readTable(base64, headers => headingScore(headers, type));
  return { type, lang, both: bothIn(lang), table, ...matchColumns(table.headers, type) };
}

/** «Юг, Сергели и ещё 3» — первых пяти хватает, чтобы понять, о чём речь. */
const few = (names: string[], both: Both) =>
  names.slice(0, 5).join(", ") + (names.length > 5 ? both(` и ещё ${names.length - 5}`, ` va yana ${names.length - 5}`) : "");

/** DECIMAL(10,2) у цены и порога, DECIMAL(12,2) у остатка и долга, DECIMAL(10,3) у веса. */
const MAX_PRICE = 99_999_999.99, MAX_SUM = 9_999_999_999.99, MAX_WEIGHT = 9_999_999.999;

function taxText(row: OpenRow, sheet: OpenSheet, field: "ikpu" | "taxId", ok: RegExp, name: string, wrong: string): string | null {
  const { both, lang } = sheet;
  const raw = row.cell(field);
  /*
    ИКПУ числом не принимается вовсе. Это 17 цифр, а Excel хранит число с
    точностью до 15 знаков: последние он уже заменил нулями, а ноль в начале
    срезал — восстановить из такой ячейки нечего.
  */
  if (field === "ikpu" && typeof raw === "number") {
    row.fail(both(
      "ИКПУ записан числом — Excel теряет в нём последние цифры и ноль в начале; задайте столбцу формат «Текстовый» и впишите код заново",
      "MXIK son sifatida yozilgan — Excel uning oxirgi raqamlarini va boshidagi nolni yo'qotadi; ustunga «Matn» formatini bering va kodni qaytadan yozing",
    ));
    return null;
  }
  const value = onlyDigitsInput(cellText(raw));
  if (!value) return null;
  if (!ok.test(value)) row.fail(`${name} «${value}»: ${localizeServerMessage(wrong, lang) ?? wrong}`);
  return value;
}

export async function readProducts(db: Db, tenantId: number, sheet: OpenSheet): Promise<Reading<ProductRow>> {
  const { both, table } = sheet;
  const goods = await db.select({ code: products.code, name: products.name, category: products.category }).from(products).where(eq(products.tenantId, tenantId));
  const reorderPoint = await defaultReorderPoint(db, tenantId);

  const codes = new Set(goods.map(p => foldText(String(p.code ?? ""))));
  const names = new Set(goods.map(p => foldText(String(p.name))));
  /*
    Написания категорий, уже принятые у арендатора, и те, что пришли в этом же
    файле: «Напитки» и «напитки» в соседних строках — одна категория.
  */
  const spellings = [...new Set(goods.map(p => p.category ?? null))];
  const codeRow = new Map<string, number>(), nameRow = new Map<string, number>();
  const pieces = new Map<string, number>();
  const unusablePhotos = { count: 0 };
  /*
    Название уже есть, а код новый. Каталог набрали руками, программа выдала
    свои номера, а в прайсе — артикулы поставщика: весь каталог заводился
    вторым экземпляром, и узнавалось это по складу. Пропустить молча тоже
    нельзя: под одним названием бывают два товара, — поэтому называем до загрузки.
  */
  const namesakes: string[] = [];
  let free = 0;

  const out: Reading<ProductRow> = { ready: [], errors: [], skipped: [], notes: [] };
  for (const fileRow of table.rows) {
    const row = openRow(fileRow, sheet);
    if (row.nothing) continue;
    const name = row.text("name", PRODUCT_TEXT_MAX.name);
    if (!name) row.fail(both("нет названия", "nomi yo'q"));
    const code = row.code("code", PRODUCT_TEXT_MAX.code);

    if (!row.reason()) {
      // Без кода товар узнаётся по названию: код ему выдаётся новый на каждой загрузке.
      const key = foldText(code || name), before = (code ? codeRow : nameRow).get(key);
      if (before !== undefined || (code ? codes : names).has(key)) {
        out.skipped.push(atRow(both, row.no, before === undefined
          ? both(`«${name}» — уже есть`, `«${name}» — allaqachon bor`)
          : code
            ? both(`код ${code} уже был в строке ${before}`, `${code} kodi ${before}-qatorda bor edi`)
            : both(`«${name}» повторяет строку ${before}`, `«${name}» ${before}-qatorni takrorlaydi`)));
        continue;
      }
    }

    const unitText = row.text("unit", 100);
    const unit = importUnit(unitText);
    if (!unit) row.fail(both(`${row.title("unit")}: «${unitText}» — такой единицы нет. Можно: ${UNIT_CHOICES.ru}`, `${row.title("unit")}: «${unitText}» — bunday birlik yo'q. Mumkin: ${UNIT_CHOICES.uz}`));
    const unitPrice = row.amount("unitPrice", 0, MAX_PRICE);
    const costPrice = row.amount("costPrice", 0, MAX_PRICE);
    // Килограмм весит килограмм: без веса такой товар не прибавлял ничего к погрузочному листу.
    const unitWeight = row.amount("unitWeight", unit?.unit === "kg" ? 1 : 0, MAX_WEIGHT);
    const minimum = row.amount("reorderPoint", Number(reorderPoint), MAX_PRICE);
    const initialStock = row.amount("initialStock", 0, MAX_SUM);
    const barcode = row.code("barcode", PRODUCT_TEXT_MAX.barcode);
    const category = existingSpelling(row.text("category", PRODUCT_TEXT_MAX.category), spellings);
    const description = row.text("description", PRODUCT_TEXT_MAX.description);
    const ikpu = taxText(row, sheet, "ikpu", IKPU_RE, both("ИКПУ", "MXIK"), IKPU_ERROR);
    const packageCode = row.code("packageCode", PACKAGE_CODE_MAX);
    const vatRaw = row.cell("vatRate");
    const vatRate = parseVatRate(typeof vatRaw === "number" ? vatRaw : cellText(vatRaw));
    if (vatRate === undefined) row.fail(both(`Ставка НДС «${cellText(vatRaw)}»: допустимо 12, 0 или «без НДС»`, `QQS stavkasi «${cellText(vatRaw)}»: 12, 0 yoki «QQSsiz» bo'lishi mumkin`));
    const photo = cellText(row.cell("photoUrl"));

    const reason = row.reason();
    if (reason) { out.errors.push(atRow(both, row.no, reason)); continue; }

    if (code) codeRow.set(foldText(code), row.no);
    if (!nameRow.has(foldText(name))) nameRow.set(foldText(name), row.no);
    if (category && !spellings.includes(category)) spellings.push(category);
    if (unit!.instead) pieces.set(unit!.instead, (pieces.get(unit!.instead) ?? 0) + 1);
    if (unitPrice === 0) free++;
    if (code && names.has(foldText(name))) namesakes.push(name);
    /*
      В колонке «фото» чаще всего стоит имя файла («IMG_0042.jpg») или ссылка
      по http — ни то, ни другое браузер показать не может: имя достраивается
      до адреса текущей страницы и даёт 404, а http молча блокирует политика
      безопасности. Такое отбрасывается, и об этом говорится вслух.
    */
    if (photo && !isSafePhotoValue(photo)) unusablePhotos.count++;
    out.ready.push({
      no: row.no, code, barcode: barcode || null, name, category,
      costPrice: String(costPrice), unitPrice: String(unitPrice), unit: unit!.unit, unitWeight: String(unitWeight),
      reorderPoint: String(minimum), initialStock: String(initialStock),
      description: description || null, photoUrl: photo && isSafePhotoValue(photo) ? photo : undefined,
      ikpu, packageCode: packageCode || null, vatRate: vatRate ?? null,
    });
  }

  numberTheRest(out.ready, codes, codeRow);
  if (namesakes.length > 0) out.notes.push(both(
    `Товары с таким названием уже есть, но под другим кодом: ${few(namesakes, both)}. Загрузятся как новые — проверьте, не те же ли это`,
    `Shu nomdagi mahsulotlar bor, lekin kodi boshqa: ${few(namesakes, both)}. Yangi bo'lib yuklanadi — aynan o'shalar emasmi, tekshiring`,
  ));
  if (free > 0) out.notes.push(both(`Без цены продажи: ${free}. В заказ такие товары пойдут по нулю — впишите цену в файл или потом в карточку`, `Sotish narxi yo'q: ${free}. Bunday mahsulotlar buyurtmaga nol narxda tushadi — narxni faylga yoki keyin kartochkaga yozing`));
  for (const [word, n] of pieces) out.notes.push(both(`Единицы «${word}» у нас нет — запишем «шт»: ${n}`, `«${word}» birligi bizda yo'q — «dona» deb yozamiz: ${n}`));
  if (unusablePhotos.count > 0) {
    out.notes.push(both(
      `Фото не подхватится: ${unusablePhotos.count}. Нужна ссылка https:// на картинку, а не имя файла на диске`,
      `Rasm olinmaydi: ${unusablePhotos.count}. Diskdagi fayl nomi emas, rasmga https:// havola kerak`,
    ));
  }
  return out;
}

/**
 * Коды товарам без кода: 000043 после 000042.
 *
 * Номера, занятые в каталоге и в самом файле, пропускаются. Раньше счёт шёл
 * только от каталога, и товар с кодом 000001 из файла терялся как повтор —
 * этот номер уже достался соседу без кода.
 */
function numberTheRest(ready: ProductRow[], known: ReadonlySet<string>, inFile: ReadonlyMap<string, number>) {
  let last = 0;
  for (const code of known) if (/^\d{1,9}$/.test(code)) last = Math.max(last, Number(code));
  for (const row of ready) {
    while (!row.code) {
      const next = String(++last).padStart(6, "0");
      if (!known.has(next) && !inFile.has(next)) row.code = next;
    }
  }
}

const YES = new Set(["да", "yes", "ha", "ҳа", "true", "1", "+"]);
const NO = new Set(["нет", "no", "yo'q", "yoq", "йўқ", "false", "0", "-"]);

/** Широта и долгота: в координате запятая всегда десятичная — «41,311» — это не сорок одна тысяча. */
function degrees(row: OpenRow, sheet: OpenSheet, field: "gpsLat" | "gpsLng", limit: number): number | null {
  const text = cellText(row.cell(field)).replace(",", ".").replace(/\s*°$/, "");
  if (!text) return null;
  const value = Number(text);
  if (Number.isFinite(value) && Math.abs(value) <= limit) return value;
  row.fail(sheet.both(`${row.title(field)}: «${text}» — не координата, нужно число вроде 41.3603`, `${row.title(field)}: «${text}» — koordinata emas, 41.3603 kabi son kerak`));
  return null;
}

const digitsOf = (phone: string | null | undefined) => {
  const digits = String(phone ?? "").replace(/\D/g, "").slice(-9);
  return digits.length >= 7 ? digits : "";
};

export async function readShops(db: Db, tenantId: number, sheet: OpenSheet): Promise<Reading<ShopRow>> {
  const { both, table } = sheet;
  const known = await db.select({ name: shops.name, phone: shops.phone, address: shops.address, taxId: shops.taxId, status: shops.status })
    .from(shops).where(eq(shops.tenantId, tenantId));
  const zones = await db.select({ name: territories.name }).from(territories).where(eq(territories.tenantId, tenantId));

  /*
    Магазин из справочника узнаётся по названию с телефоном, без телефона — с
    адресом; ИНН помогает, когда название записано иначе, а телефон или адрес
    те же.

    Один ИНН без остального — не признак: у сети из пяти точек он общий, и
    четыре из них терялись как «уже есть».
  */
  const keysOf = (s: { name: string; phone?: string | null; address?: string | null; taxId?: string | null }) => {
    const name = foldText(s.name), phone = digitsOf(s.phone), address = foldText(s.address ?? "");
    const keys = [phone ? `np:${name}|${phone}` : `na:${name}|${address}`];
    if (s.taxId && phone) keys.push(`ip:${s.taxId}|${phone}`);
    if (s.taxId && address) keys.push(`ia:${s.taxId}|${address}`);
    return keys;
  };
  const inBase = new Map<string, Array<{ status: string; address: string }>>();
  for (const s of known) for (const k of keysOf({ ...s, name: String(s.name) })) {
    inBase.set(k, [...(inBase.get(k) ?? []), { status: s.status, address: foldText(s.address ?? "") }]);
  }
  const knownNames = new Set(known.map(s => foldText(String(s.name))));
  const namesakes: string[] = [];
  // В самом файле два адреса у одного названия с телефоном — две точки, а не опечатка.
  const inFile = new Map<string, Array<{ no: number; address: string }>>();
  const zoneNames = new Set(zones.map(z => foldText(z.name)));
  const newZones = new Map<string, string>();
  let unread = 0;

  const out: Reading<ShopRow> = { ready: [], errors: [], skipped: [], notes: [] };
  for (const fileRow of table.rows) {
    const row = openRow(fileRow, sheet);
    if (row.nothing) continue;
    const name = row.text("name", SHOP_TEXT_MAX.name);
    if (!name) row.fail(both("нет названия", "nomi yo'q"));
    const ownerName = row.text("ownerName", SHOP_TEXT_MAX.ownerName);
    const phone = row.code("phone", SHOP_TEXT_MAX.phone);
    const city = row.text("city", SHOP_TEXT_MAX.city);
    const district = row.text("district", SHOP_TEXT_MAX.district);
    const address = row.text("address", SHOP_TEXT_MAX.address);
    const notes = row.text("notes", SHOP_TEXT_MAX.notes);
    const zone = row.text("territory", 255) || district;
    const taxId = taxText(row, sheet, "taxId", TAX_ID_RE, both("ИНН/ПИНФЛ", "STIR/JSHSHIR"), TAX_ID_ERROR);
    const vat = cellText(row.cell("vatPayer")).toLowerCase();
    if (vat && !YES.has(vat) && !NO.has(vat)) row.fail(both(`Плательщик НДС «${vat}»: напишите «да» или «нет»`, `QQS to'lovchi «${vat}»: «ha» yoki «yo'q» deb yozing`));
    const debt = row.amount("debt", 0, MAX_SUM);
    let lat = degrees(row, sheet, "gpsLat", 90), lng = degrees(row, sheet, "gpsLng", 180);
    if ((lat === null) !== (lng === null)) row.fail(both("Координаты: нужны и широта, и долгота", "Koordinatalar: kenglik ham, uzunlik ham kerak"));
    const place = cellText(row.cell("place"));
    if (place && lat === null) {
      const point = parseLocationFromUrl(place);
      if (point) { lat = point.lat; lng = point.lng; } else unread++;
    }

    const reason = row.reason();
    if (reason) { out.errors.push(atRow(both, row.no, reason)); continue; }

    const same = { name, phone, address, taxId }, place2 = foldText(address);
    // ИНН и телефон головного офиса — одни на всю сеть: точка по другому адресу и под другим названием — новая точка.
    const already = keysOf(same).flatMap(k => (inBase.get(k) ?? []).filter(s => !k.startsWith("ip:") || !s.address || !place2 || s.address === place2));
    if (already.length > 0) {
      out.skipped.push(atRow(both, row.no, already.every(s => s.status === "inactive")
        ? both(`«${name}» — уже есть, в архиве`, `«${name}» — allaqachon bor, arxivda`)
        : both(`«${name}» — уже есть`, `«${name}» — allaqachon bor`)));
      continue;
    }
    const [key] = keysOf(same);
    const twin = inFile.get(key)?.find(s => !s.address || !place2 || s.address === place2);
    if (twin) { out.skipped.push(atRow(both, row.no, both(`«${name}» повторяет строку ${twin.no}`, `«${name}» ${twin.no}-qatorni takrorlaydi`))); continue; }
    inFile.set(key, [...(inFile.get(key) ?? []), { no: row.no, address: place2 }]);

    if (knownNames.has(foldText(name))) namesakes.push(name);
    if (zone && !zoneNames.has(foldText(zone))) newZones.set(foldText(zone), newZones.get(foldText(zone)) ?? zone);
    // Ноль и ноль — это «координат нет», а не точка в Гвинейском заливе.
    const placed = lat !== null && lng !== null && (lat !== 0 || lng !== 0);
    out.ready.push({
      no: row.no, name, ownerName: ownerName || null, phone: phone || null, city: city || null, district: district || null,
      address: address || null, debt: debt.toFixed(2), gpsLat: placed ? lat!.toFixed(8) : null, gpsLng: placed ? lng!.toFixed(8) : null,
      territory: zone || null, notes: notes || null, taxId, vatPayer: YES.has(vat),
    });
  }

  // Магазины завели без телефонов, файл — с телефонами: ни один не узнаётся, и справочник удваивается.
  if (namesakes.length > 0) out.notes.push(both(
    `Магазины с таким названием уже есть, но с другим телефоном или адресом: ${few(namesakes, both)}. Загрузятся как новые — проверьте, не те же ли это`,
    `Shu nomdagi do'konlar bor, lekin telefoni yoki manzili boshqa: ${few(namesakes, both)}. Yangi bo'lib yuklanadi — aynan o'shalar emasmi, tekshiring`,
  ));
  if (newZones.size > 0) {
    const names = few([...newZones.values()], both);
    out.notes.push(both(`Новые территории: ${names}`, `Yangi hududlar: ${names}`));
  }
  if (unread > 0) out.notes.push(both(`Координаты не разобрать: ${unread}. Нужны два числа через запятую — 41.3603, 69.2853`, `Koordinatalarni o'qib bo'lmadi: ${unread}. Vergul bilan ikkita son kerak — 41.3603, 69.2853`));
  return out;
}
