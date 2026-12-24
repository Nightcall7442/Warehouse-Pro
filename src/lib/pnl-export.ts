import { escapeHtml, exportToPDF } from "@/lib/export";
import { loadExcelJs } from "@/lib/excel-library";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { cssVar } from "@/lib/css-var";
import { readableInk } from "@/lib/contrast";
import { bizDateText } from "@/lib/business-time";
import { paymentLabel } from "@/components/pnl/styles";

/*
  «Доходы и расходы» файлом и на бумагу.

  Жили внутри страницы и занимали две трети её кода; данные у обоих одни —
  то, что на экране, со своими сроками разделов.
*/

interface Totals {
  revenue: number; discount: number; cogs: number; grossProfit: number; grossMarginPct: number;
  /** Ответ из кэша, сложенный до разделения расходов, приходит без двух частей. */
  purchaseExpenses?: number; payrollExpenses?: number;
  operatingExpenses: number; netProfit: number; netMarginPct: number; orderCount: number;
}
type Main = "revenue" | "cogs" | "grossProfit" | "operatingExpenses" | "netProfit";
type Num = number | string | null | undefined;

export interface PnlFile {
  from: string; to: string;
  current: Totals;
  previous?: Pick<Totals, Main> | null;
  prevPeriod?: { from: string; to: string } | null;
  deltas?: Partial<Record<Main, number | null>>;
  products?: Array<{ productName: string | null; unit?: string | null; totalQty: Num; totalRevenue: Num; totalCost: Num }>;
  payments?: Array<{ paymentMethod: string; revenue: number; cogs: number; grossProfit: number; grossMarginPct: number; orderCount: number }>;
  /** Раздел со своим сроком подписан им и в файле: иначе в выгрузке за сентябрь лежала бы таблица за неделю без слова об этом. */
  productsNote: string; paymentsNote: string;
  paymentsPeriod: { from: string; to: string };
  /** Организация, выгрузившая отчёт, — автор файла. */
  seller: string;
  symbol: string;
}

