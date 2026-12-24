import type { CellValue } from "exceljs";
import { IMPORT_MAX_ROWS } from "@contracts/import-limits";
import { badRequest } from "./errors";
import { zipDeclaredSize } from "./zip-declared-size";

/*
  Файл загрузки → строки таблицы.

  Формат узнаётся по содержимому, а не по расширению: «прайс.xls» на деле
  бывает и старым Excel, и веб-страницей из 1С, и обычным текстом. Excel с
  русской настройкой сохраняет CSV в Windows-1251 и через «;» — такой файл
  читался кракозябрами.

  Таблица ищется сама: первый лист и первая строка — не всегда заголовки. Над
  ними стоит «Прайс-лист на 01.12», а на первом листе — титул.
*/

/** xlsx сверяется со своим оглавлением до распаковки: обещает больше — отказ (zip-бомба, аудит 20.09.2026). */
export const IMPORT_MAX_UNZIPPED = 60 * 1024 * 1024;

/** Ячейка без значения: в ней ошибка Excel («#N/A») или формула, которую никто не посчитал. */
export interface BrokenCell { broken: string }
export type Cell = string | number | boolean | Date | null | BrokenCell;

/** Строка и её номер в файле: по нему человек находит её в Excel. */
export interface FileRow { no: number; cells: Cell[] }
export interface ImportTable {
  headers: string[];
  rows: FileRow[];
  /** Файл разделён «;» — его писал Excel, у которого запятая десятичная. */
  decimalComma: boolean;
}

export const isBroken = (cell: Cell | undefined): cell is BrokenCell =>
  typeof cell === "object" && cell !== null && !(cell instanceof Date);

/**
 * Значение ячейки без обёрток Excel.
 *
 * Жирная буква в названии делает ячейку «богатым текстом», адрес сайта —
 * ссылкой, «=B2*1,2» — формулой. String() от них — «[object Object]», и
 * товары с такими названиями доезжали до каталога.
 */
function plainCell(raw: CellValue | undefined): Cell {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || raw instanceof Date) return raw as Cell;
  const o = raw as { richText?: Array<{ text: string }>; text?: CellValue; error?: string; result?: CellValue; formula?: string; sharedFormula?: string };
  if (Array.isArray(o.richText)) return o.richText.map(r => r.text).join("");
  if (o.error !== undefined) return { broken: String(o.error) };
  if (o.result !== undefined) return plainCell(o.result);
  if (o.formula !== undefined || o.sharedFormula !== undefined) return { broken: `=${o.formula ?? o.sharedFormula}` };
  return plainCell(o.text);
}

