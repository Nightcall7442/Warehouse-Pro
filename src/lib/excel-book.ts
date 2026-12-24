import { notify } from "@/lib/toast";
import { loadExcelJs } from "@/lib/excel-library";
import { bizDateText } from "@/lib/business-time";
import { tt } from "@/i18n";
import { cssVar } from "@/lib/css-var";
import { readableInk } from "@/lib/contrast";
import { errorText } from "@/lib/error-text";
import { saveXlsx } from "@/lib/save-file";

/*
  Книга Excel — одна на все выгрузки.

  Их было две, с одинаковым именем и разным устройством: у одной — заголовок,
  фильтр и «ИТОГО», у другой — голая шапка цветом, которого нет ни у одного
  арендатора, и числа без разрядов. Файл уходит к бухгалтеру и партнёрам, и
  таблица в нём должна быть такой, с которой можно работать: числа — числа,
  даты — даты, шапка на месте, итог считает то, что складывается.
*/

export type Cell = string | number | null | undefined;
export type Row = Record<string, Cell>;

export interface BookSheet {
  /** Имя листа. */
  name: string;
  /** Строка над таблицей; без неё — «Отчёт: имя листа». */
  title?: string;
  rows: Row[];
  /** Колонки по порядку; без списка — ключи строк. Нужен листу, в котором строк нет. */
  headers?: readonly string[];
  widths?: Readonly<Record<string, number>>;
  /** Что складывать в «ИТОГО». Не сказано — по названию колонки; пустой список — строки итога нет. */
  sum?: readonly string[];
  /** Строки, которые стоят в таблице, но в итог не идут (отменённые заказы), и как тогда назвать итог. */
  apart?: { row: (r: Row) => boolean; label: string };
}

/** Цвет арендатора: шапка файла — того же цвета, что программа на экране. ExcelJS переменных темы не понимает. */
export function brandHex(): string {
  const hex = cssVar("--color-primary", "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#5b6d8a";
}
export const argb = (hex: string) => "FF" + hex.replace("#", "").toUpperCase();

/*
  Цвет клетки состояния. Ключи — то, что человек читает в файле.

  Раньше ключами были коды из базы («delivered», «low»), потому что и в
  клетках стояли коды. Теперь в клетках слова, и красить надо по ним.
*/
const STATUS_COLORS: Record<string, string> = {
  "новый":        "C7D2FE",
  "в обработке":  "FDE68A",
  "отгружен":     "DDD6FE",
  "ожидает":      "FED7AA",
  "доставлен":    "A7F3D0",
  "отменён":      "FECACA",
  "возвращён":    "FECACA",
  "работает":     "A7F3D0",
  "не работает":  "FECACA",
  "приостановлен":"FED7AA",
  "разгружается": "BAE6FD",
  "принят":       "A7F3D0",
  "мало":         "FECACA",
  "достаточно":   "A7F3D0",
  // Виды движения склада — колонка «Вид».
  "приход":       "A7F3D0",
  "расход":       "FECACA",
  "правка":       "FDE68A",
};
const STATUS_COLS = new Set(["Статус", "Запас", "Вид"]);

/*
  Колонки, которые складываются в «ИТОГО», если выгрузка не назвала свои.

  Только величины, у которых сумма имеет смысл. Цена за единицу, порог, вес,
  «дней до конца» сюда не входят намеренно: сумма цен по складу не значит
  ничего, а строка «ИТОГО» с таким числом хуже пустой — её прочитают. По той
  же причине нет «Себестоимости»: на складе это цена за штуку. Где это деньги
  за проданное, выгрузка говорит об этом сама (sum).
*/
const MONEY_COLS = [
  "Сумма", "Скидка", "Итого", "Выручка", "Долг", "Стоимость",
  "До скидки", "Продажи", "Возвраты", "Чистыми",
  "Стоимость (себест.)", "Стоимость (розн.)", "Себестоимость всего",
  "Топливо", "Платные дороги", "Прочее", "Расходы всего",
  // Возрастные корзины долга (lib/debtors-export.ts).
  "до 7 дней", "8–30 дней", "31–60 дней", "больше 60", "Не привязано к заказу",
  "Визиты", "Заказы",
];
/** Количества складываются, только пока единица одна: 200 шт и 85,5 кг — не 285,5. */
const QTY_COLS = ["Остаток", "Резерв", "Доступно", "Всего", "Количество", "Заказать"];
const UNIT_COLS = ["Единица", "Ед.", "Ед"];

function summed(headers: readonly string[], rows: readonly Row[]): string[] {
  const unit = headers.find(h => UNIT_COLS.includes(h));
  const oneUnit = !unit || new Set(rows.map(r => r[unit] ?? "")).size <= 1;
  return headers.filter(h => MONEY_COLS.includes(h) || (oneUnit && QTY_COLS.includes(h)));
}

/**
 * Числовой формат клетки. У веса третий знак решает (0,125 кг и 0,13 кг —
 * разный товар), а «продажи в день» с одним знаком — чтобы 0,4 не стало нулём.
 * Целое показывается целым: «10», а не «10,00».
 */
const COLUMN_NUM_FMT: Record<string, string> = { "Вес (кг)": "#,##0.000", "Продажи/день": "#,##0.0" };
const numFmt = (header: string, value: number) => COLUMN_NUM_FMT[header] ?? (Number.isInteger(value) ? "#,##0" : "#,##0.00");

/**
 * Дата, пришедшая словами («14.08.2026», «2026-08-14 10:20»), — датой.
 *
 * Текстом её Excel сортирует по буквам: 01.12 вставало раньше 02.11, и заказы
 * за два месяца перемешивались. Время в файле — ташкентское, как напечатано:
 * ExcelJS пишет в клетку UTC, поэтому дата собирается в UTC.
 */
const DATE = /^(?:(\d{2})\.(\d{2})\.(\d{4})|(\d{4})-(\d{2})-(\d{2}))(?:,?[ T](\d{2}):(\d{2}))?$/;
function asDate(text: string): { value: Date; format: string } | null {
  const m = DATE.exec(text);
  if (!m) return null;
  const [year, month, day] = m[3] ? [m[3], m[2], m[1]] : [m[4], m[5], m[6]];
  const value = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(m[7] ?? 0), Number(m[8] ?? 0)));
  if (value.getUTCDate() !== Number(day) || value.getUTCMonth() !== Number(month) - 1) return null;
  return { value, format: m[7] ? "dd.mm.yyyy hh:mm" : "dd.mm.yyyy" };
}

