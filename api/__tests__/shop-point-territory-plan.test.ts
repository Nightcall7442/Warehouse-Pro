/**
 * Точка магазина, его территория и план дня — то, на чём стоит обход.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Координаты, снятые телефоном у прилавка, не сохранялись: в приёме их не
 *     было, лишнее молча отбрасывалось, а экран писал «Сохранено».
 *   · «Перенести магазин в другую территорию может офис» — отвечали и офису.
 *   · Широта 910 из веба принималась, и магазин уезжал с карты.
 *   · Правка радиуса территории забирала магазины у соседних.
 *   · Магазин в двухстах метрах от центра одного района уходил в другой,
 *     заведённый раньше: брали первый подходящий круг, а не ближайший.
 *   · План дня отдавал сто строк без порядка — у команды в десять человек
 *     часть визитов пропадала.
 *   · Список заказов не говорил, почему заказ ждёт подтверждения.
 *   · Магазины для назначения визита приезжали без территории и адреса: телефон
 *     складывал всю сеть в одну кучу по городу.
 *
 * Запросы выполняет база (helpers/memory-db).
 *
 * Нарочная поломка: убери gpsLat из updateMyShop; сними проверку OFFICE; верни
 * `.limit(100)`; убери isNull(territoryId) из territory.update; бери первый круг.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { agentTerritories, dailyPlans, orderItems, orders, shops, territories, users } from "@db/schema";
import { memoryDb } from "./helpers/memory-db";

const TABLES = [agentTerritories, dailyPlans, orderItems, orders, shops, territories, users];
let base = memoryDb(TABLES);
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));
vi.mock("../lib/rate-limit", async () => (await import("./helpers/rate-limit-mock")).rateLimitMock());

const ctx = (role: string, id = 10) => ({
  req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db: base.db,
  user: { id, tenantId: 1, role, status: "active", name: "А", email: "a@t" },
  tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const agentApi = async (role: string, id?: number) => (await import("../agent-router")).agentRouter.createCaller(ctx(role, id));
const shopApi = async (role = "ceo") => (await import("../shop-router")).shopRouter.createCaller(ctx(role));
const areaApi = async (role = "ceo") => (await import("../territory-router")).territoryRouter.createCaller(ctx(role));

type Shop = typeof shops.$inferSelect;
const all = (t: unknown) => (base.db as never as { select(): { from(t: unknown): Promise<Shop[]> } }).select().from(t);
const shop = async (id = 1) => (await all(shops)).find(s => s.id === id)!;
const area = (id: number, name: string, lat: string, lng: string, radiusKm = "10.00") =>
  base.put(territories, { id, tenantId: 1, name, centerLat: lat, centerLng: lng, radiusKm });
const place = (id: number, o: Partial<Record<keyof Shop, unknown>> = {}) =>
  base.put(shops, { id, tenantId: 1, name: `Магазин ${id}`, status: "active", debt: "0.00", agentId: 10, ...o });

const POINT = { gpsLat: "41.31108100", gpsLng: "69.24056200" };

beforeEach(() => {
  base = memoryDb(TABLES);
  area(5, "Чиланзар", "41.28000000", "69.20000000");
  area(6, "Юнусабад", "41.36000000", "69.29000000");
});

describe("координаты магазина с телефона", () => {
  it("агент у прилавка ставит точку магазину без координат — она записана", async () => {
    place(1);
    await (await agentApi("agent")).updateMyShop({ id: 1, ...POINT });
    expect(await shop()).toMatchObject(POINT);
  });

  it("сдвинуть записанную точку агент не может: по ней проверяется его визит", async () => {
    place(1, POINT);
    const agent = await agentApi("agent");
    await expect(agent.updateMyShop({ id: 1, gpsLat: "41.40000000", gpsLng: "69.30000000", phone: "+998901112233" }))
      .rejects.toMatchObject({ code: "FORBIDDEN", message: "Координаты магазина уже записаны — изменить их может офис" });
    await expect(agent.updateMyShop({ id: 1, gpsLat: null, gpsLng: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await shop()).toMatchObject({ ...POINT, phone: null });
    // Телефон шлёт карточку целиком — та же точка не повод отказать в правке имени.
    await agent.updateMyShop({ id: 1, name: "Барака", gpsLat: "41.311081", gpsLng: "69.240562" });
    expect((await shop()).name).toBe("Барака");
  });

  it.each(["ceo", "operator", "supervisor"])("%s — офис: точку и территорию меняет", async role => {
    place(1, { ...POINT, territoryId: 5 });
    await (await agentApi(role)).updateMyShop({ id: 1, gpsLat: "41.40000000", gpsLng: "69.30000000", territoryId: 6 });
    expect(await shop()).toMatchObject({ gpsLat: "41.40000000", gpsLng: "69.30000000", territoryId: 6 });
    await (await agentApi(role)).updateMyShop({ id: 1, territoryId: null });
    expect((await shop()).territoryId).toBeNull();
  });

  it("агент: первая территория — да, перенести или снять — нет", async () => {
    place(1);
    const agent = await agentApi("agent");
    await agent.updateMyShop({ id: 1, territoryId: 5 });
    await expect(agent.updateMyShop({ id: 1, territoryId: 6 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(agent.updateMyShop({ id: 1, territoryId: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await shop()).territoryId).toBe(5);
  });

  it("половина точки и точка вне земного шара — отказ, а не «Сохранено»", async () => {
    place(1);
    const agent = await agentApi("agent"), office = await shopApi();
    await expect(agent.updateMyShop({ id: 1, gpsLat: "41.3" })).rejects.toThrow("широта и долгота вместе");
    await expect(office.update({ id: 1, gpsLat: "41.3" })).rejects.toThrow("широта и долгота вместе");
    await expect(office.update({ id: 1, gpsLat: "910", gpsLng: "69" })).rejects.toThrow("Широта должна быть");
    await expect(office.create({ name: "Новый", gpsLat: "41", gpsLng: "690" })).rejects.toThrow("Долгота должна быть");
    await expect(agent.createShop({ name: "Новый", gpsLng: "69" })).rejects.toThrow("широта и долгота вместе");
    expect((await all(shops)).map(s => [s.id, s.gpsLat])).toEqual([[1, null]]);
  });

  it("ошибочную точку офис может стереть", async () => {
    place(1, POINT);
    await (await shopApi()).update({ id: 1, gpsLat: null, gpsLng: null });
    expect(await shop()).toMatchObject({ gpsLat: null, gpsLng: null });
  });
});

describe("территория магазина", () => {
  // Круги пересекаются: магазин ближе к Юнусабаду, но попадает и в Чиланзар.
  const between = { gpsLat: "41.33500000", gpsLng: "69.26000000" };

  it("новый магазин попадает в ближайшую, а не в заведённую раньше", async () => {
    const { id } = await (await shopApi()).create({ name: "Между", ...between });
    expect((await shop(id)).territoryId).toBe(6);
  });

  it("«Распределить магазины» — тоже ближайшая; вне кругов — ничья", async () => {
    place(1, between);
    place(2, { gpsLat: "41.29000000", gpsLng: "69.21000000" });
    place(3, { gpsLat: "39.65000000", gpsLng: "66.96000000" }); // Самарканд
    const { assigned } = await (await areaApi()).autoAssign();
    expect(assigned).toBe(2);
    expect((await all(shops)).map(s => s.territoryId)).toEqual([6, 5, null]);
  });

  it("круг расширили — берёт ничьи магазины, соседские не трогает", async () => {
    place(1, { ...between, territoryId: 6 });
    place(2, between);
    await (await areaApi()).update({ id: 5, radiusKm: 30 });
    expect((await all(shops)).map(s => s.territoryId)).toEqual([6, 5]);
  });
});

describe("план дня", () => {
  it("команда в восемь человек по пятнадцать точек — виден целиком и по порядку", async () => {
    for (let i = 1; i <= 120; i++) {
      base.put(dailyPlans, { id: i, tenantId: 1, agentId: 10 + (i % 8), shopId: i, planDate: "2026-12-23", status: i > 100 ? "visited" : "planned" });
    }
    const got = await (await agentApi("supervisor")).getPlans({ date: "2026-12-23" });
    expect(got.map(p => p.id)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
  });

  it("в строке — телефон, точка и фото магазина; чужого ничего", async () => {
    place(1, { ...POINT, phone: "+998901112233", photoUrl: "data:image/jpeg;base64,/9j/4AAQ", updatedAt: new Date("2026-12-20T00:00:00Z") });
    base.put(shops, { id: 2, tenantId: 2, name: "ЧУЖОЙ", phone: "+7000", status: "active" });
    base.put(dailyPlans, { id: 1, tenantId: 1, agentId: 10, shopId: 1, planDate: "2026-12-23", status: "planned" });
    base.put(dailyPlans, { id: 2, tenantId: 1, agentId: 10, shopId: 2, planDate: "2026-12-23", status: "planned" });
    const [own, foreign] = await (await agentApi("agent")).getPlans({ date: "2026-12-23" });
    expect(own).toMatchObject({ shopPhone: "+998901112233", shopGpsLat: POINT.gpsLat, shopGpsLng: POINT.gpsLng });
    // Ссылка, а не сам снимок: сто планов с фото весили бы полгигабайта.
    expect(own.shopPhotoUrl).toMatch(/^\/api\/photos\/shop\/1\?v=/);
    expect(foreign).toMatchObject({ shopName: null, shopPhone: null, shopPhotoUrl: null });
  });
});

it("магазины для назначения — с территорией и адресом; архивных и чужих нет", async () => {
  base.put(territories, { id: 9, tenantId: 2, name: "ЧУЖАЯ" });
  place(1, { name: "Анжир", territoryId: 5, district: "Чиланзар-3", address: "Бунёдкор, 12" });
  place(2, { name: "Без района" });
  place(3, { name: "Закрыт", status: "inactive" });
  // Ссылка на территорию чужой организации могла остаться со времён, когда её не проверяли.
  place(4, { name: "Чужая ссылка", territoryId: 9 });
  place(5, { name: "ЧУЖОЙ", tenantId: 2 });
  const got = await (await agentApi("supervisor")).listShopsForPlan();
  expect(got.map(s => [s.name, s.territoryName, s.district, s.address])).toEqual([
    ["Анжир", "Чиланзар", "Чиланзар-3", "Бунёдкор, 12"],
    ["Без района", null, null, null],
    ["Чужая ссылка", null, null, null],
  ]);
});

it("список заказов говорит, почему заказ ждёт офиса", async () => {
  place(1);
  const HOLD = "Просроченный долг: 1 200 000 сум, самый старый — 45 дн.";
  base.put(orders, { id: 1, tenantId: 1, agentId: 10, shopId: 1, orderNumber: "ORD-1", status: "pending", total: "100.00", holdReason: HOLD, createdAt: new Date("2026-12-23T06:00:00Z") });
  const { orderRouter } = await import("../order-router");
  const { data } = await orderRouter.createCaller(ctx("ceo")).list({});
  expect(data.map(o => o.holdReason)).toEqual([HOLD]);
});
