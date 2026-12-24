import { and, eq } from "drizzle-orm";
import { payments, products, shops, territories, warehouses } from "@db/schema";
import { foldText } from "@contracts/search-text";
import type { UiLang } from "@contracts/error-messages";
import type { getDb } from "../queries/connection";
import { isDuplicateEntry, isTemporaryFailure } from "../lib/db-errors";
import { atRow, type Both } from "../lib/import-row";
import { logger } from "../lib/logger";
import { uploadBase64ToS3 } from "../lib/photo-upload";
import { checkPlanLimits } from "../lib/plan-limits";
import { refusalText } from "../lib/refusal";
import type { ProductRow, Reading, ShopRow } from "./import-read";
import { recalcShopDebt } from "./shop-debt";
import { recordStockMovement, setStock } from "./stock-ledger";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Кто грузит, на каком языке отвечать и куда записывать отказы. */
export interface ImportRun { tenantId: number; userId: number; lang: UiLang; both: Both; out: Pick<Reading<unknown>, "errors" | "skipped" | "notes"> }

/**
 * Строки — пачками в одной транзакции, а если пачка не прошла — по одной.
 *
 * На каждую строку — четыре-пять запросов; две тысячи строк по одной давали
 * десять тысяч автокоммитов, и каждый — fsync на управляемой базе: минута-две
 * внутри одного HTTP-запроса. В пачке коммит один на сотню строк.
 *
 * Ошибка одной строки ловилась прямо внутри пачки, и у такой строки
 * оставалось то, что успело записаться: товар без остатка, магазин без долга.
 * Теперь пачка откатывается целиком и проходит заново по строке в
 * транзакции: виноватая не ложится никак, остальные — полностью.
 */
async function writeRows<Row extends { no: number; name: string }>(
  db: Db, rows: Row[], size: number, run: ImportRun,
  write: (tx: Tx, row: Row) => Promise<void>, prepare: (chunk: Row[]) => Promise<void> = async () => {},
): Promise<number> {
  const { both, out } = run;
  let written = 0;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    await prepare(chunk);
    try {
      await db.transaction(async (tx) => { for (const row of chunk) await write(tx, row); });
      written += chunk.length;
      continue;
    } catch (err) {
      logger.warn("import chunk rolled back", { tenantId: run.tenantId, from: chunk[0].no, error: String(err) });
    }
    for (const row of chunk) {
      try {
        await db.transaction((tx) => write(tx, row));
        written++;
      } catch (err) {
        if (isDuplicateEntry(err)) { out.skipped.push(atRow(both, row.no, both(`«${row.name}» — уже есть`, `«${row.name}» — allaqachon bor`))); continue; }
        logger.error("import row refused", { tenantId: run.tenantId, row: row.no, error: String(err) });
        if (isTemporaryFailure(err)) {
          // База не отвечает: добивать оставшиеся тысячи строк по одной — часы ожидания.
          out.errors.push(both(
            `Строки с ${row.no} до конца файла не загружены: база не ответила. Загрузите файл ещё раз — уже заведённое не повторится`,
            `${row.no}-qatordan fayl oxirigacha yuklanmadi: baza javob bermadi. Faylni yana yuklang — kiritilganlari takrorlanmaydi`,
          ));
          return written;
        }
        out.errors.push(atRow(both, row.no, `«${row.name}» — ${refusalText(err, run.lang)}`));
      }
    }
  }
  return written;
}

/** Основной склад; у новой организации его ещё нет. */
async function defaultWarehouse(db: Db, tenantId: number): Promise<number> {
  const [found] = await db.select({ id: warehouses.id }).from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.isDefault, true))).limit(1);
  if (found) return found.id;
  const [created] = await db.insert(warehouses).values({ tenantId, name: "Основной склад", isDefault: true, status: "active" });
  return Number(created.insertId);
}

/** Сколько товаров тариф ещё позволяет завести; без предела — бесконечность. */
export async function roomForProducts(db: Db, tenantId: number): Promise<{ room: number; limit: number | null }> {
  const plan = await checkPlanLimits(db, tenantId, "products");
  return { limit: plan.limit, room: plan.limit === null ? Number.POSITIVE_INFINITY : Math.max(0, plan.limit - plan.current) };
}

/** Непоместившееся называется, а не пропадает молча: файл на тысячу строк, из которого встали сорок, выглядит поломкой. */
export const planNote = (both: Both, blocked: number, limit: number | null) => both(
  `Не поместится в тариф: ${blocked}. Предел — ${limit} товаров; перейдите на старший тариф или докупите позиции`,
  `Tarifga sig'maydi: ${blocked}. Chegara — ${limit} ta mahsulot; yuqoriroq tarifga o'ting yoki qo'shimcha o'rin oling`,
);

