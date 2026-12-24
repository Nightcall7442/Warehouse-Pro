/**
 * Загрузка товаров и магазинов из файла — через настоящую ручку и настоящий SQL.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Прежний набор подделывал и drizzle, и базу, и проверял собственную подделку.
 * Мимо него прошло:
 *
 *   · незнакомая единица («т») молча становилась штуками;
 *   · длинное название возвращалось английским «Failed query: insert into…»;
 *   · «Напитки» и «напитки» в одном файле заводили две категории;
 *   · товар без кода забирал номер 000001, и товар с таким кодом из того же
 *     файла терялся как повтор;
 *   · порог дозаказа из настроек организации не действовал — всегда 10;
 *   · строка, споткнувшаяся посередине, оставляла товар без остатка;
 *   · загрузка не попадала в журнал действий;
 *   · предпросмотр не проверял ничего, а число «для импорта» было числом строк.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auditLog, payments, products, settings, shops, stockMovements, users, warehouses, warehouseStock } from "@db/schema";
import { describeMeta } from "@contracts/audit-text";
import { everyTable, memoryDb } from "./helpers/memory-db";
import { csv, open, save, xlsx } from "./helpers/sheets";

let base = memoryDb(everyTable());
/** Что ответит база на вставку товара с таким названием. */
let refusal = new Map<string, Error>();
const plan = vi.hoisted(() => ({ current: 0, limit: null as number | null }));

