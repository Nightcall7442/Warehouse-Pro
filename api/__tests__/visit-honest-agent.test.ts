/**
 * «Как прошёл день» и проверка визита: честный агент не выглядит обманщиком,
 * а обман по-прежнему виден.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Экран дня всем писал «планов визитов не было»: дата плана сравнивалась
 *     с моментом «вчера 19:00 UTC», и совпасть они не могли.
 *   · Время у магазина бралось от первой точки за день до последней: проехал
 *     мимо утром и вечером — «семь часов в магазине».
 *   · Час в магазине без связи превращался в «2 мин»: точки приехали пачкой, а
 *     считали по времени получения. +30, «подозрительно», минус к KPI.
 *   · «Приблизительное место» Android и телефон, замолчавший среди дня, читались
 *     как «агент был в полутора километрах от магазина».
 *   · Одна точка, ошибшаяся на восемьсот метров, рубила сорок минут у магазина
 *     надвое, и половина у отметки была «не дольше 4 мин».
 *
 * Запросы выполняет база (helpers/memory-db), сервер в UTC — как в бою.
 *
 * Нарочная поломка: верни в visit-geo `eq(dailyPlans.planDate, from)`; отбирай
 * точки дня по created_at; считай визит от первой до последней точки дня;
 * убери isAccurate или silentAt из проверки визита; отбирай точки проверки по
 * recorded_at; закрывай заход на первой точке снаружи; отсчитывай отлучку от
 * последней точки внутри; суди длительность по следу со скачками — каждая
 * роняет свою строку.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { agentLocations, dailyPlans, shops, users, visitReports } from "@db/schema";
import { memoryDb } from "./helpers/memory-db";
import { buildGeoDay } from "../services/visit-geo";
import { cleanTrack } from "../services/visit-stay";
import { verifyVisit, calculateFraudMetrics } from "../services/anti-fraud";
import { businessDayEnd, businessDayStart } from "@contracts/business-time";

const TZ = process.env.TZ;
process.env.TZ = "UTC";
afterAll(() => { process.env.TZ = TZ; });

const DAY = "2026-12-22";
/** Время по Ташкенту дня DAY (или другого) — моментом. */
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+05:00`);
const plus = (from: Date, minutes: number) => new Date(from.getTime() + minutes * 60_000);

const SHOP = { lat: 41.31, lng: 69.24 };
/** Точка в n метрах к северу от магазина. */
const north = (m: number) => ({ lat: SHOP.lat + m / 111_195, lng: SHOP.lng });

const TABLES = [agentLocations, dailyPlans, shops, users, visitReports];
let base = memoryDb(TABLES);
let id = 0;
const ping = (p: { lat: number; lng: number }, taken: Date, o: { received?: Date; accuracy?: number; mocked?: boolean } = {}) =>
  base.put(agentLocations, {
    id: ++id, tenantId: 1, agentId: 7, lat: p.lat.toFixed(8), lng: p.lng.toFixed(8),
    accuracy: (o.accuracy ?? 10).toFixed(2), recordedAt: taken, mocked: o.mocked ?? false, createdAt: o.received ?? taken,
  });
const shop = (n: number, p: { lat: number; lng: number }) =>
  base.put(shops, { id: n, tenantId: 1, name: `Магазин ${n}`, gpsLat: p.lat.toFixed(8), gpsLng: p.lng.toFixed(8) });
const plan = (n: number, shopId: number, visitedAt = at("10:20")) =>
  base.put(dailyPlans, { id: n, tenantId: 1, agentId: 7, shopId, planDate: DAY, status: "visited", visitedAt });

const day = () => buildGeoDay(base.db, 1, 7, DAY);
const check = (n = 1) => verifyVisit(base.db, n, 1);
const month = () => calculateFraudMetrics(base.db, 7, 1, businessDayStart(DAY), businessDayEnd(DAY));

beforeEach(() => {
  base = memoryDb(TABLES);
  id = 0;
  base.put(users, { id: 7, tenantId: 1, name: "Азиз" });
  shop(1, SHOP);
});

describe("«Как прошёл день»", () => {
  it("визиты дня показаны", async () => {
    plan(1, 1);
    ping(SHOP, at("10:00")); ping(SHOP, at("10:20"));
    expect((await day()).steps.map(s => s.shopName)).toEqual(["Магазин 1"]);
  });

  it("вчерашние точки, доехавшие сегодня утром, остаются вчерашними", async () => {
    for (let m = 0; m < 6; m++) ping(north(20_000 + m * 1000), at(`17:${m}0`, "2026-12-21"), { received: at("09:00") });
    ping(SHOP, at("10:00")); ping(north(1000), at("10:10"));
    const d = await day();
    expect(d.firstPingAt).toBe(at("10:00").toISOString());
    expect(d.distanceKm!).toBeLessThan(2);
  });

  it("сегодняшние точки, доехавшие завтра, — сегодняшние", async () => {
    plan(1, 1);
    ping(SHOP, at("10:00"), { received: at("09:00", "2026-12-23") });
    ping(SHOP, at("10:30"), { received: at("09:00", "2026-12-23") });
    expect((await day()).steps[0].minutes).toBe(30);
  });

  it("вечер виден и у телефона, который шлёт точку чаще раза в минуту", async () => {
    // iPhone пишет точку каждые 50 м: за день езды это больше двух тысяч.
    const start = at("08:00");
    for (let i = 0; i < 2_200; i++) ping(north(i * 50), new Date(start.getTime() + i * 18_000)); // 11 часов
    expect((await day()).lastPingAt).toBe(new Date(start.getTime() + 2_199 * 18_000).toISOString());
  });

  it("проехал мимо утром и вечером — это не семь часов в магазине", async () => {
    plan(1, 1, at("16:00"));
    ping(SHOP, at("09:00"));
    for (let h = 10; h <= 15; h++) ping(north(8_000), at(`${h}:00`));
    ping(SHOP, at("16:00"));
    const d = await day();
    expect(d.minutesInShops).toBe(0);
    // Одна точка в зоне — время не измерить, и «0 мин» было бы неправдой.
    expect(d.steps[0]).toMatchObject({ arrivedAt: at("16:00").toISOString(), minutes: null, flags: [] });
  });

  it("заехал, уехал и вернулся — два захода, дорога между ними не в счёт", async () => {
    plan(1, 1, at("11:45"));
    ping(SHOP, at("10:00")); ping(SHOP, at("10:20"));
    ping(north(3_000), at("10:30")); ping(north(3_000), at("11:30"));
    ping(SHOP, at("11:40")); ping(SHOP, at("11:55"));
    const d = await day();
    expect(d.minutesInShops).toBe(35);
    // Визит — тот заход, в который отмечен, а не самый долгий.
    expect(d.steps[0]).toMatchObject({ arrivedAt: at("11:40").toISOString(), leftAt: at("11:55").toISOString(), minutes: 15 });
  });

  it("два магазина через дорогу — время не считается дважды", async () => {
    shop(2, north(200));
    plan(1, 1); plan(2, 2);
    for (let m = 0; m < 60; m += 5) ping(north(m * 3), plus(at("10:00"), m));
    expect((await day()).minutesInShops).toBe(55);
  });

  it("телефон молчал полдня — это не стоянка у магазина", async () => {
    plan(1, 1, at("09:05"));
    ping(SHOP, at("09:00")); ping(SHOP, at("09:10"));
    ping(north(300), at("16:00")); ping(north(900), at("16:05"));
    const d = await day();
    expect(d.steps[0].minutes).toBe(10);
    expect(d.minutesInShops).toBe(10);
  });

  it("не доехал — замечание; молчал в час визита — «проверить нечем», на обоих языках", async () => {
    plan(1, 1, at("10:20"));
    ping(north(5_000), at("10:00"));
    const far = (await day()).steps[0];
    expect(far.flags[0]).toContain("ближе 500 м к магазину агент за день не подходил");
    expect(far.flagsUz[0]).toContain("500 m dan yaqin kelmagan");

    base.put(dailyPlans, { id: 2, tenantId: 1, agentId: 7, shopId: 1, planDate: DAY, status: "visited", visitedAt: at("15:00") });
    const silent = (await day()).steps.find(s => s.planId === 2)!;
    expect(silent.flags).toEqual(["В час визита от телефона не пришло ни одной точки GPS — проверить нечем"]);
    expect(silent.flagsUz).toHaveLength(1);
  });
});

describe("очистка следа", () => {
  const p = (km: number, minute: number) => ({ ...north(km * 1000), at: plus(at("08:00"), minute), accuracy: 20 });

  it("одна кривая первая точка не съедает весь день", () => {
    const track = [
      { lat: 39.65, lng: 66.96, at: at("08:00"), accuracy: 20 }, // Самарканд
      ...Array.from({ length: 10 }, (_, i) => p(i * 0.3, 2 + i * 2)),
    ];
    const out = cleanTrack(track);
    expect(out).toHaveLength(10);
    expect(out[0].lat).toBeGreaterThan(41);
  });

  it("выброс в середине уходит, даже если повторился", () => {
    const out = cleanTrack([p(0, 0), p(0.3, 2), p(90, 4), p(91, 6), p(0.6, 8), p(0.9, 10), p(1.2, 12)]);
    expect(out.map(x => Math.round((x.lat - SHOP.lat) * 111.195 * 10) / 10)).toEqual([0, 0.3, 0.6, 0.9, 1.2]);
  });

  it("поезд быстрее 150 км/ч — дорога, а не выброс: день до него остаётся", () => {
    const morning = Array.from({ length: 5 }, (_, i) => p(i * 0.5, i * 3));
    const away = Array.from({ length: 12 }, (_, i) => p(300 + i * 0.5, 90 + i * 3));
    expect(cleanTrack([...morning, ...away])).toHaveLength(17);
  });
});

describe("проверка визита: честный агент чист", () => {
  beforeEach(() => plan(1, 1, at("10:40")));

  it("час в магазине без связи, точки приехали пачкой за две минуты", async () => {
    for (let m = 0; m <= 60; m += 10) ping(SHOP, plus(at("10:00"), m), { received: new Date(at("11:05").getTime() + m * 2_000) });
    expect(await check()).toMatchObject({ isSuspicious: false, reasons: [], details: { gpsVerified: true, visitDuration: 60 } });
  });

  it("приблизительное место (±2 км) — «не проверить», а не «был в полутора километрах»", async () => {
    ping(north(1_500), at("10:30"), { accuracy: 2_000 });
    const r = await check();
    expect(r).toMatchObject({ isSuspicious: false, fraudScore: 0, details: { gpsMissing: true, distanceToShop: 0 } });
    expect(r.reasons.join()).toContain("Нет GPS точнее");
  });

  it("слежение погасло до визита — так же чист, как с выключенным GPS", async () => {
    ping(north(5_000), at("08:00"));
    expect(await check()).toMatchObject({ isSuspicious: false, fraudScore: 0, details: { gpsMissing: true } });
  });

  /** Точки по порядку: сколько метров от магазина и во сколько. */
  const walk = (...points: Array<[metres: number, hhmm: string]>) => points.forEach(([m, hhmm]) => ping(north(m), at(hhmm)));
  const clean = { isSuspicious: false, fraudScore: 0, reasons: [] };

  it("телефон на одну точку ошибся местом — визит тот же, и в разборе дня тоже", async () => {
    walk([3_000, "10:37"], [30, "10:39"], [800, "10:41"], [20, "10:43"], [20, "10:53"], [40, "11:03"], [3_000, "11:07"]);
    expect(await check()).toMatchObject({ ...clean, details: { visitDuration: 24 } });
    const d = await day();
    expect(d.steps[0]).toMatchObject({ arrivedAt: at("10:39").toISOString(), leftAt: at("11:03").toISOString(), minutes: 24, flags: [] });
    expect(d.minutesInShops).toBe(24);
  });

  it("ошибся надолго: место вернулось через девять минут", async () => {
    walk([3_000, "10:37"], [30, "10:39"], [800, "10:41"], [20, "10:50"], [3_000, "10:54"]);
    expect(await check()).toMatchObject({ ...clean, details: { visitDuration: 11 } });
  });

  it("стоящий телефон пишет точку раз в десять минут: отлучка — с первой точки снаружи", async () => {
    walk([3_000, "10:17"], [20, "10:20"], [20, "10:30"], [800, "10:39"], [20, "10:41"], [3_000, "10:43"]);
    expect(await check()).toMatchObject({ ...clean, details: { visitDuration: 21 } });
  });

  it("магазин стоит на карте в полукилометре от дверей: след сам скачет через границу", async () => {
    walk([3_000, "10:35"], [470, "10:37"], [530, "10:39"], [480, "10:41"], [540, "10:43"], [460, "10:45"], [530, "10:47"], [3_000, "10:51"]);
    expect(await check()).toMatchObject(clean);
    expect((await day()).steps[0].flags).toEqual([]);
  });

  it("точка прыгнула за тридцать километров, следующая — через четверть часа", async () => {
    walk([3_000, "10:37"], [30, "10:39"], [30_000, "10:41"], [20, "10:55"], [20, "11:05"], [3_000, "11:09"]);
    expect(await check()).toMatchObject({ ...clean, details: { visitDuration: 26 } });
    expect((await day()).steps[0].flags).toEqual([]);
  });

  it("два магазина подряд, по три минуты пути, — не подлог у обоих", async () => {
    shop(2, north(700)); plan(2, 2, at("10:45"));
    ping(north(0), at("10:35")); ping(north(200), at("10:38")); ping(north(700), at("10:41"));
    expect(await month()).toMatchObject({ totalVisits: 2, suspiciousVisits: 0 });
  });
});

describe("повторы и магазин без координат", () => {
  const visits = (days: string[], shopId = 1) =>
    days.forEach((d, i) => base.put(dailyPlans, { id: i + 1, tenantId: 1, agentId: 7, shopId, planDate: d, status: "visited", visitedAt: at("10:40", d) }));
  const twoDays = () => calculateFraudMetrics(base.db, 7, 1, businessDayStart(DAY), businessDayEnd("2026-12-23"));

  it("два раза сегодня и раз завтра — не «три визита за день»", async () => {
    visits([DAY, DAY, "2026-12-23"]);
    expect((await check(1)).details.duplicateVisit).toBe(false);
    // А третий за тот же день — повтор.
    base.put(dailyPlans, { id: 9, tenantId: 1, agentId: 7, shopId: 1, planDate: DAY, status: "visited", visitedAt: at("11:00") });
    expect((await check(1)).details.duplicateVisit).toBe(true);
  });

  it("магазин без координат в вину агенту не ставится — и вместе с повтором тоже", async () => {
    base.put(shops, { id: 3, tenantId: 1, name: "Без точки", gpsLat: null, gpsLng: null });
    visits([DAY, DAY, DAY], 3);
    ping(north(4_000), at("10:35"));
    const r = await check(1);
    expect(r).toMatchObject({ isSuspicious: false, fraudScore: 25, details: { duplicateVisit: true } });
    expect(r.reasons).toContain("Нет GPS координат у магазина");
    expect(await twoDays()).toMatchObject({ totalVisits: 3, suspiciousVisits: 0 });
  });
});

describe("проверка визита: обман по-прежнему виден", () => {
  beforeEach(() => plan(1, 1, at("10:40")));

  it("отметил издалека", async () => {
    ping(north(4_000), at("10:35"));
    const r = await check();
    expect(r).toMatchObject({ isSuspicious: true, details: { gpsVerified: false, distanceToShop: 4000 } });
    expect(r.reasons.join()).toContain("Агент был в 4000м");
    expect(await month()).toMatchObject({ totalVisits: 1, suspiciousVisits: 1, fraudRate: 100 });
  });

  it("проехал мимо, не останавливаясь", async () => {
    ping(north(3_000), at("10:38")); ping(north(100), at("10:40")); ping(north(-3_000), at("10:42"));
    const r = await check();
    expect(r.isSuspicious).toBe(true);
    expect(r.reasons.join()).toContain("не дольше 4 мин");
  });

  it("проехал мимо туда, а через двадцать минут обратно — это не двадцать минут в магазине", async () => {
    for (const [m, hhmm] of [[3_000, "10:37"], [100, "10:39"], [-2_500, "10:41"], [-2_600, "10:51"], [-2_500, "11:01"], [100, "11:03"], [3_000, "11:05"]] as const) ping(north(m), at(hhmm));
    const r = await check();
    expect(r.isSuspicious).toBe(true);
    expect(r.reasons.join()).toContain("не дольше 4 мин");
    expect((await day()).minutesInShops).toBe(0);
  });

  it("задним числом у магазина не оказаться: точка дня — та, что получена в этот день", async () => {
    ping(north(4_000), at("10:35"));
    ping(SHOP, at("10:38"), { received: at("12:00", "2026-12-23") });
    ping(SHOP, at("10:50"), { received: at("12:00", "2026-12-23") });
    expect(await check()).toMatchObject({ isSuspicious: true, details: { gpsVerified: false } });
  });

  it("подменённая точка — подозрение, даже если она грубая", async () => {
    ping(SHOP, at("10:35"), { mocked: true, accuracy: 900 });
    expect(await check()).toMatchObject({ isSuspicious: true, details: { gpsMocked: true } });
  });
});