/** Что написано в ячейке: одной строкой, без лишних пробелов и переносов. */
export function cellText(cell: Cell | undefined): string {
  if (cell === null || cell === undefined || isBroken(cell)) return "";
  if (cell instanceof Date) {
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(cell.getUTCDate())}.${two(cell.getUTCMonth() + 1)}.${cell.getUTCFullYear()}`;
  }
  return String(cell).replace(/\s+/g, " ").trim();
}

const blank = (cells: Cell[]) => cells.every(c => c === null || c === "");

function decodeText(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}

/** CSV целиком, а не построчно: внутри кавычек живут и разделители, и переносы строк. */
function csvRows(text: string, delimiter: string): FileRow[] {
  const rows: FileRow[] = [];
  let cells: string[] = [], cell = "", quoted = false, no = 0;
  const endCell = () => { cells.push(cell.trim()); cell = ""; };
  const endRow = () => {
    endCell();
    no++;
    if (!blank(cells)) rows.push({ no, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    }
    // Кавычка в середине («Труба 1"») — обычный знак, а не начало поля.
    else if (ch === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (ch === delimiter) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || cells.length > 0) endRow();
  return rows;
}

/** Разделитель заранее не известен: какой из трёх даёт узнаваемые заголовки, тот и верный. */
const DELIMITERS = [";", ",", "\t"];
function textTables(bytes: Buffer): FileRow[][] {
  const text = decodeText(bytes).replace(/^sep=.\r?\n/i, "");
  if (text.includes("\u0000")) throw badRequest("Файл не похож на таблицу: нужен .xlsx или .csv");
  if (/^\s*</.test(text)) throw badRequest("Это веб-страница под видом Excel. Откройте файл в Excel и сохраните как .xlsx");
  return DELIMITERS.map(d => csvRows(text, d));
}

async function excelTables(bytes: Buffer): Promise<FileRow[][]> {
  const declared = zipDeclaredSize(bytes);
  if (declared === null) throw badRequest("Файл повреждён. Откройте его в Excel и сохраните заново как .xlsx");
  if (declared > IMPORT_MAX_UNZIPPED) throw badRequest("Файл слишком большой для импорта: разбейте его на части");
  const ExcelJS = (await import("exceljs")).default;
  const book = new ExcelJS.Workbook();
  try {
    // Картинки, правила и сводки импорту не нужны, а спотыкается exceljs именно на них.
    await book.xlsx.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      { ignoreNodes: ["dataValidations", "conditionalFormatting", "picture", "drawing", "legacyDrawing", "tableParts", "autoFilter", "hyperlinks", "extLst"] },
    );
  } catch {
    throw badRequest("Файл повреждён. Откройте его в Excel и сохраните заново как .xlsx");
  }
  const own = book.worksheets.filter(s => s.state === "visible" && !HELP.has(s.name));
  return (own.length > 0 ? own : book.worksheets).map(sheet => {
    const rows: FileRow[] = [];
    sheet.eachRow((row, no) => {
      // values — с первой ячейки: нулевая у exceljs пустая, а пропуски — дыры в массиве.
      const cells = Array.isArray(row.values) ? Array.from(row.values.slice(1), v => plainCell(v)) : [];
      if (!blank(cells)) rows.push({ no, cells });
    });
    return rows;
  });
}

/** Подсказки в нашем же шаблоне: примеры товаров не должны попасть в каталог. */
export const HELP_SHEETS = { guide: { ru: "Как заполнять", uz: "Qanday to'ldirish" }, example: { ru: "Пример", uz: "Namuna" } };
const HELP = new Set(Object.values(HELP_SHEETS).flatMap(s => [s.ru, s.uz]));

const OLD_EXCEL = Buffer.from([0xd0, 0xcf, 0x11, 0xe0]);

/**
 * Прочитать файл и найти в нём таблицу.
 *
 * score — сколько столбцов узнано в строке; 0 — это не заголовки. Берётся
 * лучшая строка из первых пятнадцати на любом листе, при равенстве — раньше.
 */
export async function readTable(base64: string, score: (headers: string[]) => number): Promise<ImportTable> {
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw badRequest("Файл пуст");
  if (bytes.subarray(0, 4).equals(OLD_EXCEL)) {
    throw badRequest("Это старый формат .xls или файл с паролем. Откройте его в Excel и сохраните как .xlsx без пароля");
  }
  const zipped = bytes.subarray(0, 2).toString("latin1") === "PK";
  const tables = zipped ? await excelTables(bytes) : textTables(bytes);
  if (tables.every(rows => rows.length === 0)) throw badRequest("Файл пуст");

  let best = { score: 0, rows: [] as FileRow[], at: 0 };
  for (const rows of tables) {
    // Заголовки ищутся в начале: ниже пятнадцатой строки это уже товар с названием «Товар».
    for (let at = 0; at < Math.min(rows.length, 15); at++) {
      const found = score(rows[at].cells.map(cellText));
      if (found > best.score) best = { score: found, rows, at };
    }
  }
  if (best.score === 0) throw badRequest("В файле нет столбца «Название». Подпишите столбцы в первой строке, как в шаблоне");

  const rows = best.rows.slice(best.at + 1);
  if (rows.length > IMPORT_MAX_ROWS) throw badRequest(`Слишком много строк: ${rows.length}, предел ${IMPORT_MAX_ROWS}. Разбейте файл на части`);
  return { headers: best.rows[best.at].cells.map(cellText), rows, decimalComma: !zipped && best.rows === tables[DELIMITERS.indexOf(";")] };
}