export async function writeProducts(db: Db, rows: ProductRow[], run: ImportRun): Promise<number> {
  if (rows.length === 0) return 0;
  const { tenantId, both, out } = run;
  // Место в тарифе читается один раз: запрос на каждую строку — тысяча запросов на тысячной выгрузке.
  const { room, limit } = await roomForProducts(db, tenantId);
  const fitting = rows.slice(0, room);
  if (fitting.length < rows.length) out.notes.push(planNote(both, rows.length - fitting.length, limit));
  if (fitting.length === 0) return 0;

  const warehouseId = await defaultWarehouse(db, tenantId);
  const photos = new Map<number, string | undefined>();
  return writeRows(db, fitting, 100, run, async (tx, row) => {
    const [created] = await tx.insert(products).values({
      tenantId, code: row.code, name: row.name, barcode: row.barcode, category: row.category,
      costPrice: row.costPrice, unitPrice: row.unitPrice, unit: row.unit, unitWeight: row.unitWeight,
      reorderPoint: row.reorderPoint, description: row.description,
      ikpu: row.ikpu, packageCode: row.packageCode, vatRate: row.vatRate,
      photoUrl: photos.get(row.no), status: "active",
    });
    const productId = Number(created.insertId);
    // Начальный остаток — через дверь: строку заводит она сама. Товар только
    // что заведён, резерва у него нет — отказ «ниже резерва» здесь невозможен.
    await setStock(tx, { tenantId, warehouseId, productId, quantity: row.initialStock });
    if (Number(row.initialStock) > 0) {
      await recordStockMovement(tx, {
        tenantId, warehouseId, productId, type: "adjustment", quantity: row.initialStock,
        reason: "import", notes: `Импорт: начальный остаток ${row.initialStock}`,
      });
    }
  }, async (chunk) => {
    // Картинки — до транзакции: держать под открытой транзакцией сеть незачем.
    for (const row of chunk) {
      if (!row.photoUrl?.startsWith("data:image/")) { photos.set(row.no, row.photoUrl); continue; }
      try { photos.set(row.no, await uploadBase64ToS3(row.photoUrl, "products", tenantId)); } catch { photos.set(row.no, undefined); }
    }
  });
}

/** Номера территорий по названию; недостающие заводятся. */
async function territoryIds(db: Db, tenantId: number, rows: ShopRow[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  for (const zone of await db.select({ id: territories.id, name: territories.name }).from(territories).where(eq(territories.tenantId, tenantId))) {
    ids.set(foldText(zone.name), zone.id);
  }
  for (const { territory } of rows) {
    if (!territory || ids.has(foldText(territory))) continue;
    const [created] = await db.insert(territories).values({ tenantId, name: territory });
    ids.set(foldText(territory), Number(created.insertId));
  }
  return ids;
}

/*
  Долг из файла — строкой журнала, а не числом на магазине.

  Долг магазина — не поле, а итог: recalcShopDebt считает его с нуля по
  заказам и платежам при первой же оплате, и импортированные 850 000 молча
  становились нулём (бизнес-аудит 19.11.2026). Начальный долг — запись «долг»
  без заказа, как ручное «новый долг»; число выводит из неё тот же пересчёт.
*/
export async function writeShops(db: Db, rows: ShopRow[], run: ImportRun): Promise<number> {
  if (rows.length === 0) return 0;
  const { tenantId, userId } = run;
  const zones = await territoryIds(db, tenantId, rows);
  return writeRows(db, rows, 200, run, async (tx, row) => {
    const [created] = await tx.insert(shops).values({
      tenantId, name: row.name, ownerName: row.ownerName, phone: row.phone,
      city: row.city, district: row.district, address: row.address, debt: "0.00",
      gpsLat: row.gpsLat, gpsLng: row.gpsLng, territoryId: row.territory ? zones.get(foldText(row.territory)) ?? null : null,
      notes: row.notes, status: "active", taxId: row.taxId, vatPayer: row.vatPayer,
    });
    if (Number(row.debt) === 0) return;
    const shopId = Number(created.insertId);
    await tx.insert(payments).values({
      tenantId, shopId, orderId: null, amount: row.debt, type: "debt", notes: "Начальный долг (импорт)", createdBy: userId,
    });
    await recalcShopDebt(tx, tenantId, shopId);
  });
}
