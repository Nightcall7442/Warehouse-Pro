/**
 * Загрузка магазинов: точки, территории, координаты, повторы.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Новая территория из файла заводилась, а магазин к ней не привязывался:
 *     номер искали по району. Из района при этом рождалась вторая, лишняя.
 *   · Территории заводились и ради строк, которые потом пропускались.
 *   · У сети из пяти точек ИНН общий — и четыре точки терялись как «уже есть».
 *   · Координаты ложились в базу текстом из ячейки: «41,311» отвергала сама
 *     база, а широта без долготы проходила.
 *
 * Прежний набор повторял логику импорта у себя и проверял этот повтор.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shops, territories } from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";
import { csv } from "./helpers/sheets";

let base = memoryDb(everyTable());
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/redis", () => ({ getRedis: () => null, isRedisAvailable: () => false, subscribeChannel: () => false, publishChannel: () => {}, INSTANCE_ID: "t" }));

const api = async () => (await import("../import-router")).importRouter.createCaller({
  req: new Request("http://localhost/"), resHeaders: new Headers(), db: base.db,
  user: { id: 7, tenantId: 1, role: "operator", status: "active", name: "Рахимова Шахноза", email: "o@t" },
  tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active", settings: {} },
} as never);
const load = async (lines: string[]) => (await api()).executeImport({ type: "shops", base64: csv(lines), filename: "магазины.csv" });
const look = async (lines: string[]) => (await api()).previewImport({ type: "shops", base64: csv(lines), filename: "магазины.csv" });
const zones = () => base.rows(territories).map(z => z.name);
const placed = () => base.rows(shops).map(s => [s.name, base.rows(territories).find(z => z.id === s.territory_id)?.name ?? null]);

beforeEach(() => { base = memoryDb(everyTable()); });

describe("территория", () => {
  it("новая заводится, и магазины сразу в ней; лишней из района не появляется", async () => {
    const file = ["Название;Район;Территория", "Рахмат;Сергели;Юг", "Барака;Чиланзар;юг ", "Умид;Сергели;", "Файз;;"];
    expect((await look(file)).notes).toEqual(["Новые территории: Юг, Сергели"]);
    expect(zones()).toEqual([]);
    await load(file);
    expect(zones()).toEqual(["Юг", "Сергели"]);
    expect(placed()).toEqual([["Рахмат", "Юг"], ["Барака", "Юг"], ["Умид", "Сергели"], ["Файз", null]]);
  });

  it("уже заведённая узнаётся без оглядки на регистр и вид апострофа", async () => {
    base.put(territories, { id: 5, tenantId: 1, name: "Bo'ston" });
    base.put(territories, { id: 6, tenantId: 2, name: "Чужая" });
    await load(["Название;Территория", "Рахмат;BO‘STON", "Барака;Чужая"]);
    expect(base.rows(territories).map(z => [z.tenant_id, z.name])).toEqual([[1, "Bo'ston"], [2, "Чужая"], [1, "Чужая"]]);
    expect(base.rows(shops).map(s => s.territory_id)).toEqual([5, 7]);
  });

  it("ради строки, которая не загрузится, территория не заводится", async () => {
    base.put(shops, { id: 1, tenantId: 1, name: "Рахмат", phone: "+998901111111" });
    const r = await load(["Название;Телефон;Долг;Территория", "Рахмат;90 111-11-11;;Север", "Кривой;;много;Восток"]);
    expect(r).toMatchObject({ success: 0, notes: [] });
    expect(zones()).toEqual([]);
  });
});

describe("повторы", () => {
  it("точки одной сети — с общим ИНН — заводятся все", async () => {
    const file = [
      "Название;Телефон;Адрес;ИНН",
      "Korzinka;+998901111111;Навои 1;301111111",
      "Korzinka;+998902222222;Чиланзар 5;301111111",
      "Korzinka;+998902222222;Юнусабад 9;301111111",
      "Korzinka Go;;Мирабад 3;301111111",
    ];
    expect((await load(file)).success).toBe(4);
    expect(await load(file)).toMatchObject({ success: 0, skippedCount: 4, errorCount: 0 });
  });

  it("магазин узнаётся по телефону в любой записи, а с ИНН — и под другим названием", async () => {
    base.put(shops, { id: 1, tenantId: 1, name: "Рахмат", phone: "+998 90 111-11-11" });
    base.put(shops, { id: 2, tenantId: 1, name: "ООО Барака", phone: "+998902222222", taxId: "301111111" });
    base.put(shops, { id: 3, tenantId: 1, name: "Закрытый", phone: "+998903333333", status: "inactive" });
    const r = await load(["Название;Телефон;ИНН", "рахмат;901111111;", "Барака;998902222222;301111111", "Закрытый;903333333;", "Рахмат;+998904444444;", "Барака 2;+998905555555;301111111"]);
    expect(r.skipped).toEqual(["Строка 2: «рахмат» — уже есть", "Строка 3: «Барака» — уже есть", "Строка 4: «Закрытый» — уже есть, в архиве"]);
    // Рахмат с другим телефоном и вторая точка с тем же ИНН — новые.
    expect(r.success).toBe(2);
  });

  it("новая точка сети с телефоном и ИНН головного офиса — не «уже есть»", async () => {
    base.put(shops, { id: 1, tenantId: 1, name: "Хумо №1", phone: "+998901111111", taxId: "301111111", address: "Навои 1" });
    const r = await load(["Название;Телефон;Адрес;ИНН", "Хумо №3;901111111;Чиланзар 5;301111111", "ООО Хумо;901111111;;301111111", "Хумо на Навои;901111111;навои  1;301111111"]);
    expect(base.rows(shops).map(s => s.name)).toEqual(["Хумо №1", "Хумо №3"]);
    expect(r.skipped).toEqual(["Строка 3: «ООО Хумо» — уже есть", "Строка 4: «Хумо на Навои» — уже есть"]);
  });

  it("тёзка с другим телефоном назван до загрузки: справочник без телефонов удваивался", async () => {
    base.put(shops, { id: 1, tenantId: 1, name: "Рахмат" });
    base.put(shops, { id: 2, tenantId: 1, name: "Барака", phone: "+998902222222" });
    const seen = await look(["Название;Телефон", "рахмат;901111111", "Барака;902222222", "Умид;903333333"]);
    expect(seen).toMatchObject({ ready: 2, skippedCount: 1 });
    expect(seen.notes).toEqual([expect.stringMatching(/^Магазины с таким названием уже есть, но с другим телефоном или адресом: рахмат\. Загрузятся как новые/)]);
  });

  it("строка дважды в одном файле — одна точка", async () => {
    const r = await load(["Название;Телефон;Адрес", "Рахмат;901111111;Навои 1", "Рахмат;901111111;", "Рахмат;901111111;Навои 1"]);
    expect(r).toMatchObject({ success: 1, skipped: ["Строка 3: «Рахмат» повторяет строку 2", "Строка 4: «Рахмат» повторяет строку 2"] });
  });
});

describe("координаты", () => {
  const points = () => base.rows(shops).map(s => [Number(s.gps_lat), Number(s.gps_lng)]);

  it("двумя столбцами, парой в одном и ссылкой на карту", async () => {
    await load(["Название;Широта;Долгота", "Рахмат;41,3111;69.2797"]);
    await load(["Название;Координаты", "Барака;41.3603, 69.2853", "Умид;https://yandex.uz/maps/?pt=69.2564,41.2934&z=17"]);
    expect(points()).toEqual([[41.3111, 69.2797], [41.3603, 69.2853], [41.2934, 69.2564]]);
  });

  it("половина, мусор и перепутанные — ошибка строки; ноль и ноль — не точка в океане", async () => {
    const r = await load(["Название;Широта;Долгота", "Половина;41.3;", "Мусор;тут;69", "Далеко;141;69", "Ноль;0;0"]);
    expect(r.errors).toEqual([
      "Строка 2: Координаты: нужны и широта, и долгота",
      "Строка 3: Широта: «тут» — не координата, нужно число вроде 41.3603",
      "Строка 4: Широта: «141» — не координата, нужно число вроде 41.3603",
    ]);
    expect(base.rows(shops)).toMatchObject([{ name: "Ноль", gps_lat: null, gps_lng: null }]);
  });

  it("нечитаемые «Координаты» магазин не задерживают, но названы", async () => {
    const r = await load(["Название;Локация", "Рахмат;напротив рынка"]);
    expect(r.success).toBe(1);
    expect(r.notes).toEqual([expect.stringMatching(/^Координаты не разобрать: 1/)]);
  });
});
