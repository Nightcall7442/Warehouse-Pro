/**
 * Подсказки на главной: первые четыре видны, поэтому порядок решает, что
 * человек узнает.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * «3 новых заказов» считались вместе с удалёнными; пять заканчивающихся товаров
 * занимали все места, и красный долг на экран не попадал; «План: 0/40» горел
 * красным с самого утра; «сум» стоял и у организации, которая считает в
 * долларах. Запросы настоящие — см. helpers/memory-db.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import * as t from "@db/schema";
import { planSeverity, smartAlerts } from "../services/smart-alerts";
import { everyTable, memoryDb } from "./helpers/memory-db";

const EVENING = new Date("2026-12-23T12:00:00Z"); // 17:00 по Ташкенту
let mem: ReturnType<typeof memoryDb>;
let id = 0;

const alerts = (lang: "ru" | "uz" = "ru", role = "ceo") => smartAlerts(mem.db as never, 1, lang, role, EVENING);
const order = (over: Record<string, unknown> = {}) => mem.put(t.orders, { id: ++id, tenantId: 1, orderNumber: `№${id}`, shopId: 1, agentId: 10, status: "new", total: "1", ...over });
const debtor = (name: string, debt: number, over: Record<string, unknown> = {}) => mem.put(t.shops, { id: ++id, tenantId: 1, name, debt: String(debt), status: "active", ...over });
const lowGoods = (name: string, available: number, over: Record<string, unknown> = {}) => {
  mem.put(t.products, { id: ++id, tenantId: 1, code: `P${id}`, name, unitPrice: "1", costPrice: "1", status: "active", reorderPoint: "10", ...over });
  mem.put(t.warehouseStock, { tenantId: 1, warehouseId: 1, productId: id, currentStock: String(available), available: String(available) });
};
const visits = (total: number, done: number) => {
  for (let i = 0; i < total; i++) mem.put(t.dailyPlans, { id: ++id, tenantId: 1, agentId: 10, shopId: 1, planDate: "2026-12-23", status: i < done ? "visited" : "planned" });
};

beforeEach(() => {
  id = 100;
  mem = memoryDb(everyTable());
  mem.put(t.warehouses, { id: 1, tenantId: 1, name: "Основной", isDefault: true, status: "active" });
  mem.put(t.users, { id: 10, tenantId: 1, name: "Агент", role: "agent", status: "active" });
});

it("спокойный день — подсказок нет", async () => {
  // Просроченная партия, от которой ничего не осталось, — уже не новость.
  mem.put(t.stockBatches, { id: 1, tenantId: 1, warehouseId: 1, productId: 1, quantity: "0", expiresAt: "2026-12-01" });
  expect(await alerts()).toEqual([]);
});

it("удалённый заказ новым не считается; одно слово — с одним заказом", async () => {
  order(); order({ deletedAt: EVENING }); order({ status: "processing" }); order({ tenantId: 2 });
  expect(await alerts()).toEqual([{ type: "pending_orders", title: "1 новый заказ", message: "Ожидает обработки", severity: "info" }]);
  order();
  expect((await alerts())[0]).toMatchObject({ title: "2 новых заказа", message: "Ожидают обработки" });
});

it("важное — первым: пять заканчивающихся товаров не прячут долг и заказы", async () => {
  ["Кола", "Фанта", "Спрайт", "Пепси", "Вода"].forEach((name, i) => lowGoods(name, i + 1));
  debtor("Нур", 3_000_000); debtor("Барака", 9_000_000); debtor("Юлдуз", 5_000_000);
  order();
  const seen = (await alerts()).slice(0, 4);
  expect(seen.map(a => [a.type, a.title, a.message.replace(/\s/g, " ")])).toEqual([
    ["high_debt", "Долг: Барака", "9 000 000 сум"],
    ["high_debt", "Долг: Юлдуз", "5 000 000 сум"],
    ["low_stock", "Низкий остаток: 5 товаров", "Кола, Фанта, Спрайт и ещё 2"],
    ["pending_orders", "1 новый заказ", "Ожидает обработки"],
  ]);
  expect(seen[2]).toMatchObject({ count: 5, names: ["Кола", "Фанта", "Спрайт"] });
});

it("один товар — его остаток и порог; товар в архиве не напоминает о себе", async () => {
  lowGoods("Кола", 3); lowGoods("Снятый с продажи", 0, { status: "inactive" });
  expect(await alerts()).toEqual([{ type: "low_stock", title: "Низкий остаток: Кола", message: "Осталось 3.0 (порог: 10)", severity: "warning", count: 1, names: ["Кола"] }]);
  expect((await alerts("uz"))[0]).toMatchObject({ title: "Kam qoldiq: Кола", message: "Qoldi 3.0 (chegara: 10)" });
});

it("на языке экрана: в узбекских подсказках русского нет, кроме названий; кэш — по языку", async () => {
  // Валюта в настройках записана по-русски — у узбекского экрана она своя.
  mem.put(t.settings, { tenantId: 1, currencySymbol: "сум", symbolPosition: "after" });
  lowGoods("Кола", 3); lowGoods("Фанта", 2); debtor("Барака", 9_000_000); order(); visits(4, 1);
  const own = /Кола|Фанта|Барака/g;
  for (const a of await alerts("uz")) expect((a.title + a.message).replace(own, "")).not.toMatch(/[А-Яа-яЁё]/);
  const { CacheKeys } = await vi.importActual<typeof import("../lib/cache")>("../lib/cache");
  expect(CacheKeys.smartAlerts(1, 10, "uz")).not.toBe(CacheKeys.smartAlerts(1, 10, "ru"));
});

it("валюта — та, что у организации", async () => {
  mem.put(t.settings, { tenantId: 1, currencySymbol: "$", symbolPosition: "before" });
  debtor("Барака", 9_000_000);
  expect((await alerts())[0].message.replace(/\s/g, " ")).toBe("$ 9 000 000");
});

describe("план дня — с оглядкой на час", () => {
  const at = (hour: number) => new Date(Date.UTC(2026, 11, 23, hour - 5));

  it("утром ноль визитов — не тревога, к вечеру — тревога", () => {
    expect(planSeverity(0, 40, at(8))).toBe("info");
    expect(planSeverity(0, 40, at(11))).toBe("info");
    expect(planSeverity(0, 40, at(13))).toBe("warning");
    expect(planSeverity(0, 40, at(15))).toBe("danger");
    expect(planSeverity(19, 40, at(18))).toBe("danger");
    expect(planSeverity(28, 40, at(20))).toBe("warning");
    expect(planSeverity(32, 40, at(20))).toBe("info");
    expect(planSeverity(40, 40, at(20))).toBe("info");
  });

  it("слова — по числу", async () => {
    visits(4, 1);
    expect((await alerts())[0]).toMatchObject({ type: "plan_summary", title: "План: 1/4 (25%)", message: "Осталось 3 визита", severity: "danger" });
  });
});
