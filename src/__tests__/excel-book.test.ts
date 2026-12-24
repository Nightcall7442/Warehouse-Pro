// @vitest-environment jsdom
/**
 * Файл Excel читается обратно той же библиотекой: проверяется не то, что мы
 * собирались записать, а то, что лежит в клетках.
 *
 * Чем он врал: суммы «Сводки» и долги магазинов уходили текстом (=СУММ давала
 * ноль); даты сортировались по буквам; «ИТОГО» складывало остаток после каждой
 * операции в акте сверки, штуки с килограммами и отменённые заказы; колонка,
 * которой нет в первой строке, пропадала.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import ExcelJS from "exceljs";

const h = vi.hoisted(() => ({ files: [] as { name: string; content: ArrayBuffer }[] }));
vi.mock("@/lib/save-file", () => ({
  saveXlsx: (content: ArrayBuffer, name: string) => { h.files.push({ name, content }); },
}));
vi.mock("@/lib/toast", () => ({ notify: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));

import { saveBook } from "@/lib/excel-book";
import { exportToExcel } from "@/lib/excel";
import { exportToExcel as exportSheets } from "@/lib/export";
import { notify } from "@/lib/toast";
import { snapshotSheets } from "@/components/reports/report-snapshot";

const HEAD = 4;
async function opened() {
  expect(vi.mocked(notify.error).mock.calls, "файл не собрался").toEqual([]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(h.files.at(-1)!.content);
  return wb;
}
const table = (ws: ExcelJS.Worksheet) => {
  const heads = (ws.getRow(HEAD).values as unknown[]).slice(1).map(String);
  const cell = (row: number, head: string) => ws.getRow(HEAD + row).getCell(heads.indexOf(head) + 1);
  return { heads, cell, last: ws.rowCount - HEAD };
};

beforeEach(() => { h.files.length = 0; vi.clearAllMocks(); });

describe("книга Excel", () => {
  it("число — числом с разрядами, пусто — пусто, код и телефон — текстом", async () => {
    await exportToExcel([
      { Товар: "Сахар", Код: "007", Телефон: "+998901234567", Долг: 1250000, "Вес (кг)": 0.125 },
      { Товар: "Соль", Код: "", Телефон: null, Долг: 12.5, "Вес (кг)": 1 },
    ], "файл");
    const { cell } = table((await opened()).worksheets[0]);
    expect([cell(1, "Долг").value, cell(1, "Долг").numFmt, cell(2, "Долг").numFmt]).toEqual([1250000, "#,##0", "#,##0.00"]);
    expect([cell(1, "Код").value, cell(1, "Телефон").value]).toEqual(["007", "+998901234567"]);
    expect([cell(2, "Код").value, cell(2, "Телефон").value]).toEqual([null, null]);
    expect(cell(1, "Вес (кг)").numFmt).toBe("#,##0.000");
    expect(h.files[0].name).toBe("файл.xlsx");
  });

  it("дата — датой, как напечатана: иначе 01.12 встаёт раньше 02.11", async () => {
    await exportToExcel([
      { Дата: "02.11.2026", Когда: "2026-12-24 21:40", Чужое: "31.02.2026", Слово: "к 24.12.2026" },
    ], "файл");
    const { cell } = table((await opened()).worksheets[0]);
    expect((cell(1, "Дата").value as Date).toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect((cell(1, "Когда").value as Date).toISOString()).toBe("2026-12-24T21:40:00.000Z");
    expect([cell(1, "Дата").numFmt, cell(1, "Когда").numFmt]).toEqual(["dd.mm.yyyy", "dd.mm.yyyy hh:mm"]);
    // Чего в календаре нет и что не дата — остаётся как есть.
    expect([cell(1, "Чужое").value, cell(1, "Слово").value]).toEqual(["31.02.2026", "к 24.12.2026"]);
  });

  it("колонка, которой нет в первой строке, не пропадает", async () => {
    await exportToExcel([{ Товар: "Сахар" }, { Товар: "Соль", Примечание: "мокрая" }], "файл");
    const { heads, cell } = table((await opened()).worksheets[0]);
    expect(heads).toEqual(["Товар", "Примечание"]);
    expect(cell(2, "Примечание").value).toBe("мокрая");
  });

  it("«ИТОГО» — формулой по видимым строкам, фильтр до него не достаёт", async () => {
    await exportToExcel([{ Магазин: "А", Долг: 100 }, { Магазин: "Б", Долг: 50.5 }], "файл");
    const ws = (await opened()).worksheets[0];
    const { cell, last } = table(ws);
    expect(last).toBe(3);
    expect(cell(3, "Магазин").value).toBe("ИТОГО");
    expect(cell(3, "Долг").value).toEqual({ formula: "SUBTOTAL(109,B5:B6)", result: 150.5 });
    expect(ws.autoFilter).toBe("A4:B6");
    expect(ws.views[0]).toMatchObject({ state: "frozen", ySplit: 4 });
  });

  it("штуки с килограммами не складываются, одни штуки — складываются", async () => {
    await exportToExcel([{ Товар: "Кола", "Ед.": "шт", Остаток: 200, Стоимость: 10 }, { Товар: "Сахар", "Ед.": "кг", Остаток: 85.5, Стоимость: 5 }], "а");
    let t = table((await opened()).worksheets[0]);
    expect(t.cell(3, "Остаток").value, "285,5 чего?").toBeNull();
    expect(t.cell(3, "Стоимость").value).toMatchObject({ result: 15 });
    await exportToExcel([{ Товар: "Кола", "Ед.": "шт", Остаток: 200 }, { Товар: "Фанта", "Ед.": "шт", Остаток: 5 }], "б");
    t = table((await opened()).worksheets[0]);
    expect(t.cell(3, "Остаток").value).toMatchObject({ result: 205 });
  });

  it("складывать нечего — пустой строки «ИТОГО» нет; названное выгрузкой складывается", async () => {
    await exportToExcel([{ Товар: "Кола", Цена: 7000 }], "а");
    expect(table((await opened()).worksheets[0]).last).toBe(1);
    await exportToExcel([{ Сотрудник: "Азиз", Начислено: 5, Остаток: 3 }], "б", "Лист", undefined, { sum: ["Начислено"] });
    const t = table((await opened()).worksheets[0]);
    expect(t.cell(2, "Начислено").value).toMatchObject({ result: 5 });
    expect(t.cell(2, "Остаток").value, "не названо — не складывается").toBeNull();
    // Слова вместо чисел: «12/15» давали итог 0.
    await exportToExcel([{ Агент: "Азиз", Визиты: "12/15" }], "в");
    expect(table((await opened()).worksheets[0]).last).toBe(1);
  });

  it("отменённые стоят в таблице, но не в итоге — и об этом сказано", async () => {
    const rows = [{ "Заказ №": "1", Статус: "Доставлен", Итого: 100 }, { "Заказ №": "2", Статус: "Отменён", Итого: 900 }];
    const apart = { row: (r: Record<string, unknown>) => r["Статус"] === "Отменён", label: "ИТОГО без отменённых" };
    await exportToExcel(rows, "а", "Заказы", undefined, { apart });
    let t = table((await opened()).worksheets[0]);
    expect([t.cell(3, "Заказ №").value, t.cell(3, "Итого").value]).toEqual(["ИТОГО без отменённых", 100]);
    // Отменённых нет — обычный итог, и он следует за фильтром.
    await exportToExcel(rows.slice(0, 1), "б", "Заказы", undefined, { apart });
    t = table((await opened()).worksheets[0]);
    expect([t.cell(2, "Заказ №").value, t.cell(2, "Итого").value]).toEqual(["ИТОГО", { formula: "SUBTOTAL(109,C5:C5)", result: 100 }]);
  });

  it("несколько листов: пустой говорит, что записей нет; имя листа Excel примет", async () => {
    await exportSheets([
      { name: "На руках", data: [{ who: "Азиз", sum: 5 }], columns: [{ key: "who", header: "Кто", width: 26 }, { key: "sum", header: "Сумма" }] },
      { name: "Недостачи: [всего] / за месяц и ещё очень длинно", data: [], columns: [{ key: "who", header: "Кто" }] },
    ], "контроль");
    const wb = await opened();
    expect(wb.worksheets).toHaveLength(2);
    expect(wb.worksheets[0].getColumn(1).width).toBe(26);
    expect(wb.worksheets[1].name).toMatch(/^Недостачи всего за месяц/);
    expect(wb.worksheets[1].name.length).toBeLessThanOrEqual(31);
    expect([wb.worksheets[1].getCell("A4").value, wb.worksheets[1].getCell("A5").value]).toEqual(["Кто", "Записей нет"]);
  });

  it("ни одной строки — слова, а не файл с одной шапкой", async () => {
    await saveBook([{ name: "А", rows: [] }, { name: "Б", rows: [] }], "пусто");
    expect(h.files).toHaveLength(0);
    expect(vi.mocked(notify.info).mock.calls[0][0]).toMatch(/нет данных/i);
  });
});

describe("«Сводка» отчётов", () => {
  const data = {
    from: "2026-12-01", to: "2026-12-24", prevFrom: "2026-11-07", prevTo: "2026-11-30", days: 24,
    totals: { revenue: 8460000, orders: 4, avgOrder: 2115000 }, previous: { revenue: 6210000, orders: 0, avgOrder: null },
    debt: { total: 352600000.5, shopCount: 12, top: Array.from({ length: 12 }, (_, i) => ({ name: `Магазин ${i + 1}`, debt: 1000 - i })) },
    summary: { totalAgents: 5, activeNow: 2, visitsToday: 7 },
    byShop: [{ shopName: "Рахмат", revenue: "8460000.00", orderCount: "4" }],
    topProducts: [{ productName: "Сахар", productCode: "S-1", unit: "kg", totalQty: "2.500", totalRevenue: "600.00" }],
    byPayment: [{ paymentMethod: "cash", revenue: "800.00", orderCount: 2, grossMarginPct: "26.44" }],
    agents: [
      { agentId: 1, agentName: "Азиз", orders: 2, avgOrderValue: 400, revenue: 800, prevRevenue: 1000 },
      { agentId: 2, agentName: null, orders: 1, avgOrderValue: 5, revenue: 5, prevRevenue: null },
    ],
    notes: { shops: "", products: " (01.12.2026 — 10.12.2026)", payments: "" },
  };

  it("раздел — свой лист, деньги — числами, прошлое и изменение — своими колонками", async () => {
    await saveBook(snapshotSheets(data), "summary");
    const wb = await opened();
    expect(wb.worksheets.map(s => s.name)).toEqual(["Сводка", "Магазины", "Товары", "Способы оплаты", "Агенты", "Должники"]);
    const was = "Было 07.11.2026 — 30.11.2026";
    const main = table(wb.worksheets[0]);
    expect(main.heads).toEqual(["Показатель", "Значение", was, "Изменение, %"]);
    expect([main.cell(1, "Значение").value, main.cell(1, was).value, main.cell(1, "Изменение, %").value]).toEqual([8460000, 6210000, 36.2]);
    expect([main.cell(2, was).value, main.cell(2, "Изменение, %").value], "от нуля процента нет").toEqual([0, null]);
    expect([main.cell(3, "Значение").value, main.cell(3, was).value]).toEqual([2115000, null]);
    expect([main.cell(4, "Показатель").value, main.cell(4, "Значение").value]).toEqual(["Долг магазинов, на сейчас", 352600000.5]);
    expect(main.last, "сводке итог не нужен").toBe(8);

    expect(table(wb.worksheets[1]).cell(1, "Выручка").value).toBe(8460000);
    const goods = table(wb.worksheets[2]);
    expect([goods.cell(1, "Продано").value, goods.cell(1, "Ед.").value]).toEqual([2.5, "кг"]);
    expect(wb.worksheets[2].getCell("A1").value).toBe("Топ товаров (01.12.2026 — 10.12.2026)");
    expect(table(wb.worksheets[3]).cell(1, "Маржа, %").value).toBe(26.4);
    const agents = table(wb.worksheets[4]);
    expect([agents.cell(1, "Изменение, %").value, agents.cell(2, was).value, agents.cell(2, "Агент").value]).toEqual([-20, null, "Агент #2"]);
    expect(agents.cell(3, "Выручка").value).toMatchObject({ result: 805 });
    expect(table(wb.worksheets[5]).last, "десять строк и итог").toBe(11);
    expect(wb.worksheets[5].getCell("A1").value).toBe("Больше всех должны — 10 из 12");
  });

  it("чего нет на экране, того нет и в файле", () => {
    expect(snapshotSheets({ ...data, totals: undefined, debt: undefined, summary: undefined, byShop: [], topProducts: undefined, byPayment: [], agents: [] })).toEqual([]);
  });
});