/** Дата из «2026-08-14» в «14.08.2026» — для шапок отчётов. */
export const human = (iso: string) => iso.split("-").reverse().join(".");
const span = (p: { from: string; to: string }) => `${human(p.from)} — ${human(p.to)}`;
/** Цвет шапки в файле — арендатора: ExcelJS переменных темы не понимает, поэтому значение читается в момент выгрузки. */
function brandHex(): string {
  const hex = cssVar("--color-primary", "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#5b6d8a";
}
const argb = (hex: string) => "FF" + hex.replace("#", "").toUpperCase();

const purchaseOf = (c: Totals) => c.purchaseExpenses ?? c.operatingExpenses;

/*
  Изменение берётся с сервера — тем же числом, что на экране: здешний пересчёт
  при убытке в прошлом периоде отдавал «0.0%». Рост — не всегда хорошо: у
  себестоимости и расходов он красный.

  «Расходы всего», а не «на доставку»: в число входит и выданная зарплата.
*/
const COMPARED: Array<[string, Main, boolean]> = [
  ["Выручка", "revenue", true],
  ["Себестоимость (COGS)", "cogs", false],
  ["Валовая прибыль", "grossProfit", true],
  ["Расходы всего", "operatingExpenses", false],
  ["Чистая прибыль", "netProfit", true],
];

/** Товары по убыванию прибыли; удалённый товар приходит без имени (LEFT JOIN). */
const productRows = (d: PnlFile) => (d.products ?? [])
  .map(p => {
    const rev = Number(p.totalRevenue ?? 0), cost = Number(p.totalCost ?? 0);
    return { name: p.productName ?? "Без названия", qty: Number(p.totalQty ?? 0), unit: p.unit, rev, cost, profit: rev - cost };
  })
  .sort((a, b) => b.profit - a.profit);
const paymentRows = (d: PnlFile) => [...(d.payments ?? [])].sort((a, b) => b.revenue - a.revenue);

export async function exportPnlExcel(d: PnlFile) {
  const ExcelJS = await loadExcelJs();
  const wb = new ExcelJS.Workbook();
  // Свойства файла видит всякий, кто его откроет: автором стоит
  // организация, выгрузившая отчёт, а не поставщик системы.
  wb.creator = d.seller;
  wb.created = new Date();

  // Шапка — цветом арендатора, чернила на ней — по яркости заливки: на
  // латунном #c9a227 белые заголовки колонок пропадали.
  const brand = brandHex();
  const headFill = argb(brand);
  const headInk = argb(readableInk(brand));
  const gridLine = { style: "thin" as const, color: { argb: "FFD9D9D9" } };
  const box = { top: gridLine, bottom: gridLine, left: gridLine, right: gridLine };
  const MONEY = "#,##0";
  const SHARE = "0.0%";

  type Sheet = ReturnType<typeof wb.addWorksheet>;
  type Row = ReturnType<Sheet["addRow"]>;

  const addHead = (ws: Sheet, titles: string[]) => {
    const row = ws.addRow(titles);
    row.eachCell(c => {
      c.font = { bold: true, size: 11, color: { argb: headInk } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: headFill } };
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = box;
    });
    row.height = 26;
    return row;
  };
  const addTitle = (ws: Sheet, title: string, subtitle: string, cols: number) => {
    ws.mergeCells(1, 1, 1, cols);
    const t1 = ws.getCell("A1");
    t1.value = title;
    t1.font = { bold: true, size: 14 };
    ws.mergeCells(2, 1, 2, cols);
    const t2 = ws.getCell("A2");
    t2.value = subtitle;
    t2.font = { size: 10, color: { argb: "FF6B6760" } };
    ws.addRow([]);
  };
  /** Ширина колонки — по самому длинному значению в ней. */
  const autoWidth = (ws: Sheet, headerRow: number) => {
    ws.columns.forEach((col, i) => {
      let max = 8;
      ws.eachRow((row, n) => {
        if (n < headerRow) return;
        const v = row.getCell(i + 1).value;
        max = Math.max(max, typeof v === "number" ? Math.round(v).toLocaleString("ru-RU").length : String(v ?? "").length);
      });
      col.width = Math.min(max + 4, 42);
    });
  };
  const zebra = (row: Row, index: number) => row.eachCell(c => {
    c.border = box;
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: index % 2 === 0 ? "FFF7F6F4" : "FFFFFFFF" } };
  });
  const money = (row: Row, cells: number[]) => cells.forEach(c => { row.getCell(c).numFmt = MONEY; });
  const totalRow = (row: Row) => row.eachCell(c => {
    c.font = { bold: true };
    c.border = { ...box, top: { style: "medium", color: { argb: headFill } } };
  });

  // ── Лист 1: Сводка. Числа уходят числами, а вид им задаёт numFmt: строки
  // «5 520 500» Excel не складывал и не сортировал. ──
  const c = d.current;
  const share = (v: number) => (c.revenue > 0 ? v / c.revenue : null);
  const ws1 = wb.addWorksheet("Сводка");
  addTitle(ws1, `Доходы и расходы: ${span(d)}`,
    `Сформирован: ${bizDateText(Date.now(), "ru-RU", { day: "2-digit", month: "long", year: "numeric" })}`, 3);
  const head1 = addHead(ws1, ["Показатель", "Сумма", "Доля от выручки"]);
  const summary: Array<[string, number, number | null, boolean?]> = [
    ["Выручка", c.revenue, share(c.revenue), true],
    ["Скидки", c.discount, share(c.discount)],
    ["Себестоимость (COGS)", c.cogs, share(c.cogs)],
    ["Валовая прибыль", c.grossProfit, c.grossMarginPct / 100, true],
    ["Закупочные расходы", purchaseOf(c), share(purchaseOf(c))],
    ["Зарплата (выдано)", c.payrollExpenses ?? 0, share(c.payrollExpenses ?? 0)],
    ["Расходы всего", c.operatingExpenses, share(c.operatingExpenses)],
    ["Чистая прибыль", c.netProfit, c.netMarginPct / 100, true],
    ["Заказов, шт.", c.orderCount, null],
  ];
  summary.forEach(([label, value, part, bold], i) => {
    const row = ws1.addRow([label, value, part]);
    money(row, [2]);
    row.getCell(3).numFmt = SHARE;
    zebra(row, i);
    if (bold) row.eachCell(x => { x.font = { bold: true }; });
  });
  autoWidth(ws1, head1.number);

  // ── Лист 2: Сравнение периодов ──
  if (d.previous && d.prevPeriod) {
    const prev = d.previous;
    const ws2 = wb.addWorksheet("Сравнение периодов");
    addTitle(ws2, "Сравнение с предыдущим периодом", `Текущий: ${span(d)} · прошлый: ${span(d.prevPeriod)}`, 4);
    const head2 = addHead(ws2, ["Показатель", "Текущий период", "Прошлый период", "Изменение"]);
    COMPARED.forEach(([label, key, higherIsBetter], i) => {
      const delta = d.deltas?.[key];
      const row = ws2.addRow([label, c[key], prev[key], delta == null ? "нет данных" : delta / 100]);
      money(row, [2, 3]);
      zebra(row, i);
      if (delta == null) return;
      row.getCell(4).numFmt = "+0.0%;−0.0%";
      if (delta !== 0) row.getCell(4).font = { bold: true, color: { argb: delta > 0 === higherIsBetter ? "FF157A45" : "FFA32D2D" } };
    });
    autoWidth(ws2, head2.number);
  }

  // ── Лист 3: По товарам. «Объём» — с дробью и единицей, поэтому не в денежном формате. ──
  const products = productRows(d);
  if (products.length > 0) {
    const ws3 = wb.addWorksheet("По товарам");
    addTitle(ws3, `На чём заработали${d.productsNote}`,
      "До 20 товаров с наибольшей выручкой. Выручка здесь считается по цене отгрузки, без скидок по заказу, — с выручкой на листе «Сводка» она не совпадает.", 7);
    const head3 = addHead(ws3, ["Товар", "Объём", "Ед.", "Выручка", "Себестоимость", "Прибыль", "Маржа"]);
    products.forEach((p, i) => {
      const row = ws3.addRow([p.name, p.qty, unitShort(p.unit), p.rev, p.cost, p.profit, p.rev > 0 ? p.profit / p.rev : 0]);
      money(row, [4, 5, 6]);
      row.getCell(7).numFmt = SHARE;
      zebra(row, i);
    });
    // Не «ИТОГО»: сервер отдаёт двадцать лучших товаров, а не все. Объём в
    // итоге пуст: штуки, килограммы и ящики не складываются.
    const rev = products.reduce((s, p) => s + p.rev, 0);
    const cost = products.reduce((s, p) => s + p.cost, 0);
    const totals = ws3.addRow([`Итого по ${products.length} показанным товарам`, null, null, rev, cost, rev - cost, rev > 0 ? (rev - cost) / rev : 0]);
    money(totals, [4, 5, 6]);
    totals.getCell(7).numFmt = SHARE;
    totalRow(totals);
    autoWidth(ws3, head3.number);
  }

  // ── Лист 4: По способам оплаты ──
  const methods = paymentRows(d);
  if (methods.length > 0) {
    const ws4 = wb.addWorksheet("По способам оплаты");
    addTitle(ws4, "Чем платят", `Период: ${span(d.paymentsPeriod)}`, 6);
    const head4 = addHead(ws4, ["Способ оплаты", "Выручка", "Себестоимость", "Прибыль", "Маржа", "Заказов"]);
    methods.forEach((m, i) => {
      const row = ws4.addRow([paymentLabel(m.paymentMethod, "ru"), m.revenue, m.cogs ?? 0, m.grossProfit ?? 0, (m.grossMarginPct ?? 0) / 100, m.orderCount ?? 0]);
      money(row, [2, 3, 4]);
      row.getCell(5).numFmt = SHARE;
      zebra(row, i);
    });
    const sum = (pick: (m: (typeof methods)[number]) => number) => methods.reduce((s, m) => s + pick(m), 0);
    const rev = sum(m => m.revenue), profit = sum(m => m.grossProfit ?? 0);
    const totals = ws4.addRow(["ИТОГО", rev, sum(m => m.cogs ?? 0), profit, rev > 0 ? profit / rev : 0, sum(m => m.orderCount ?? 0)]);
    money(totals, [2, 3, 4]);
    totals.getCell(5).numFmt = SHARE;
    totalRow(totals);
    autoWidth(ws4, head4.number);
  }

  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `Доходы-и-расходы-${d.from}-${d.to}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Печать: валюта — из настроек организации и в заголовке колонки, а не у каждого числа. */
export function printPnl(d: PnlFile) {
  const num = (n: number) => n.toLocaleString("ru");
  const pct = (n: number) => `${n.toFixed(1)}%`;
  const cur = escapeHtml(d.symbol);
  const c = d.current;
  const tr = (cells: Array<string | number>, cls = "") => `<tr${cls && ` class="${cls}"`}>${cells.map((x, i) => `<td${i ? ' class="right"' : ""}>${x}</td>`).join("")}</tr>`;
  const table = (title: string, head: string[], rows: string[]) => `<div class="section"><h2>${title}</h2>
    <table><thead><tr>${head.map((h, i) => `<th${i ? ' class="right"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const kpi = (label: string, v: number) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${num(v)} ${cur}</div></div>`;

  let html = `<div class="kpi-grid">${kpi("Выручка", c.revenue)}${kpi("Себестоимость", c.cogs)}${kpi("Валовая прибыль", c.grossProfit)}${kpi("Чистая прибыль", c.netProfit)}</div>`;
  html += table("Сводка", ["Показатель", "Значение"], [
    tr(["Период", span(d)]),
    tr(["Выручка", `<b>${num(c.revenue)} ${cur}</b>`]),
    tr(["Скидки", `${num(c.discount)} ${cur}`]),
    tr(["Себестоимость (COGS)", `${num(c.cogs)} ${cur}`]),
    tr(["Валовая прибыль", `<b>${num(c.grossProfit)} ${cur}</b>`]),
    tr(["Валовая маржа", pct(c.grossMarginPct)]),
    tr(["Закупочные расходы", `${num(purchaseOf(c))} ${cur}`]),
    tr(["Зарплата (выдано)", `${num(c.payrollExpenses ?? 0)} ${cur}`]),
    tr(["Расходы всего", `${num(c.operatingExpenses)} ${cur}`]),
    tr(["Чистая прибыль", `${num(c.netProfit)} ${cur}`], "total"),
    tr(["Чистая маржа", pct(c.netMarginPct)]),
    tr(["Заказов", c.orderCount]),
  ]);

  if (d.previous && d.prevPeriod) {
    const prev = d.previous;
    html += table(`Сравнение с прошлым периодом (${span(d.prevPeriod)})`, ["Показатель", `Текущий, ${cur}`, `Прошлый, ${cur}`, "Изменение"],
      COMPARED.map(([label, key]) => {
        const delta = d.deltas?.[key];
        return tr([label, num(c[key]), num(prev[key]), delta == null ? "—" : `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)}%`]);
      }));
  }

  const products = productRows(d);
  if (products.length > 0) {
    html += table(`На чём заработали${d.productsNote}`, ["Товар", "Объём", `Выручка, ${cur}`, `Себестоимость, ${cur}`, `Прибыль, ${cur}`, "Маржа"],
      products.map(p => tr([escapeHtml(p.name), escapeHtml(`${formatQty(p.qty)} ${unitShort(p.unit)}`), num(p.rev), num(p.cost), `<b>${num(p.profit)}</b>`,
        p.rev > 0 ? pct((p.profit / p.rev) * 100) : "—"])));
  }

  const methods = paymentRows(d);
  if (methods.length > 0) {
    html += table(`Чем платят${d.paymentsNote}`, ["Способ оплаты", `Выручка, ${cur}`, `Себестоимость, ${cur}`, `Прибыль, ${cur}`, "Маржа", "Заказов"],
      methods.map(m => tr([paymentLabel(m.paymentMethod, "ru"), num(m.revenue), num(m.cogs ?? 0), `<b>${num(m.grossProfit ?? 0)}</b>`, pct(m.grossMarginPct ?? 0), m.orderCount])));
  }

  exportToPDF(`Доходы и расходы: ${span(d)}`, html);
}
