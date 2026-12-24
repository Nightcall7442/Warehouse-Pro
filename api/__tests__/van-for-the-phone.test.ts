/**
 * Продажа с машины на телефоне: чем ищут товар и какой магазин рядом.
 *
 * Новое приложение показывает кузов плитками с фото, ищет товар камерой и
 * ставит первыми магазины, у которых стоит машина. Сервер отдавал только
 * названия, а из магазинов — первые тридцать по алфавиту: в городе с сотней
 * точек тот, у чьей двери стоят, в список не попадал.
 *
 * Нарочные поломки: убрать nearest из orderBy — падают «ближайшие первыми» и
 * «тридцать по алфавиту»; отдать products.photoUrl вместо photoRef — «ссылкой».
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
let base = memoryDb(everyTable());
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));

import { vanRouter } from "../van-router";

const DRIVER = 100, VAN = 9;
/** Ургенч, площадь: отсюда и считаем. */
const HERE = { lat: 41.55, lng: 60.63 };
const van = (user = { id: DRIVER, role: "courier" }) => vanRouter.createCaller({
  req: new Request("http://localhost/"), resHeaders: new Headers(), db: base.db,
  user: { ...user, tenantId: 1, status: "active", name: "#", email: "x@t" }, tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
} as never);
const shop = (id: number, name: string, over: object = {}) => base.put(t.shops, { id, tenantId: 1, name, debt: "0.00", status: "active", ...over });
/** Столько километров на север и на восток от нас. */
const at = (north: number, east: number) => ({ gpsLat: (HERE.lat + north / 111.2).toFixed(8), gpsLng: (HERE.lng + east / 83.2).toFixed(8) });

beforeEach(() => {
  base = memoryDb(everyTable());
  base.put(t.users, { id: DRIVER, tenantId: 1, name: "Али", role: "courier", status: "active" });
  base.put(t.warehouses, { id: VAN, tenantId: 1, name: "Дамас", kind: "van", driverId: DRIVER, status: "active" });
  base.put(t.products, { id: 7, tenantId: 1, name: "Сок", code: "S-1", barcode: "4780012345678", category: "Напитки", unit: "pcs", unitPrice: "9000.00", costPrice: "7000.00", status: "active", photoUrl: "data:image/jpeg;base64,AAAA" });
  base.put(t.products, { id: 8, tenantId: 1, name: "Чай", code: "T-1", unit: "pcs", unitPrice: "5000.00", costPrice: "4000.00", status: "active" });
  for (const [i, productId] of [7, 8].entries()) base.put(t.warehouseStock, { id: i + 1, tenantId: 1, warehouseId: VAN, productId, currentStock: "10.000", reserved: "0.000", available: "10.000" });
});

describe("товар кузова", () => {
  it("с кодом, штрих-кодом, разделом и фото — ссылкой, а не снимком", async () => {
    const { lines } = await van().day({ vanId: VAN });
    expect(lines.map(l => [l.name, l.code, l.barcode, l.category])).toEqual([["Сок", "S-1", "4780012345678", "Напитки"], ["Чай", "T-1", null, null]]);
    expect(lines[0].photoUrl).toMatch(/^\/api\/photos\/product\/7\?v=/);
    expect(lines[1].photoUrl).toBeNull();
    // Числа кузова — прежние.
    expect(lines[0]).toMatchObject({ onHand: 10, sellable: 10, unitPrice: 9000 });
  });

  it("пустой кузов — пустой список, а не отказ", async () => {
    base.put(t.warehouses, { id: 10, tenantId: 1, name: "Газель", kind: "van", driverId: DRIVER, status: "active" });
    expect((await van().day({ vanId: 10 })).lines).toEqual([]);
  });
});

describe("магазины", () => {
  it("ближайшие первыми; без места на карте — после них, по названию", async () => {
    shop(1, "Анор"); shop(2, "Барака", at(5, 0)); shop(3, "Гулистон", at(0, 0.4)); shop(4, "Дилшод", at(-1.2, 0)); shop(5, "Азия");
    // Четыре километра на восток ближе пяти на север, хотя в градусах — почти столько же.
    shop(6, "Восток", at(0, 4));
    const list = await van().shops({ near: HERE });
    expect(list.map(s => s.name)).toEqual(["Гулистон", "Дилшод", "Восток", "Барака", "Азия", "Анор"]);
    expect(Number(list[0].gpsLng)).toBeCloseTo(HERE.lng + 0.4 / 83.2, 5);
  });

  it("список режется до тридцати, и магазин у двери в него попадает, как бы ни назывался", async () => {
    for (let i = 1; i <= 40; i++) shop(i, `А-${String(i).padStart(2, "0")}`, at(i, 3));
    shop(99, "Яшнобод", { ...at(0, 0.1), photoUrl: "data:image/jpeg;base64,AAAA" });
    const list = await van().shops({ near: HERE });
    expect([list.length, list[0].name]).toEqual([30, "Яшнобод"]);
    expect(list[0].photoUrl).toMatch(/^\/api\/photos\/shop\/99\?v=/);
    // Без места — как было: по алфавиту.
    const plain = await van().shops();
    expect([plain.length, plain[0].name, plain.some(s => s.name === "Яшнобод")]).toEqual([30, "А-01", false]);
  });

  it("поиск с местом: только подходящие, ближайший первым; чужие и закрытые не видны", async () => {
    shop(1, "Барака 1", at(9, 0)); shop(2, "Барака 2", at(1, 0)); shop(3, "Гулистон", at(0, 0));
    shop(4, "Барака закрытая", { ...at(0, 0), status: "inactive" }); shop(5, "Барака чужая", { ...at(0, 0), tenantId: 2 });
    expect((await van().shops({ search: "Барака", near: HERE })).map(s => s.name)).toEqual(["Барака 2", "Барака 1"]);
  });
});