/** Имя листа: Excel не открывает книгу, где в нём есть : \ / ? * [ ] или больше 31 знака. */
const sheetName = (name: string) => name.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31).trim() || "Данные";

const HEADER_ROW = 4;
const WIDEST = 42;

export async function saveBook(sheets: readonly BookSheet[], filename: string): Promise<void> {
  // Пустой набор — это отказ, а не успех: нажали, файла нет, объяснения нет —
  // отличить это от сломанной кнопки человек не может. Слова здесь, а не у
  // вызывающих: выгрузку зовут из двух десятков мест.
  if (!sheets.some(s => s.rows.length > 0)) {
    notify.info(tt("Нет данных для выгрузки", "Yuklab olish uchun ma'lumot yo'q"));
    return;
  }

  // Библиотека (~900 КБ) грузится по нажатию, а не вместе со страницей.
  const ExcelJS = await loadExcelJs();

  // Отказ сборки называется словами, а не уходит в консоль отклонённым обещанием.
  try {
    const wb = new ExcelJS.Workbook();
    wb.created = new Date();
    const brand = brandHex();
    const head = { fill: argb(brand), ink: argb(readableInk(brand)) };
    const line = { style: "thin" as const, color: { argb: "FFCBD5E1" } };
    const box = { top: line, bottom: line, left: line, right: line };
    const solid = (color: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: color } });
    const made = `${tt("Сформирован", "Tuzilgan")}: ${bizDateText(Date.now(), tt("ru-RU", "uz-Latn-UZ"), { day: "2-digit", month: "long", year: "numeric" })}`;

    for (const s of sheets) {
      const ws = wb.addWorksheet(sheetName(s.name));
      // Ключи всех строк, а не первой: колонка, которой в первой строке нет, пропадала молча.
      const headers = s.headers ? [...s.headers] : [...new Set(s.rows.flatMap(r => Object.keys(r)))];
      const { rows } = s;

      // Без слияния клеток: у узкой таблицы длинный заголовок обрезался её шириной.
      ws.addRow([s.title ?? `${tt("Отчёт", "Hisobot")}: ${s.name}`]);
      ws.getCell(1, 1).font = { bold: true, size: 13, color: { argb: "FF1E293B" } };
      ws.addRow([made]);
      ws.getCell(2, 1).font = { size: 10, color: { argb: "FF64748B" } };
      ws.addRow([]);

      const headRow = ws.addRow(headers);
      headRow.height = 24;
      headRow.eachCell(cell => {
        cell.font = { bold: true, size: 11, color: { argb: head.ink } };
        cell.fill = solid(head.fill);
        cell.border = box;
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      });

      const widest = headers.map(h => s.widths?.[h] ?? h.length + 3);
      rows.forEach((r, i) => {
        const row = ws.addRow(headers.map(h => {
          const v = r[h];
          return v === "" || v === undefined ? null : typeof v === "string" ? asDate(v)?.value ?? v : v;
        }));
        row.eachCell({ includeEmpty: true }, (cell, n) => {
          const header = headers[n - 1], v = r[header];
          const status = STATUS_COLS.has(header) ? STATUS_COLORS[String(v ?? "").toLowerCase()] : undefined;
          cell.fill = solid(status ? `FF${status}` : i % 2 === 0 ? "FFF8FAFC" : "FFFFFFFF");
          cell.border = box;
          // Формат — по ТИПУ значения, а не по названию колонки: стоило назвать её иначе, и разряды пропадали.
          if (typeof v === "number") {
            cell.numFmt = numFmt(header, v);
            cell.alignment = { horizontal: "right", vertical: "middle" };
          } else {
            const date = typeof v === "string" ? asDate(v) : null;
            if (date) cell.numFmt = date.format;
            cell.alignment = { vertical: "middle", horizontal: date ? "center" : undefined, wrapText: String(v ?? "").length > (s.widths?.[header] ?? WIDEST) };
          }
          const shown = typeof v === "number" ? v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) : String(v ?? "");
          if (!s.widths?.[header]) widest[n - 1] = Math.max(widest[n - 1], shown.length + 3);
        });
      });
      if (rows.length === 0) ws.addRow([tt("Записей нет", "Yozuvlar yo'q")]);

      /*
        «ИТОГО» — формулой ПРОМЕЖУТОЧНЫЕ.ИТОГИ: отфильтровали в Excel одного
        агента — итог пересчитался по нему. Если часть строк в сумму не идёт,
        пишется готовое число, и об этом сказано в подписи.
      */
      const first = HEADER_ROW + 1, last = HEADER_ROW + rows.length;
      const sum = (s.sum ?? summed(headers, rows)).filter(h => headers.indexOf(h) > 0 && rows.some(r => typeof r[h] === "number"));
      const counted = s.apart ? rows.filter(r => !s.apart!.row(r)) : rows;
      if (sum.length > 0) {
        const total = ws.addRow(headers.map(() => null));
        total.eachCell({ includeEmpty: true }, (cell, n) => {
          const header = headers[n - 1];
          cell.font = { bold: true, size: 11 };
          cell.fill = solid("FFE8ECF3");
          cell.border = { ...box, top: { style: "medium", color: { argb: head.fill } } };
          if (n === 1) cell.value = counted.length < rows.length ? s.apart!.label : tt("ИТОГО", "JAMI");
          if (!sum.includes(header)) return;
          const value = Number(counted.reduce((acc, r) => acc + (typeof r[header] === "number" ? r[header] : 0), 0).toFixed(2));
          const col = ws.getColumn(n).letter;
          cell.value = counted.length < rows.length ? value : { formula: `SUBTOTAL(109,${col}${first}:${col}${last})`, result: value };
          cell.numFmt = numFmt(header, value);
          cell.alignment = { horizontal: "right", vertical: "middle" };
        });
      }

      /*
        Лист, в котором можно работать: шапка не уезжает и повторяется на каждой
        печатной странице, фильтр стоит на строках данных — итог сортировка не
        трогает.
      */
      ws.views = [{ state: "frozen", ySplit: HEADER_ROW }];
      if (rows.length > 0) ws.autoFilter = { from: { row: HEADER_ROW, column: 1 }, to: { row: last, column: headers.length } };
      ws.pageSetup = {
        orientation: headers.length > 6 ? "landscape" : "portrait",
        fitToPage: true, fitToWidth: 1, fitToHeight: 0,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 },
        printTitlesRow: `${HEADER_ROW}:${HEADER_ROW}`,
      };
      headers.forEach((h, i) => { ws.getColumn(i + 1).width = s.widths?.[h] ?? Math.min(Math.max(widest[i], 6), WIDEST); });
    }

    saveXlsx(await wb.xlsx.writeBuffer(), `${filename}.xlsx`);
  } catch (e) {
    notify.error(errorText(e, tt("Не удалось собрать файл выгрузки", "Eksport faylini yig'ib bo'lmadi")));
  }
}
