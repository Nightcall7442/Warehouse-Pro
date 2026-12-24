/**
 * Строки выгрузок в Excel: какие колонки и чем заполнены. Сам файл собирает
 * lib/excel-book.ts.
 *
 * Правило одно: число уходит числом, а сколько знаков показать — дело клетки.
 * «5520500.00» текстом Excel не складывает, не сортирует и помечает уголком.
 */
import { movementKind, movementDocument, movementNote } from "@/lib/stock-movement-text";
import { bizDateText, bizDateTimeText } from "@/lib/business-time";
import { unitShort } from "@/lib/units";
import { VAT_RATE_LABEL, type VatRate } from "@contracts/tax-requisites";
import {
  labelled, ACTIVE_STATUS_LABEL, ARRIVAL_STATUS_LABEL,
  ORDER_STATUS_LABEL, ROLE_LABEL, STOCK_LEVEL_LABEL,
} from "@/lib/entity-labels";
import { isLowStock } from "@/lib/low-stock";
import { saveBook, type BookSheet, type Row } from "@/lib/excel-book";

/** Один отчёт — один лист. Что складывать в «ИТОГО», выгрузка может назвать сама. */
export async function exportToExcel(
  rows: Row[],
  filename: string,
  sheetName = "Данные",
  reportTitle?: string,
  options: Pick<BookSheet, "sum" | "apart" | "widths"> = {},
) {
  await saveBook([{ name: sheetName, title: reportTitle, rows, ...options }], filename);
}

// Поля приходят как unknown: String() — то, чем значение всё равно станет в
// клетке, а строгий Row ловит колонку, прочитанную из несуществующего поля.

// ── Форматтеры ────────────────────────────────────────────────────────────────

/**
 * Every formatter below takes rows from a different query, so a timestamp cell
 * can arrive as a Date, an ISO string or an epoch number depending on which one
 * produced it. Anything else is not a date and is rendered as blank rather than
 * as "Invalid Date".
 */
function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string" || typeof value === "number") return new Date(value);
  return null;
}

/** Дата на бумаге — по Ташкенту, как на экране (lib/business-time), а не по часам компьютера. */
const paperDay = (v: unknown) => { const d = toDate(v); return d ? bizDateText(d, "ru-RU") : null; };
const paperDayTime = (v: unknown) => { const d = toDate(v); return d ? bizDateTimeText(d, "ru-RU") : null; };

export function formatOrdersForExport(orders: Record<string, unknown>[]) {
  return orders.map(o => ({
    "Заказ №":   String(o.orderNumber ?? ""),
    "Дата":      paperDay(o.createdAt) ?? "",
    "Магазин":   String(o.shopName ?? ""),
    "Территория":String(o.territoryName ?? ""),
    "Агент":     String(o.agentName ?? ""),
    "Статус":    labelled(ORDER_STATUS_LABEL, o.status),
    "Сумма":     Number(o.subtotal ?? 0),
    "Скидка":    Number(o.discount ?? 0),
    "Итого":     Number(o.total ?? 0),
    "Примечания":String(o.notes ?? ""),
  }));
}

export function formatArrivalsForExport(arrivals: Record<string, unknown>[]) {
  return arrivals.map(a => ({
    "Приход №":      String(a.arrivalNumber ?? ""),
    "Дата":          paperDay(a.arrivalDate) ?? "",
    "Грузовик":      String(a.truckId ?? ""),
    "Водитель":      String(a.driverName ?? ""),
    "Телефон":       String(a.driverPhone ?? ""),
    "Статус":         labelled(ARRIVAL_STATUS_LABEL, a.status),
    "Топливо":        Number(a.fuelCost ?? 0),
    "Платные дороги": Number(a.tollCost ?? 0),
    "Прочее":         Number(a.otherCost ?? 0),
    "Расходы всего":  Number(a.totalExpense ?? 0),
    "Примечания":    String(a.notes ?? ""),
  }));
}

