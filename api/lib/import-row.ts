import type { UiLang } from "@contracts/error-messages";
import { parseImportNumber, type NumberStyle } from "./import-number";
import { cellText, isBroken, type BrokenCell, type Cell, type FileRow, type ImportTable } from "./import-file";
import { columnLabel, FOREIGN_MONEY, numberKind, type ImportColumn, type ImportType } from "./import-columns";
import { sanitizeString } from "./sanitize";

/*
  Одна строка файла: значения по нашим именам и причина, по которой строка не
  загрузится.

  Причина — первая найденная и словами столбца из шаблона: «Мин. остаток:
  «много» — не число». Раньше её называли именами, которых в файле нет
  («Точка заказа»), а длинное название доходило до базы и возвращалось
  английским «Failed query: insert into…».
*/

/** Одна фраза на двух языках; отвечает тем, на котором у человека интерфейс. */
export type Both = (ru: string, uz: string) => string;
export const bothIn = (lang: UiLang): Both => (ru, uz) => (lang === "uz" ? uz : ru);

export interface OpenSheet {
  type: ImportType;
  lang: UiLang;
  both: Both;
  table: ImportTable;
  columns: ImportColumn[];
}

/** Как читать числа столбца. В файле через «;» запятая — десятичная: его писал Excel с русской настройкой. */
export function numberStyle(sheet: OpenSheet, field: string): NumberStyle {
  const kind = numberKind(sheet.type, field);
  if (kind === "money") return "money";
  return kind === "weight" || sheet.table.decimalComma ? "decimal" : "auto";
}

/** «10,000» в остатке: 1С пишет так десять, а американский Excel — десять тысяч. */
const UNCLEAR = /^[1-9]\d{0,2}[.,]\d{3}$/;

/** «4,78012E+12» — всё, что осталось от штрихкода в CSV. */
const SHORTENED = /^\d+([.,]\d+)?e\+?\d+$/i;
/** Больше пятнадцати цифр Excel числом не хранит: последние уже нули. */
const EXACT = 1e15;
const TOTAL = /^(итого|итог|всего|jami|жами)\s*:?$/i;

export function openRow(row: FileRow, sheet: OpenSheet) {
  const { both, columns } = sheet;
  let reason: string | null = null;
  const fail = (message: string) => { reason ??= message; };
  const title = (field: string) => columnLabel(sheet.type, field, sheet.lang);

  /** Значение столбца; формула без ответа и «#N/A» — ошибка строки, а не пустое место. */
  const cell = (field: string): Exclude<Cell, BrokenCell> => {
    const column = columns.find(c => c.field === field);
    const value = column ? row.cells[column.index] ?? null : null;
    if (!isBroken(value)) return value;
    fail(value.broken.startsWith("=")
      ? both(`${title(field)}: формула не посчитана. Откройте файл в Excel и сохраните`, `${title(field)}: formula hisoblanmagan. Faylni Excelda ochib saqlang`)
      : both(`${title(field)}: в ячейке ошибка ${value.broken}`, `${title(field)}: katakda xato ${value.broken}`));
    return null;
  };

  const fits = (field: string, value: string, max: number) => {
    if (value.length > max) fail(both(`${title(field)} — не длиннее ${max} символов`, `${title(field)} — ko'pi bilan ${max} belgi`));
    return value;
  };

  const text = (field: string, max: number) => fits(field, sanitizeString(cellText(cell(field))), max);

  /** Код, штрихкод, телефон: цифры, с которыми Excel обходится как с числом или датой. */
  const code = (field: string, max: number) => {
    const raw = cell(field);
    const value = sanitizeString(cellText(raw));
    const again = both("Сделайте столбец текстовым и впишите заново", "Ustunni matnli qiling va qaytadan yozing");
    if (raw instanceof Date) fail(both(`${title(field)}: Excel превратил значение в дату ${value}. ${again}`, `${title(field)}: Excel qiymatni sanaga aylantirgan: ${value}. ${again}`));
    else if (SHORTENED.test(value) || (typeof raw === "number" && Math.abs(raw) >= EXACT)) {
      fail(both(`${title(field)} «${value}»: Excel сократил число. ${again}`, `${title(field)} «${value}»: Excel raqamni qisqartirgan. ${again}`));
    }
    return fits(field, value, max);
  };

  /** Неотрицательное число: пусто — fallback, неразборчивое — ошибка строки, а не ноль. */
  const amount = (field: string, fallback: number, max: number) => {
    const raw = cell(field);
    const n = parseImportNumber(raw, numberStyle(sheet, field));
    if (n === undefined) return fallback;
    const seen = cellText(raw);
    if (typeof raw === "string" && numberKind(sheet.type, field) === "count" && UNCLEAR.test(seen) && !(sheet.table.decimalComma && seen.includes(","))) {
      const few = parseFloat(seen.replace(",", ".")), many = seen.replace(/[.,]/, "");
      fail(both(`${title(field)}: «${seen}» — ${few} или ${many}? Напишите без запятой и точки`, `${title(field)}: «${seen}» — ${few} yoki ${many}? Vergul va nuqtasiz yozing`));
    } else if (typeof raw === "string" && numberKind(sheet.type, field) === "money" && FOREIGN_MONEY.test(seen)) {
      fail(both(`${title(field)}: «${seen}» — нужна сумма в сумах`, `${title(field)}: «${seen}» — summa so'mda bo'lishi kerak`));
    } else if (n === null) fail(both(`${title(field)}: «${seen}» — не число`, `${title(field)}: «${seen}» — son emas`));
    else if (n < 0) fail(both(`${title(field)}: ${seen} — не может быть меньше нуля`, `${title(field)}: ${seen} — noldan kichik bo'lishi mumkin emas`));
    else if (n > max) fail(both(`${title(field)}: ${seen} — слишком большое число`, `${title(field)}: ${seen} — juda katta son`));
    return n ?? fallback;
  };

  const named = cellText(row.cells[columns.find(c => c.field === "name")?.index ?? -1]);
  return {
    no: row.no,
    /** «Итого» и строка, где по нашим столбцам пусто, — не товар и не ошибка. «Всего» в примечании у товара с названием — не итог. */
    nothing: (named ? TOTAL.test(named) : row.cells.some(c => TOTAL.test(cellText(c))))
      || columns.every(c => !isBroken(row.cells[c.index]) && cellText(row.cells[c.index]) === ""),
    fail, title, cell, text, code, amount,
    reason: () => reason,
  };
}

export type OpenRow = ReturnType<typeof openRow>;

/** «Строка 7: …» — номер тот, что виден слева в Excel. */
export const atRow = (both: Both, no: number, message: string) => both(`Строка ${no}: ${message}`, `${no}-qator: ${message}`);
