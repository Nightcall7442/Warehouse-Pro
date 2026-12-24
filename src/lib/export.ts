import { formatQty } from "./format";
import { unitShort } from "./units";
import { printDocument } from "./print";
import { saveBook } from "@/lib/excel-book";
import { bizDateText, bizToday } from "@/lib/business-time";

export interface ExportSheet {
  name: string;
  /** Строка над таблицей; без неё — «Отчёт: имя листа». */
  title?: string;
  data: Record<string, unknown>[];
  columns: Array<{ key: string; header: string; width?: number }>;
  /** Заголовки колонок, которые складываются в «ИТОГО»; без списка — по названию. */
  sum?: readonly string[];
}

/** Несколько листов в одном файле; сам файл собирает lib/excel-book.ts. */
export async function exportToExcel(sheets: ExportSheet[], filename?: string) {
  await saveBook(sheets.map(s => ({
    name: s.name,
    title: s.title,
    headers: s.columns.map(c => c.header),
    rows: s.data.map(row => Object.fromEntries(s.columns.map(c => [c.header, (row[c.key] ?? "") as string | number]))),
    widths: Object.fromEntries(s.columns.flatMap(c => (c.width ? [[c.header, c.width]] : []))),
    sum: s.sum,
    // Имя файла по умолчанию — без названия системы: файл уходит наружу.
  })), filename ?? `otchet-${bizToday()}`);
}

/**
 * Export to PDF via browser print dialog with print-optimized layout.
 */
/*
  Под заголовком стояло «Warehouse Pro — дата». Отчёт печатает арендатор и
  показывает своим людям и партнёрам: имя поставщика системы на нём — чужое
  имя в чужой бумаге. Название отчёта уже в заголовке выше, дате имени не
  нужно.
*/
export function exportToPDF(title: string, contentHtml: string) {
  printDocument(`<!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>${escapeHtml(title)}</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 32px; color: #111; font-size: 12px; }
        h1 { font-size: 20px; margin-bottom: 4px; }
        .subtitle { color: #666; font-size: 12px; margin-bottom: 24px; }
        .section { margin-bottom: 24px; }
        .section h2 { font-size: 14px; font-weight: 600; margin-bottom: 12px; padding-bottom: 6px; border-bottom: 1px solid #e5e5e5; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
        th { text-align: left; padding: 6px 8px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #888; border-bottom: 2px solid #e5e5e5; font-weight: 600; }
        td { padding: 6px 8px; border-bottom: 1px solid #f0f0f0; font-size: 12px; }
        tr:nth-child(even) td { background: #fafafa; }
        .right { text-align: right; }
        .bold { font-weight: 600; }
        .total { border-top: 2px solid #111; font-weight: 700; }
        .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
        .kpi { padding: 12px; border: 1px solid #e5e5e5; border-radius: 8px; }
        .kpi-label { font-size: 10px; text-transform: uppercase; color: #888; letter-spacing: 0.05em; }
        .kpi-value { font-size: 20px; font-weight: 700; margin-top: 4px; }

        /*
          Правил печати здесь не было вовсе — ни полей, ни поведения таблиц.
          Браузер брал свои поля (у разных они разные), шапка таблицы
          оставалась на первой странице, а строки рвались пополам.

          @page без size: объявленный размер бумаги ОТКЛЮЧАЕТ в Chrome выбор
          ориентации, а отчёты — как раз те документы, которые чаще всего
          печатают на альбомной: у них много колонок. Размер и поворот
          выбирает тот, кто печатает.
        */
        @page { margin: 12mm; }
        thead { display: table-header-group; }
        tfoot { display: table-footer-group; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        .section { break-inside: auto; }
        .section h2 { break-after: avoid; }
        @media print {
          /* Отступ страницы задан @page: padding у body на второй и
             последующих страницах не повторяется и сдвигает только первую. */
          body { padding: 0; }
          /* Полосы и заливка шапки — не украшение, а то, чем глаз держит
             строку в таблице на двадцать колонок. Браузер фоны не печатает,
             пока его не попросят. */
          th, tr:nth-child(even) td, .kpi {
            print-color-adjust: exact; -webkit-print-color-adjust: exact;
          }
        }
      </style>
    </head>
    <body>
      <h1>${escapeHtml(title)}</h1>
      <div class="subtitle">${bizDateText(Date.now(), "ru")}</div>
      ${contentHtml}
    </body>
    </html>`);
}

