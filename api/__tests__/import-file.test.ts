/**
 * Загрузка из файла: что программа увидит в чужой таблице.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Жирная буква в названии — и товар назывался «[object Object]»; то же со
 *     ссылкой, а дата в столбце кода становилась «Mon May 04 2026…».
 *   · CSV из русского Excel (Windows-1251) читался кракозябрами, перенос строки
 *     внутри кавычек рвал строку надвое.
 *   · Заголовки искались только в первой строке первого листа, а файл без
 *     «Названия» принимался — и каждая строка молча отбрасывалась.
 *   · «.xls» предлагался к загрузке, а прочесть его было нечем.
 *   · «Цена» справа от «Цены продажи» побеждала её, «Цена, $» читалась сумами.
 */
import { describe, expect, it } from "vitest";
import { matchColumns, headingScore, importUnit, type ImportType } from "../lib/import-columns";
import { cellText, isBroken, readTable } from "../lib/import-file";
import { parseImportNumber } from "../lib/import-number";
import { bytes, cp1251, csv, xlsx } from "./helpers/sheets";

const read = (base64: string, type: ImportType = "products") => readTable(base64, h => headingScore(h, type));
const texts = async (base64: string, type?: ImportType) => {
  const t = await read(base64, type);
  return t.rows.map(r => [r.no, ...r.cells.map(cellText)]);
};

describe("ячейка Excel", () => {
  it("богатый текст, ссылка, формула и дата — словами, а не «[object Object]»", async () => {
    const [row] = await texts(await xlsx({ Прайс: [
      ["Название", "Описание", "Цена", "Код"],
      [{ richText: [{ text: "Хлеб ", font: { bold: true } }, { text: "белый" }] }, { text: "сайт", hyperlink: "https://a.uz" }, { formula: "2*1500", result: 3000 }, new Date(Date.UTC(2026, 4, 12))],
    ] }));
    expect(row).toEqual([2, "Хлеб белый", "сайт", "3000", "12.05.2026"]);
  });

  it("«#Н/Д» и непосчитанная формула — не пустое место, а сломанная ячейка", async () => {
    const t = await read(await xlsx({ Прайс: [["Название", "Цена", "Вес"], ["Хлеб", { formula: "VLOOKUP(1,A1,2)", result: { error: "#N/A" } }, { formula: "B2*2" }]] }));
    expect(t.rows[0].cells.slice(1).map(isBroken)).toEqual([true, true]);
  });

  it("номер строки — тот, что слева в Excel, даже когда между строками пусто", async () => {
    expect(await texts(await xlsx({ Прайс: [["Название"], ["Хлеб"], [], [], ["Молоко"]] }))).toEqual([[2, "Хлеб"], [5, "Молоко"]]);
    expect(await texts(csv(["Название;Цена", "Хлеб;1", "", ";", "Молоко;2"]))).toEqual([[2, "Хлеб", "1"], [5, "Молоко", "2"]]);
  });
});

describe("где в файле таблица", () => {
  it("над заголовками — шапка прайса, на первом листе — титул", async () => {
    const t = await read(await xlsx({
      Титул: [["ООО «Бахт»"], ["Прайс на 01.12"]],
      Прайс: [["Прайс-лист"], [], ["№", "Наименование", "Ед. изм.", "Цена, сум"], [1, "Хлеб", "шт", 3000]],
    }));
    expect(t.headers).toEqual(["№", "Наименование", "Ед. изм.", "Цена, сум"]);
    expect(t.rows).toEqual([{ no: 4, cells: [1, "Хлеб", "шт", 3000] }]);
  });

  it("скрытый лист не читается, пока есть видимые", async () => {
    expect(await texts(await xlsx({ Скрытый: [["Название", "Цена", "Код"], ["Старое", 1, "X"]], Прайс: [["Название"], ["Новое"]] }))).toEqual([[2, "Новое"]]);
  });

  it("нет столбца «Название» — отказ сразу, а не ноль загруженных строк", async () => {
    await expect(read(csv(["Цена;Остаток", "100;5"]))).rejects.toThrow("В файле нет столбца «Название»");
  });
});