export function formatWarehouseForExport(stock: Record<string, unknown>[]) {
  return stock.map(s => ({
    "Товар":         String(s.productName ?? ""),
    "Код":           String(s.productCode ?? ""),
    "Категория":     String(s.category ?? ""),
    "Единица":       unitShort(s.unit as string | null | undefined),
    "Цена продажи":  Number(s.unitPrice ?? 0),
    "Себестоимость": Number(s.costPrice ?? 0),
    "Всего":         Number(s.currentStock ?? 0),
    "Резерв":        Number(s.reserved ?? 0),
    "Доступно":      Number(s.available ?? 0),
    "Порог":         Number(s.reorderPoint ?? 0),
    "Стоимость":     Number(s.currentStock ?? 0) * Number(s.costPrice ?? 0),
    "Запас":         labelled(STOCK_LEVEL_LABEL, isLowStock(s.available, s.reorderPoint) ? "low" : "ok"),
  }));
}

/**
 * История движений одного товара — для файла.
 *
 * Здесь печаталось то же, что и на экране, и так же неразборчиво: колонка
 * называлась «Status» по-английски и содержала «out», ссылка выходила как
 * «manual_adjustment #null», примечание — «Заказ: new → delivered».
 * Владелец открыл файл и сказал: нечитаемый. Разбор теперь общий с экраном
 * (lib/stock-movement-text) — разойтись им негде.
 *
 * Колонки «Товар» не стало: обе выгрузки этой истории идут по ОДНОМУ
 * товару, и его имя стоит в заголовке отчёта. Повторять его в каждой
 * строке значит занимать самое широкое место ничем.
 */
/** Количество — числом: у Excel своя запятая, а «1 480» текстом не сложить и не отсортировать. */
const qtyCell = (v: number | string | null | undefined): number => Number(Number(v ?? 0).toFixed(3)) || 0;

export function formatMovementsForExport(movements: Record<string, unknown>[], lang = "ru") {
  return movements.map(m => ({
    "Дата":       paperDay(m.createdAt) ?? "",
    "Вид":        movementKind(m.type as string, lang),
    "Количество": qtyCell(m.quantity as number),
    "Документ":   movementDocument(m.referenceType as string, m.referenceNumber as string | null, lang),
    "Примечание": movementNote(m.notes as string, lang),
  }));
}

/**
 * Магазины: строка на магазин, территория — в каждой строке.
 *
 * Территория стояла отдельной строкой-заголовком, между группами — пустая
 * строка, а долг уходил текстом: ни фильтра, ни сортировки, ни суммы. Обратно
 * такой файл загружался с отказом на каждом заголовке. Колонки названы так же,
 * как их понимает загрузка (api/lib/import-columns.ts).
 */
export function formatShopsForExport(shops: Record<string, unknown>[]) {
  const text = (v: unknown) => String(v ?? "");
  // Без территории — в конце: пустое имя вставало бы первым.
  const place = (s: Record<string, unknown>) => text(s.territoryName) || "￿";
  return [...shops]
    .sort((a, b) => place(a).localeCompare(place(b), "ru") || text(a.name).localeCompare(text(b.name), "ru"))
    .map(s => ({
      "Территория":  text(s.territoryName),
      "Название":    text(s.name),
      "Владелец":    text(s.ownerName),
      "Телефон":     text(s.phone),
      "Город":       text(s.city),
      "Район":       text(s.district),
      "Адрес":       text(s.address),
      "Агент":       text(s.agentName),
      "Долг":        Number(s.debt ?? 0),
      "Статус":      labelled(ACTIVE_STATUS_LABEL, s.status),
      "ИНН/ПИНФЛ":   text(s.taxId),
      "Плательщик НДС": s.vatPayer ? "да" : "нет",
    }));
}