// ── Helpers ──────────────────────────────────────────────────────────────────
/**
 * Экранирование для страниц, которые собирают документ разметкой.
 *
 * Не экспортировалось, и в src/pages/Reports.tsx лежала своя копия с
 * припиской «как только export.ts откроют по другому поводу — оттуда и
 * брать». Открыт.
 */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ── Report builders ──────────────────────────────────────────────────────────
export interface ReportData {
  byCategory: Array<{ category: string; totalProducts: number; totalUnits: number; totalValue: number; totalRetail: number; lowStockCount: number }>;
  topByValue: Array<{ productName: string; productCode: string; currentStock: number; unit: string; costValue: number; retailValue: number; margin: number }>;
  turnover: Array<{ productName: string; productCode: string; currentStock: number; soldQty: number; turnoverRate: string; daysToSell: number }>;
  arrivalSummary?: { totalArrivals: number; totalFuelCost: number; totalTollCost: number; totalOtherCost: number; totalExpense: number; totalUnits: number };
  days: number;
  /** Валюта арендатора из настроек. В карточках PDF было вписано «сум». */
  currency: string;
}

export function buildExcelSheets(data: ReportData) {
  const sheets = [];

  // Sheet 1: Stock by category
  sheets.push({
    name: "Категории",
    data: data.byCategory.map(c => ({
      category: c.category,
      products: c.totalProducts,
      units: c.totalUnits,
      costValue: c.totalValue,
      retailValue: c.totalRetail,
      lowStock: c.lowStockCount,
    })),
    columns: [
      { key: "category", header: "Категория", width: 25 },
      { key: "products", header: "Товаров", width: 12 },
      { key: "units", header: "Единиц", width: 12 },
      { key: "costValue", header: "Себестоимость", width: 18 },
      { key: "retailValue", header: "Розница", width: 18 },
      { key: "lowStock", header: "Низкие остатки", width: 15 },
    ],
    // Единицы не складываются: в категории рядом штуки и килограммы.
    sum: ["Товаров", "Себестоимость", "Розница", "Низкие остатки"],
  });

  // Sheet 2: Top products
  sheets.push({
    name: "Топ товаров",
    data: data.topByValue.map(p => ({
      name: p.productName,
      code: p.productCode,
      stock: p.currentStock,
      unit: unitShort(p.unit),
      costValue: p.costValue,
      retailValue: p.retailValue,
      margin: p.margin,
    })),
    columns: [
      { key: "name", header: "Товар", width: 30 },
      { key: "code", header: "Код", width: 15 },
      { key: "stock", header: "Остаток", width: 12 },
      { key: "unit", header: "Ед.", width: 8 },
      { key: "costValue", header: "Себестоимость", width: 18 },
      { key: "retailValue", header: "Розница", width: 18 },
      { key: "margin", header: "Маржа", width: 15 },
    ],
    // Здесь первые товары, а не все: их сумму прочитали бы как стоимость склада.
    sum: [],
  });

  // Sheet 3: Turnover
  sheets.push({
    name: "Оборачиваемость",
    data: data.turnover.map(p => ({
      name: p.productName,
      code: p.productCode,
      stock: p.currentStock,
      sold: p.soldQty,
      rate: Number(p.turnoverRate),
      // Не продаётся — сервер отвечает 999: дней до продажи у такого товара нет.
      daysToSell: p.daysToSell >= 999 ? "" : p.daysToSell,
    })),
    columns: [
      { key: "name", header: "Товар", width: 30 },
      { key: "code", header: "Код", width: 15 },
      { key: "stock", header: "Остаток", width: 12 },
      { key: "sold", header: "Продано", width: 12 },
      { key: "rate", header: "Коэфф.", width: 10 },
      { key: "daysToSell", header: "Дней до продажи", width: 15 },
    ],
    sum: [],
  });

  // Sheet 4: Arrival costs (if available)
  if (data.arrivalSummary) {
    sheets.push({
      name: "Расходы доставки",
      data: [{
        arrivals: data.arrivalSummary.totalArrivals,
        units: data.arrivalSummary.totalUnits,
        fuel: data.arrivalSummary.totalFuelCost,
        tolls: data.arrivalSummary.totalTollCost,
        other: data.arrivalSummary.totalOtherCost,
        total: data.arrivalSummary.totalExpense,
      }],
      columns: [
        { key: "arrivals", header: "Приходов", width: 12 },
        { key: "units", header: "Единиц", width: 12 },
        { key: "fuel", header: "Топливо", width: 15 },
        { key: "tolls", header: "Дороги", width: 15 },
        { key: "other", header: "Прочее", width: 15 },
        { key: "total", header: "Итого", width: 18 },
      ],
      sum: [],
    });
  }

  return sheets;
}