describe("CSV, каким его сохраняют люди", () => {
  it("Windows-1251, через «;», с кавычками и переносом внутри ячейки", async () => {
    const file = bytes(cp1251('Название;Описание\r\n"Хлеб ""Бородинский""";"первый; сорт\r\nсвежий"\r\nТруба 1";ё\r\n'));
    expect(await texts(file)).toEqual([[2, 'Хлеб "Бородинский"', "первый; сорт свежий"], [3, 'Труба 1"', "ё"]]);
  });

  it("UTF-16 из «Текст Юникод», табуляция; строка «sep=;»", async () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Название\tЦена\r\nХлеб\t3000\r\n", "utf16le")]);
    expect(await texts(bytes(utf16))).toEqual([[2, "Хлеб", "3000"]]);
    expect(await texts(csv(["sep=;", "Название;Цена", "Хлеб;3000"]))).toEqual([[2, "Хлеб", "3000"]]);
  });

  it("запятая в названии не принимается за разделитель", async () => {
    expect(await texts(csv(["Название;Цена", "Сок, 1 л, яблоко, груша;9000"]))).toEqual([[2, "Сок, 1 л, яблоко, груша", "9000"]]);
  });
});

describe("файл, который прочесть нельзя, называет причину", () => {
  it.each([
    ["старый .xls", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), "старый формат .xls"],
    ["веб-страница под именем .xls", Buffer.from("<html><table><tr><td>Название</td></tr></table></html>"), "веб-страница под видом Excel"],
    ["картинка", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]), "не похож на таблицу"],
    ["обрубок xlsx", Buffer.from("PK not really"), "Файл повреждён"],
    ["пустой", Buffer.alloc(0), "Файл пуст"],
    ["одни пробелы", Buffer.from("\r\n  \r\n"), "Файл пуст"],
  ])("%s", async (_, raw, why) => {
    await expect(read(bytes(raw))).rejects.toThrow(why);
  });
});

describe("столбцы", () => {
  const found = (headers: string[], type: ImportType = "products") => Object.fromEntries(matchColumns(headers, type).columns.map(c => [c.field, c.title]));

  it("подписанный как в шаблоне важнее похожего, где бы тот ни стоял", () => {
    const { columns, ignored } = matchColumns(["Цена", "Название", "Цена продажи (сум)", "Наименование"], "products");
    expect(columns.map(c => [c.field, c.title])).toEqual([["name", "Название"], ["unitPrice", "Цена продажи (сум)"]]);
    expect(ignored).toEqual(["Цена", "Наименование"]);
  });

  it("цена в долларах — не сумы: столбец назван неузнанным", () => {
    expect(matchColumns(["Название", "Цена, $", "Себестоимость (USD)"], "products").ignored).toEqual(["Цена, $", "Себестоимость (USD)"]);
  });

  it("заголовки 1С и узбекские — обеими азбуками", () => {
    expect(found(["Номенклатура", "Артикул", "Ед.изм", "Остаток", "Закупочная цена", "photoUrl"]))
      .toEqual({ name: "Номенклатура", code: "Артикул", unit: "Ед.изм", initialStock: "Остаток", costPrice: "Закупочная цена", photoUrl: "photoUrl" });
    expect(found(["Mahsulot nomi", "Narxi", "O‘lchov birligi", "Qoldiq"])).toEqual({ name: "Mahsulot nomi", unitPrice: "Narxi", unit: "O‘lchov birligi", initialStock: "Qoldiq" });
    expect(found(["Дўкон номи", "Телефон рақами", "Қарзи", "Манзил"], "shops")).toEqual({ name: "Дўкон номи", phone: "Телефон рақами", debt: "Қарзи", address: "Манзил" });
  });
});

describe("единицы", () => {
  it.each([["шт.", "pcs"], ["Дона", "pcs"], ["", "pcs"], ["кг", "kg"], ["Литр", "l"], ["кор.", "box"], ["пачка", "pack"], ["qadoq", "pack"], ["пог. м", "m"], ["блок", "block"]])("«%s» → %s", (word, unit) => {
    expect(importUnit(word)).toEqual({ unit });
  });
  it("мешок и бутылка считаются штуками, и об этом известно; тонна, грамм и дюжина — нет", () => {
    expect(importUnit("Мешок")).toEqual({ unit: "pcs", instead: "Мешок" });
    for (const word of ["т", "гр", "дюжина", "мл"]) expect(importUnit(word), word).toBeNull();
  });
});

describe("число по смыслу столбца", () => {
  it("«150.000» в цене — сто пятьдесят тысяч, «1.250» в весе — кило с четвертью", () => {
    expect(parseImportNumber("150.000", "money")).toBe(150_000);
    expect(parseImportNumber("150,000", "money")).toBe(150_000);
    expect(parseImportNumber("0.500", "money")).toBe(0.5);
    expect(parseImportNumber("12000.50", "money")).toBe(12_000.5);
    expect(parseImportNumber("1.250", "decimal")).toBe(1.25);
    expect(parseImportNumber("1,250", "decimal")).toBe(1.25);
  });
});