type Any = Record<string, (...a: never[]) => unknown>;
const withRefusals = (db: Any): Any => new Proxy(db, {
  get(target, key: string) {
    if (key === "transaction") return (fn: (tx: Any) => unknown) => (target.transaction as (f: (tx: Any) => unknown) => unknown)(tx => fn(withRefusals(tx)));
    if (key === "execute") {
      // Отказ приходит на остатке — когда строка товара уже вставлена.
      return async (q: never) => {
        const goods = base.rows(products), last = String(goods[goods.length - 1]?.name ?? "");
        const text = JSON.stringify(q);
        if (refusal.has(last) && text.includes("INSERT INTO warehouse_stock")) throw refusal.get(last)!;
        return target.execute(q);
      };
    }
    return typeof target[key] === "function" ? target[key].bind(target) : target[key];
  },
});
vi.mock("../queries/connection", () => ({ getDb: () => withRefusals(base.db as unknown as Any) }));
vi.mock("../lib/plan-limits", () => ({ checkPlanLimits: async () => ({ allowed: true, ...plan }) }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/redis", () => ({ getRedis: () => null, isRedisAvailable: () => false, subscribeChannel: () => false, publishChannel: () => {}, INSTANCE_ID: "t" }));

const api = async (lang = "ru") => (await import("../import-router")).importRouter.createCaller({
  req: new Request("http://localhost/", { headers: { "x-lang": lang } }), resHeaders: new Headers(), db: base.db,
  user: { id: 7, tenantId: 1, role: "operator", status: "active", name: "Рахимова Шахноза", email: "o@t" },
  tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active", settings: {} },
} as never);
type Kind = "products" | "shops";
const load = async (type: Kind, base64: string, lang?: string) => (await api(lang)).executeImport({ type, base64, filename: "прайс.csv" });
const look = async (type: Kind, base64: string, lang?: string) => (await api(lang)).previewImport({ type, base64, filename: "прайс.csv" });
const goods = () => base.rows(products).map(p => p.name);

beforeEach(() => {
  base = memoryDb(everyTable());
  refusal = new Map();
  Object.assign(plan, { current: 0, limit: null });
  base.put(users, { id: 7, tenantId: 1, name: "Рахимова Шахноза", email: "o@t", passwordHash: "x", role: "operator" });
  base.put(warehouses, { id: 3, tenantId: 1, name: "Основной склад", isDefault: true });
});

describe("товары", () => {
  it("строка файла становится товаром с остатком и движением", async () => {
    const r = await load("products", csv([
      "Код;Штрихкод;Название;Категория;Себестоимость (сум);Цена продажи (сум);Ед. измерения;Вес (кг);Мин. остаток;Остаток на складе;Описание;Фото",
      "TOM-1;4780123456789;Помидоры;Овощи;8 500;12 000,50;кг;;50;100,5;Первый сорт;https://a.uz/tom.jpg",
    ]));
    expect(r).toMatchObject({ success: 1, total: 1, errors: [], skipped: [], notes: [] });
    expect(base.rows(products)[0]).toMatchObject({
      code: "TOM-1", barcode: "4780123456789", name: "Помидоры", category: "Овощи", cost_price: "8500.00", unit_price: "12000.50",
      // Килограмм весит килограмм: пустой вес делал такой товар невесомым в погрузочном листе.
      unit: "kg", unit_weight: "1.000", reorder_point: "50.00", description: "Первый сорт", photo_url: "https://a.uz/tom.jpg", status: "active",
    });
    expect(base.rows(warehouseStock)[0]).toMatchObject({ warehouse_id: 3, current_stock: "100.50", available: "100.50" });
    expect(base.rows(stockMovements)[0]).toMatchObject({ type: "adjustment", quantity: "100.50", reference_type: "import" });
  });

  it("предпросмотр и загрузка считают одинаково, а предпросмотр ничего не пишет", async () => {
    base.put(products, { id: 1, tenantId: 1, code: "A-1", name: "Старый", unitPrice: "1", costPrice: "1" });
    const file = csv(["Код;Название;Цена;Ед.;Наценка", "A-1;Старый;100;шт;5", "A-2;Новый;1 200;шт;5", "A-3;Сахар;100;т;5", ";;500;шт;5", "A-5;Соль;дорого;кг;5", "A-6;Кофе;12 $;шт;5"]);
    const seen = await look("products", file);
    expect(goods()).toEqual(["Старый"]);
    expect(seen).toMatchObject({
      totalRows: 6, ready: 1, ignored: ["Наценка"], errorCount: 4, skippedCount: 1,
      errors: [
        "Строка 4: Ед. измерения: «т» — такой единицы нет. Можно: шт, кг, л, м, ящик, упаковка, блок",
        "Строка 5: нет названия",
        "Строка 6: Цена продажи (сум): «дорого» — не число",
        // Доллары ложились в каталог сумами: кофе по двенадцать сумов.
        "Строка 7: Цена продажи (сум): «12 $» — нужна сумма в сумах",
      ],
      skipped: ["Строка 2: «Старый» — уже есть"],
    });
    expect(seen.columns.map(c => [c.title, c.label])).toEqual([["Код", "Код"], ["Название", "Название"], ["Цена", "Цена продажи (сум)"], ["Ед.", "Ед. измерения"]]);
    // Число показано так, как его поняла программа.
    expect(seen.preview[1]).toEqual({ code: "A-2", name: "Новый", unitPrice: "1200", unit: "шт" });

    const r = await load("products", file);
    expect(r).toMatchObject({ success: seen.ready, errors: seen.errors, skipped: seen.skipped, errorCount: 4, skippedCount: 1 });
    expect(goods()).toEqual(["Старый", "Новый"]);
  });

  it("слишком длинное, слишком большое и испорченное Excel — своими словами, строка за строкой", async () => {
    const r = await load("products", await xlsx({ Прайс: [
      ["Название", "Код", "Штрихкод", "Цена", "Остаток"],
      ["Х".repeat(256), "A", "", 1, 1],
      ["Дорогой", "B", "", 100_000_000, 1],
      ["Минус", "C", "", 1, -5],
      ["Дата", new Date(Date.UTC(2026, 11, 10)), "", 1, 1],
      ["Штрих", "D", "4,78E+12", 1, 1],
      ["Формула", "E", "", { formula: "D1*2" }, 1],
      ["Ошибка", "F", "", { formula: "X", result: { error: "#REF!" } }, 1],
      ["Непонятно", "G", "", 1, "10,000"],
      ["Хлеб", "H", "", 1, 1],
    ] }));
    expect(r.errors).toEqual([
      "Строка 2: Название — не длиннее 255 символов",
      "Строка 3: Цена продажи (сум): 100000000 — слишком большое число",
      "Строка 4: Остаток на складе: -5 — не может быть меньше нуля",
      "Строка 5: Код: Excel превратил значение в дату 10.12.2026. Сделайте столбец текстовым и впишите заново",
      "Строка 6: Штрихкод «4,78E+12»: Excel сократил число. Сделайте столбец текстовым и впишите заново",
      "Строка 7: Цена продажи (сум): формула не посчитана. Откройте файл в Excel и сохраните",
      "Строка 8: Цена продажи (сум): в ячейке ошибка #REF!",
      "Строка 9: Остаток на складе: «10,000» — 10 или 10000? Напишите без запятой и точки",
    ]);
    expect(goods()).toEqual(["Хлеб"]);
  });

  it("в файле через «;» запятая десятичная: «10,000» из 1С — это десять", async () => {
    await load("products", csv(["Название;Остаток;Цена", "Хлеб;10,000;150.000"]));
    expect(base.rows(warehouseStock)[0].current_stock).toBe("10.00");
    expect(base.rows(products)[0].unit_price).toBe("150000.00");
  });

  it("категория пишется одинаково — и принятая раньше, и начатая этим же файлом", async () => {
    base.put(products, { id: 1, tenantId: 1, code: "X", name: "Сок", category: "Напитки", unitPrice: "1", costPrice: "1" });
    await load("products", csv(["Название;Категория", "Чай;напитки", "Хлеб;Выпечка", "Лаваш; ВЫПЕЧКА"]));
    expect(base.rows(products).map(p => p.category)).toEqual(["Напитки", "Напитки", "Выпечка", "Выпечка"]);
  });

  it("коды без пропусков: после самого большого в каталоге и мимо занятых в самом файле", async () => {
    base.put(products, { id: 1, tenantId: 1, code: "000042", name: "Старый", unitPrice: "1", costPrice: "1" });
    // Штрихкод в поле кода не уводит нумерацию в тринадцатизначную.
    base.put(products, { id: 2, tenantId: 1, code: "4780123456789", name: "Штрихкодный", unitPrice: "1", costPrice: "1" });
    const r = await load("products", csv(["Название;Код", "Первый;", "Второй;000043", "Третий;"]));
    expect(r.success).toBe(3);
    expect(base.rows(products).slice(2).map(p => [p.name, p.code])).toEqual([["Первый", "000044"], ["Второй", "000043"], ["Третий", "000045"]]);
  });

  it("повторы: тот же файл ничего не удваивает, повтор внутри файла называет строку", async () => {
    const file = csv(["Название;Код", "Хлеб;", "хлеб ;", "Молоко;M-1", "Кефир;m-1"]);
    const first = await load("products", file);
    expect(first.skipped).toEqual(["Строка 3: «хлеб» повторяет строку 2", "Строка 5: код m-1 уже был в строке 4"]);
    const again = await load("products", file);
    expect(again).toMatchObject({ success: 0, skippedCount: 4, errorCount: 0 });
    expect(goods()).toEqual(["Хлеб", "Молоко"]);
  });

  it("порог дозаказа — из настроек организации, если в файле пусто", async () => {
    base.put(settings, { id: 1, tenantId: 1, defaultReorderPoint: "25" });
    await load("products", csv(["Название;Мин. остаток", "Хлеб;", "Молоко;0"]));
    expect(base.rows(products).map(p => p.reorder_point)).toEqual(["25.00", "0.00"]);
  });

  it("о том, что загрузится иначе, чем написано, сказано до загрузки", async () => {
    const { notes, ready } = await look("products", csv(["Название;Цена;Ед.;Фото", "Мука;;мешок;IMG_01.jpg", "Рис;0;мешок;https://a.uz/r.jpg", "Соль;500;кг;"]));
    expect(ready).toBe(3);
    expect(notes).toEqual([
      expect.stringContaining("Без цены продажи: 2"),
      expect.stringContaining("Единицы «мешок» у нас нет — запишем «шт»: 2"),
      expect.stringContaining("Фото не подхватится: 1"),
    ]);
  });

  it("тёзка под другим кодом назван до загрузки: каталог, набранный руками, удваивался прайсом с артикулами", async () => {
    base.put(products, { id: 1, tenantId: 1, code: "000001", name: "Кола 0,5", unitPrice: "1", costPrice: "1" });
    const seen = await look("products", csv(["Код;Название;Цена", "COL-05;кола  0,5;100", "FAN-05;Фанта 0,5;100"]));
    expect(seen.ready).toBe(2);
    expect(seen.notes).toEqual([expect.stringMatching(/^Товары с таким названием уже есть, но под другим кодом: кола 0,5\. Загрузятся как новые/)]);
    // Без столбца «Код» товар узнаётся по названию — предупреждать не о чем.
    expect(await look("products", csv(["Название;Цена", "Кола 0,5;100"]))).toMatchObject({ ready: 0, skippedCount: 1, notes: [] });
  });

  it("тёзок много — названы первые пять", async () => {
    const names = ["Один", "Два", "Три", "Четыре", "Пять", "Шесть", "Семь"];
    names.forEach((name, i) => base.put(products, { id: i + 1, tenantId: 1, code: String(i), name, unitPrice: "1", costPrice: "1" }));
    const seen = await look("products", csv(["Код;Название;Цена", ...names.map((n, i) => `N-${i};${n};100`)]), "uz");
    expect(seen.notes[0]).toContain("Один, Два, Три, Четыре, Пять va yana 2.");
  });

  it("«всего» в примечании у товара с названием — не строка итогов", async () => {
    await load("products", csv(["Название;Описание", "Хлеб;всего", "Итого;"]));
    expect(goods()).toEqual(["Хлеб"]);
  });

  it("строка «Итого» — не товар и не ошибка", async () => {
    const r = await load("products", csv(["№;Название;Остаток", "1;Хлеб;5", ";;", "Итого:;;5"]));
    expect(r).toMatchObject({ success: 1, errors: [], skipped: [] });
  });

  it("предел тарифа: лишнее названо и до загрузки, и после", async () => {
    Object.assign(plan, { current: 49, limit: 50 });
    const file = csv(["Название", "Первый", "Второй", "Третий"]);
    const seen = await look("products", file);
    expect(seen.ready).toBe(1);
    expect(seen.notes[0]).toMatch(/^Не поместится в тариф: 2\. Предел — 50 товаров/);
    const r = await load("products", file);
    expect(r.success).toBe(1);
    expect(r.notes).toContain(seen.notes[0]);
    expect(goods()).toEqual(["Первый"]);
  });

  it("склада ещё нет — заводится основной", async () => {
    base = memoryDb(everyTable());
    await load("products", csv(["Название;Остаток", "Хлеб;5"]));
    expect(base.rows(warehouses)).toMatchObject([{ name: "Основной склад", is_default: 1 }]);
    expect(base.rows(warehouseStock)).toHaveLength(1);
  });
});

describe("база отказала посреди загрузки", () => {
  const file = csv(["Название;Остаток", "Первый;1", "Второй;2", "Третий;3", "Четвёртый;4"]);

  it("виноватая строка не ложится никак, соседние — полностью", async () => {
    refusal.set("Второй", new Error("Failed query: INSERT INTO warehouse_stock (tenant_id…"));
    const r = await load("products", file);
    expect(r.success).toBe(3);
    expect(r.errors).toEqual([expect.stringMatching(/^Строка 3: «Второй» — Внутренняя ошибка сервера/)]);
    expect(goods()).toEqual(["Первый", "Третий", "Четвёртый"]);
    expect(base.rows(warehouseStock)).toHaveLength(3);
  });

  it("база пропала — остаток файла назван, а не брошен молча", async () => {
    refusal.set("Третий", new Error("Failed query", { cause: Object.assign(new Error("Lost connection"), { code: "PROTOCOL_CONNECTION_LOST" }) }));
    const r = await load("products", file);
    expect(r.success).toBe(2);
    expect(r.errors).toEqual(["Строки с 4 до конца файла не загружены: база не ответила. Загрузите файл ещё раз — уже заведённое не повторится"]);
    refusal.clear();
    expect(await load("products", file)).toMatchObject({ success: 2, skippedCount: 2, errorCount: 0 });
    expect(goods()).toEqual(["Первый", "Второй", "Третий", "Четвёртый"]);
  });
});

describe("магазины", () => {
  it("долг — строкой журнала «долг», а не числом на магазине", async () => {
    const r = await load("shops", csv(["Название;Телефон;Долг", "Барока Market;+998 91 100 00 02;1 200 000,50"]));
    expect(r.success).toBe(1);
    expect(base.rows(shops)[0]).toMatchObject({ name: "Барока Market", debt: "1200000.50", status: "active" });
    expect(base.rows(payments)).toMatchObject([{ shop_id: 1, order_id: null, type: "debt", amount: "1200000.50", created_by: 7 }]);
  });

  it("без названия, с длинным телефоном и с кривым долгом — по строке ошибки, остальные заведены", async () => {
    const r = await load("shops", csv(["Название;Телефон;Долг", ";+998901111111;0", "Два номера;+998901111111, +998902222222;0", "Кривой;;много", "Рахмат;+998903333333;0"]));
    expect(r.errors).toEqual(["Строка 2: нет названия", "Строка 3: Телефон — не длиннее 20 символов", "Строка 4: Долг: «много» — не число"]);
    expect(base.rows(shops).map(s => s.name)).toEqual(["Рахмат"]);
  });
});

describe("«Повторить», пока первая загрузка ещё идёт", () => {
  it("вторая не заводит те же магазины, а говорит подождать; потом повтор всё узнаёт", async () => {
    const file = csv(["Название;Телефон", "Рахмат;+998903333333", "Барока;+998904444444"]);
    const both = await Promise.allSettled([load("shops", file), load("shops", file)]);
    expect(both[0]).toMatchObject({ status: "fulfilled", value: { success: 2 } });
    expect(both[1]).toMatchObject({ status: "rejected", reason: { message: expect.stringMatching(/^Файл ещё загружается/) } });
    expect(base.rows(shops)).toHaveLength(2);
    expect(await load("shops", file)).toMatchObject({ success: 0, skippedCount: 2 });
  });

  it("сорвавшаяся загрузка очередь не держит", async () => {
    await expect(load("shops", csv(["Город", "Хива"]))).rejects.toThrow("Название");
    expect(await load("shops", csv(["Название", "Рахмат"]))).toMatchObject({ success: 1 });
  });
});

describe("журнал и язык", () => {
  it("загрузка видна в журнале: файл, сколько новых, сколько уже было, сколько не вышло", async () => {
    await load("products", csv(["Название;Цена", "Хлеб;1", "хлеб;1", "Соль;дорого"]));
    const [line] = base.rows(auditLog);
    expect(line).toMatchObject({ action: "product.imported", target_type: "product", target_label: "прайс.csv", actor_id: 7 });
    expect(describeMeta(line.meta as never, "ru", "прайс.csv")).toBe("Новых: 1 · Уже было: 1 · Не удалось: 1");
    // Не загрузилось ничего — и записывать нечего.
    await load("products", csv(["Название;Цена", "Хлеб;1"]));
    expect(base.rows(auditLog)).toHaveLength(1);
  });

  it("узбекский файл — узбекский ответ", async () => {
    const r = await load("products", csv(["Mahsulot nomi;Narxi;O'lchov birligi", "Non;qimmat;dona", "Shakar;1000;tonna", "Tuz;500;kg"]), "uz");
    expect(r.errors).toEqual([
      "2-qator: Sotish narxi (so'm): «qimmat» — son emas",
      "3-qator: O'lchov birligi: «tonna» — bunday birlik yo'q. Mumkin: dona, kg, l, m, quti, qadoq, blok",
    ]);
    expect(goods()).toEqual(["Tuz"]);
  });
});

describe("шаблон", () => {
  it.each([["products", "ru"], ["products", "uz"], ["shops", "ru"], ["shops", "uz"]] as const)("%s, %s: первый лист пуст, все столбцы узнаются", async (type, lang) => {
    const { base64, filename } = await (await api(lang)).downloadTemplate({ type });
    expect(filename).toMatch(/\.xlsx$/);
    const book = await open(base64);
    expect(book.worksheets).toHaveLength(3);
    const [blank, guide, example] = book.worksheets;
    expect(blank.rowCount).toBe(1);
    const titles = (blank.getRow(1).values as string[]).slice(1);
    // Про каждый столбец сказано, что в нём писать.
    expect(titles.map((_, i) => guide.getRow(i + 2).getCell(1).value)).toEqual(titles);
    expect(example.rowCount).toBeGreaterThan(3);

    // Пример, перенесённый на первый лист, грузится целиком и без единого замечания.
    for (let i = 2; i <= example.rowCount; i++) blank.getRow(i).values = example.getRow(i).values;
    const filled = await look(type, await save(book), lang);
    expect(filled).toMatchObject({ ready: example.rowCount - 1, errors: [], ignored: [] });
    expect(filled.columns).toHaveLength(titles.length);
  });

  it("лист «Пример» в каталог не попадает, даже если с первого убрали почти все столбцы", async () => {
    const book = await open((await (await api()).downloadTemplate({ type: "products" })).base64);
    const [blank] = book.worksheets;
    blank.spliceRows(1, blank.rowCount, ["Название", "Цена продажи (сум)"], ["Хлеб", 3000]);
    expect(await look("products", await save(book))).toMatchObject({ totalRows: 1, ready: 1 });
  });
});
