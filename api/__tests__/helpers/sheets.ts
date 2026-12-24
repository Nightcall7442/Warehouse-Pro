/** Файлы для проверок загрузки: те, что приносят люди, а не те, что удобно разбирать. */
import ExcelJS from "exceljs";

const b64 = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("base64");

/** Текст в кодировке, в которой CSV сохраняет Excel с русской настройкой. */
export function cp1251(text: string): Buffer {
  const own: Record<string, number> = { "Ё": 0xa8, "ё": 0xb8, "«": 0xab, "»": 0xbb, "—": 0x97, "№": 0xb9 };
  return Buffer.from([...text].map(ch => {
    const code = ch.charCodeAt(0);
    return code < 0x80 ? code : own[ch] ?? (code >= 0x410 && code <= 0x44f ? code - 0x410 + 0xc0 : 0x3f);
  }));
}

export const csv = (lines: string[] | string) => b64(Buffer.from(typeof lines === "string" ? lines : lines.join("\r\n"), "utf-8"));
export const bytes = (raw: Buffer) => b64(raw);

/** Книга из листов: имя → строки. «Скрытый» в имени прячет лист. */
export async function xlsx(sheets: Record<string, unknown[][]>): Promise<string> {
  const book = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = book.addWorksheet(name, name.startsWith("Скрытый") ? { state: "hidden" } : undefined);
    // Пустая строка остаётся пустой: по ней и сбивались номера.
    rows.forEach((row, i) => { if (row.length > 0) sheet.getRow(i + 1).values = row as never; });
  }
  return b64(new Uint8Array(await book.xlsx.writeBuffer() as ArrayBuffer));
}

/** Шаблон, каким его отдаёт программа, — книгой. */
export async function open(base64: string): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(base64, "base64") as unknown as ArrayBuffer);
  return book;
}
export const save = async (book: ExcelJS.Workbook) => b64(new Uint8Array(await book.xlsx.writeBuffer() as ArrayBuffer));