export function formatProductsForExport(products: Record<string, unknown>[]) {
  return products.map(p => ({
    "Код":         String(p.code ?? ""),
    "Штрихкод":    String(p.barcode ?? ""),
    "Название":    String(p.name ?? ""),
    "Категория":   String(p.category ?? ""),
    "Ед.":         unitShort(p.unit as string | null | undefined),
    "Вес (кг)":    Number(p.unitWeight ?? 0),
    "Себестоимость": Number(p.costPrice ?? 0),
    "Цена":        Number(p.unitPrice ?? 0),
    "Остаток":     Number(p.currentStock ?? 0),
    "Мин. остаток": Number(p.reorderPoint ?? 0),
    "Статус":      labelled(ACTIVE_STATUS_LABEL, p.status),
    // Реквизиты для ЭСФ — теми же названиями, что понимает импорт; ИКПУ строкой,
    // чтобы Excel не превратил 17 цифр в 1,23E+16.
    "ИКПУ":        String(p.ikpu ?? ""),
    "Код упаковки": String(p.packageCode ?? ""),
    "Ставка НДС":  p.vatRate ? VAT_RATE_LABEL[p.vatRate as VatRate]?.ru ?? "" : "",
  }));
}

export function formatUsersForExport(users: Record<string, unknown>[]) {
  return users.map(u => ({
    "Имя":         String(u.name ?? ""),
    "Email":       String(u.email ?? ""),
    "Телефон":     String(u.phone ?? ""),
    "Роль":        labelled(ROLE_LABEL, u.role),
    "Статус":      labelled(ACTIVE_STATUS_LABEL, u.status),
    "Последний вход": paperDayTime(u.lastSignInAt) ?? "",
  }));
}

export function formatStockValuationForExport(stock: Record<string, unknown>[]) {
  return stock.map(s => ({
    "Товар":         String(s.productName ?? ""),
    "Код":           String(s.productCode ?? ""),
    "Единица":       unitShort(s.unit as string | null | undefined),
    "Остаток":       Number(s.currentStock ?? 0),
    "Себестоимость": Number(s.costPrice ?? 0),
    "Цена продажи":  Number(s.unitPrice ?? 0),
    "Стоимость (себест.)": Number(s.currentStock ?? 0) * Number(s.costPrice ?? 0),
    "Стоимость (розн.)":  Number(s.currentStock ?? 0) * Number(s.unitPrice ?? 0),
  }));
}

export function formatDeadStockForExport(items: Record<string, unknown>[]) {
  return items.map(s => ({
    "Товар":         String(s.productName ?? ""),
    "Код":           String(s.productCode ?? ""),
    "Категория":     String(s.category ?? ""),
    "Единица":       unitShort(s.unit as string | null | undefined),
    "Остаток":       Number(s.currentStock ?? 0),
    "Себестоимость": Number(s.costPrice ?? 0),
    "Цена продажи":  Number(s.unitPrice ?? 0),
    "Стоимость":     Number(s.value ?? 0),
    "Последний заказ": paperDay(s.lastOrderDate) ?? "Никогда",
    // «Ни разу» приходит числом 99999: в файле это не дни, а пустая клетка рядом с «Никогда».
    "Дней без продаж": Number(s.daysSinceOrder ?? 99999) >= 99999 ? "" : Number(s.daysSinceOrder),
  }));
}

export function formatReorderForExport(items: Record<string, unknown>[]) {
  return items.map(s => ({
    "Товар":         String(s.productName ?? ""),
    "Код":           String(s.productCode ?? ""),
    "Единица":       unitShort(s.unit as string | null | undefined),
    "Остаток":       Number(s.currentStock ?? 0),
    "Доступно":      Number(s.available ?? s.currentStock ?? 0),
    "Порог":         Number(s.reorderPoint ?? 0),
    "Продажи/день":  Number(s.avgDailySales ?? 0),
    // Не продаётся — сервер отвечает 999: дней до конца у такого товара нет.
    "Дней до конца": Number(s.daysUntilStockout ?? 999) >= 999 ? "" : Number(s.daysUntilStockout),
    "Заказать":      Number(s.suggestedQty ?? 0),
    "Стоимость":     Number(s.suggestedCost ?? 0),
  }));
}