export function buildPDFHtml(data: ReportData) {
  const fmt = (n: number) => n.toLocaleString("ru");
  let html = "";

  // KPIs
  const totalValue = data.byCategory.reduce((s, c) => s + Number(c.totalValue ?? 0), 0);
  const totalRetail = data.byCategory.reduce((s, c) => s + Number(c.totalRetail ?? 0), 0);
  const totalUnits = data.byCategory.reduce((s, c) => s + Number(c.totalUnits ?? 0), 0);
  const lowStock = data.byCategory.reduce((s, c) => s + Number(c.lowStockCount ?? 0), 0);

  html += `<div class="kpi-grid">
    <div class="kpi"><div class="kpi-label">Себестоимость</div><div class="kpi-value">${fmt(totalValue)} ${escapeHtml(data.currency)}</div></div>
    <div class="kpi"><div class="kpi-label">Розница</div><div class="kpi-value">${fmt(totalRetail)} ${escapeHtml(data.currency)}</div></div>
    <div class="kpi"><div class="kpi-label">Единицы</div><div class="kpi-value">${fmt(totalUnits)}</div></div>
    <div class="kpi"><div class="kpi-label">Низкие остатки</div><div class="kpi-value">${lowStock}</div></div>
  </div>`;

  // Stock by category
  html += `<div class="section"><h2>Остатки по категориям</h2>
    <table><thead><tr><th>Категория</th><th class="right">Товаров</th><th class="right">Единиц</th><th class="right">Себестоимость</th><th class="right">Розница</th><th class="right">Низкие</th></tr></thead><tbody>`;
  for (const c of data.byCategory) {
    html += `<tr><td>${escapeHtml(c.category)}</td><td class="right">${c.totalProducts}</td><td class="right">${fmt(Number(c.totalUnits))}</td><td class="right">${fmt(Number(c.totalValue))}</td><td class="right">${fmt(Number(c.totalRetail))}</td><td class="right">${c.lowStockCount}</td></tr>`;
  }
  html += `</tbody></table></div>`;

  /*
    В PDF попадают первые десять строк, и об этом не было сказано ни слова.
    Отчёт по сотне товаров выглядел как отчёт по десяти: читатель складывал
    колонку и не понимал, почему сумма не сходится с той, что на экране.
  */
  const cut = (shown: number, all: number) => (all > shown ? ` — первые ${shown} из ${all}` : "");

  // Top products
  html += `<div class="section"><h2>Топ товаров по стоимости${cut(10, data.topByValue.length)}</h2>
    <table><thead><tr><th>Товар</th><th>Код</th><th class="right">Остаток</th><th class="right">Стоимость</th><th class="right">Маржа</th></tr></thead><tbody>`;
  for (const p of data.topByValue.slice(0, 10)) {
    html += `<tr><td>${escapeHtml(p.productName)}</td><td>${escapeHtml(p.productCode)}</td><td class="right">${fmt(Number(p.currentStock))} ${escapeHtml(unitShort(p.unit))}</td><td class="right">${fmt(Number(p.costValue))}</td><td class="right">${fmt(Number(p.margin))}</td></tr>`;
  }
  html += `</tbody></table></div>`;

  // Turnover
  html += `<div class="section"><h2>Оборачиваемость (за ${data.days} дней)${cut(10, data.turnover.length)}</h2>
    <table><thead><tr><th>Товар</th><th class="right">Остаток</th><th class="right">Продано</th><th class="right">Коэфф.</th><th class="right">Дней до продажи</th></tr></thead><tbody>`;
  for (const p of data.turnover.slice(0, 10)) {
    html += `<tr><td>${escapeHtml(p.productName)}</td><td class="right">${fmt(Number(p.currentStock))}</td><td class="right">${fmt(Number(p.soldQty))}</td><td class="right bold">${formatQty(p.turnoverRate)}x</td><td class="right">${p.daysToSell < 999 ? p.daysToSell : "—"}</td></tr>`;
  }
  html += `</tbody></table></div>`;

  return html;
}
