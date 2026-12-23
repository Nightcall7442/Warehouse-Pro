/**
 * Точки GPS: приём от телефона и карта супервайзера.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Карта показывала «5 ч назад» у человека, приславшего точку минуту назад:
 *     время приходило из базы строкой без пояса, и браузер читал его местным.
 *   · После дороги без связи метка прыгала туда, где агент был утром: брали
 *     последнюю ЗАПИСАННУЮ точку, а накопленные доезжают после живой.
 *   · Повтор после потерянного ответа ложился второй строкой.
 *   · Телефон с отстающими часами весь день был «час назад», со спешащими —
 *     терял время точек совсем.
 *   · Точки и работа делили один счётчик запросов: четверть часа за рулём — и
 *     «слишком много запросов» на отметку визита.
 *   · Каждая точка ложилась в ленту событий, которую никто не читал, и
 *     вытесняла из неё «заказ изменился».
 *
 * Запросы выполняет база (helpers/memory-db), сервер в UTC, браузер — в
 * Ташкенте, лимиты запросов настоящие.
 *
 * Нарочная поломка: убери mapWith у `at`; выбирай последнюю по номеру строки;
 * убери поиск повторов; не вычитай разницу часов; верни точкам fieldSalesQuery
 * или sseBus.emit; отдавай след без cleanTrack — каждая роняет свою строку.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import superjson from "superjson";
import { agentLocations, dailyPlans, orders, shops, subscriptions, users, visitReports } from "@db/schema";
import { pathLengthKm } from "@contracts/geo";
import { memoryDb } from "./helpers/memory-db";
import { sseBus } from "../lib/sse";
import { takenAt } from "../services/agent-points";
import { buildGeoDay } from "../services/visit-geo";
import { buildRoster } from "../../src/components/tracking/agent-roster";

const TABLES = [agentLocations, dailyPlans, orders, shops, subscriptions, users, visitReports];
let base = memoryDb(TABLES);
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));

const TZ = process.env.TZ;
const NOW = new Date("2026-12-23T07:00:00Z"); // полдень в Ташкенте
const MIN = 60_000;
const ago = (min: number) => new Date(NOW.getTime() - min * MIN);
// Счётчики запросов живут в процессе: у каждого теста свой человек.
let tenant = 100;
let agentId = 1000;

async function as(role: string, id = agentId) {
  const { agentRouter } = await import("../agent-router");
  return agentRouter.createCaller({
    // Счётчик на запись считает только POST — так приходит запрос с телефона.
    req: new Request("http://localhost/api/trpc", { method: "POST" }), resHeaders: new Headers(), db: base.db,
    user: { id, tenantId: tenant, role, status: "active", name: "А", email: "a@t" },
    tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
  } as never);
}
const POINT = { lat: "41.3", lng: "69.24", accuracy: "12", recordedAt: "2026-12-23T06:58:00.400Z" };
type Row = typeof agentLocations.$inferSelect;
const rows = () => (base.db as never as { select(): { from(t: unknown): Promise<Row[]> } }).select().from(agentLocations);
let id = 0;
const stored = (o: { taken: number | null; received: number; lat?: string; mocked?: boolean; agent?: number; accuracy?: string }) =>
  base.put(agentLocations, {
    id: ++id, tenantId: tenant, agentId: o.agent ?? agentId, lat: o.lat ?? "41.30000000", lng: "69.24000000", accuracy: o.accuracy ?? "10.00",
    batteryLevel: 80, recordedAt: o.taken == null ? null : ago(o.taken), mocked: o.mocked ?? false, createdAt: ago(o.received),
  });

beforeEach(() => {
  process.env.TZ = "UTC";
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  base = memoryDb(TABLES);
  tenant++; agentId++; id = 0;
  base.put(users, { id: agentId, tenantId: tenant, name: "Азиз" });
});
afterEach(() => { vi.useRealTimers(); process.env.TZ = TZ; });

describe("приём точки", () => {
  it("записано всё, что прислал телефон; время получения ставит база", async () => {
    await (await as("agent")).saveLocation({ ...POINT, batteryLevel: 85, mocked: true });
    const [row] = await rows();
    expect(row).toMatchObject({ tenantId: tenant, agentId, batteryLevel: 85, mocked: true });
    expect(row.recordedAt!.toISOString()).toBe("2026-12-23T06:58:00.000Z");
    // created_at держит проверку визита: присланным временем его не подменить.
    expect(Math.abs(row.createdAt.getTime() - row.recordedAt!.getTime())).toBeGreaterThan(MIN);
  });

  it("повтор той же точки (ответ потерялся по дороге) не создаёт вторую строку", async () => {
    const a = await as("agent");
    await a.saveLocation(POINT);
    await a.saveLocation(POINT);
    await a.saveLocations({ points: [POINT, { ...POINT, recordedAt: "2026-12-23T06:59:00.000Z" }, POINT] });
    expect((await rows()).map(r => r.recordedAt!.toISOString())).toEqual(["2026-12-23T06:58:00.000Z", "2026-12-23T06:59:00.000Z"]);
  });

  it("точка коллеги, снятая в ту же секунду, — не повтор", async () => {
    await (await as("agent")).saveLocation(POINT);
    await (await as("agent", agentId + 500)).saveLocation(POINT);
    expect(await rows()).toHaveLength(2);
  });

  it("0,0 — не место: ответ «принято», чтобы телефон не слал её вечно, но строки нет", async () => {
    await expect((await as("agent")).saveLocation({ ...POINT, lat: "0", lng: "0" })).resolves.toEqual({ success: true });
    expect(await rows()).toHaveLength(0);
  });

  it("широта и долгота вне земного шара — отказ", async () => {
    const a = await as("agent");
    await expect(a.saveLocation({ ...POINT, lat: "91" })).rejects.toThrow(/Широта/);
    await expect(a.saveLocation({ ...POINT, lng: "-181" })).rejects.toThrow(/Долгота/);
    await expect(a.saveLocation({ ...POINT, lat: " " })).rejects.toThrow(/Широта/);
  });

  it("курьера, как и раньше, не принимаем", async () => {
    await expect((await as("courier")).saveLocation(POINT)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("время съёмки", () => {
  const now = NOW.getTime();
  const iso = (offset: number) => new Date(now + offset).toISOString();

  it("точка из буфера, снятая три часа назад, — со своим временем", () => {
    expect(takenAt(iso(-180 * MIN), now)).toEqual(ago(180));
  });

  it("спешит на минуту — «сейчас»: в будущем точки не бывает", () => {
    expect(takenAt(iso(MIN), now)).toEqual(NOW);
  });

  it("из будущего, старше недели, мусор — времени нет, но точка остаётся", async () => {
    for (const bad of [iso(60 * MIN), iso(-8 * 24 * 60 * MIN), "не дата", undefined]) expect(takenAt(bad, now)).toBeNull();
    await (await as("agent")).saveLocation({ ...POINT, recordedAt: iso(60 * MIN) });
    expect((await rows()).map(r => r.recordedAt)).toEqual([null]);
  });

  it("часы телефона отстают или спешат — разница вычитается, повтор узнаётся", async () => {
    const a = await as("agent");
    for (const error of [-90 * MIN, 40 * MIN]) { // на телефоне 10:30 или 12:40 вместо полудня
      base = memoryDb(TABLES);
      const taken = iso(error - 10 * MIN);
      await a.saveLocation({ ...POINT, recordedAt: taken, sentAt: iso(error) });
      vi.setSystemTime(now + 3_000); // повтор едет на три секунды дольше
      await a.saveLocations({ points: [{ ...POINT, recordedAt: taken }], sentAt: iso(error) });
      vi.setSystemTime(now);
      expect((await rows()).map(r => r.recordedAt)).toEqual([ago(10)]);
    }
  });

  it("обычное расхождение в минуту не трогаем", async () => {
    await (await as("agent")).saveLocation({ ...POINT, recordedAt: iso(-10 * MIN), sentAt: iso(-MIN) });
    expect((await rows())[0].recordedAt).toEqual(ago(10));
  });
});

describe("точки не мешают работе", () => {
  it("четверть часа за рулём — и визит всё равно отмечается", async () => {
    // iPhone пишет точку каждые 50 м: на 40 км/ч это раз в четыре с половиной секунды.
    base.put(dailyPlans, { id: 1, tenantId: tenant, agentId, shopId: 1, planDate: "2026-12-23", status: "planned" });
    const a = await as("agent");
    for (let i = 0; i < 200; i++) {
      vi.setSystemTime(NOW.getTime() + i * 4_400);
      await a.saveLocation({ ...POINT, recordedAt: new Date(NOW.getTime() + i * 4_400).toISOString() });
    }
    await expect(a.updatePlanStatus({ planId: 1, status: "visited" })).resolves.toEqual({ success: true });
    expect(await rows()).toHaveLength(200);
  });

  it("координаты не вытесняют из ленты событие о заказе", async () => {
    sseBus.emit({ type: "order.changed", tenantId: tenant, data: {} });
    const a = await as("agent");
    for (let i = 0; i < 60; i++) await a.saveLocation({ ...POINT, recordedAt: ago(100 - i).toISOString() });
    // Директор переподключился и спрашивает пропущенное.
    expect(sseBus.getRecentEvents(tenant, 1, NOW.getTime() - 1).map(e => e.type)).toEqual(["order.changed"]);
  });
});

describe("«на связи» — одно на карте, в отчётах и в боте", () => {
  it("четверть часа — на связи; дольше — нет, даже если точка только что доехала", async () => {
    for (const [i, name] of ["Барно", "Вали", "Гуля"].entries()) base.put(users, { id: agentId + i + 1, tenantId: tenant, name, role: "agent", status: "active" });
    stored({ agent: agentId + 1, taken: 14, received: 14 });
    stored({ agent: agentId + 2, taken: 90, received: 1 }); // снята полтора часа назад, приехала сейчас

    const map = buildRoster([1, 2, 3].map(i => ({ id: agentId + i, name: null })), await (await as("supervisor", 1)).getLocations(), NOW.getTime());
    expect(map.rows.map(r => [r.id - agentId, r.state])).toEqual([[1, "online"], [2, "stale"], [3, "silent"]]);

    // Четвёртый — Азиз: точек у него сегодня не было.
    const { answerAgents } = await import("../telegram/answers");
    const { text } = await answerAgents({ tenantId: tenant, lang: "ru", currency: "UZS" } as never, NOW);
    expect([...text.matchAll(/(🟢|🟡|⚪) ?(\d\d:\d\d)?/gu)].map(m => m[0].trim()).sort()).toEqual(["⚪", "⚪", "🟡 10:30", "🟢 11:46"].sort());

    const { reportsRouter } = await import("../reports-router");
    const summary = await reportsRouter.createCaller({
      req: new Request("http://localhost/"), resHeaders: new Headers(), db: base.db,
      user: { id: 1, tenantId: tenant, role: "ceo", status: "active", name: "Д", email: "d@t" },
      tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
    } as never).getDashboardSummary();
    expect(summary).toMatchObject({ totalAgents: 4, activeNow: 1 });
  });
});

/** Ответ сервера глазами браузера: через superjson и в поясе Ташкента. */
async function seenOnMap() {
  const wire = superjson.stringify(await (await as("supervisor", 1)).getLocations());
  process.env.TZ = "Asia/Tashkent";
  return superjson.parse<Awaited<ReturnType<Awaited<ReturnType<typeof as>>["getLocations"]>>>(wire);
}

describe("карта «где все сейчас»", () => {
  it("точка минуту назад — агент на связи, а не «5 ч назад»", async () => {
    stored({ taken: 1, received: 1 });
    const roster = buildRoster([{ id: agentId, name: "Азиз" }], await seenOnMap() as never, NOW.getTime());
    expect(roster.rows[0]).toMatchObject({ at: ago(1), state: "online", name: "Азиз" });
  });

  it("после дороги без связи метка стоит там, где агент сейчас", async () => {
    stored({ taken: 1, received: 1, lat: "41.40000000" });
    for (let i = 0; i < 20; i++) stored({ taken: 180 - i * 2, received: 0, lat: "41.20000000" });
    expect((await seenOnMap()).map(p => p.lat)).toEqual(["41.40000000"]);
  });

  it("по одной точке на человека, свежие сверху; старше суток и чужая компания — нет", async () => {
    stored({ taken: 30, received: 30 });
    stored({ taken: 5, received: 5, agent: agentId + 1, mocked: true });
    stored({ taken: null, received: 7, agent: agentId + 2 }); // старая сборка, времени съёмки нет
    stored({ taken: 3 * 24 * 60, received: 3 * 24 * 60, agent: agentId + 3 });
    base.put(agentLocations, { id: 99, tenantId: tenant + 1, agentId, lat: "40", lng: "70", mocked: false, createdAt: ago(0) });
    const seen = await seenOnMap();
    expect(seen.map(p => [p.agentId - agentId, p.at.toISOString(), p.mocked])).toEqual([
      [1, ago(5).toISOString(), true], [2, ago(7).toISOString(), false], [0, ago(30).toISOString(), false],
    ]);
  });
});

describe("линия дня", () => {
  it("километры на карте — те же, что в «Как прошёл день»: без грубых точек и прыжков", async () => {
    stored({ taken: 60, received: 60, lat: "41.30000000" });
    stored({ taken: 55, received: 55, lat: "41.31000000", accuracy: "1800.00" }); // в подвале
    stored({ taken: 50, received: 50, lat: "41.30500000" });
    stored({ taken: 49, received: 49, lat: "42.30000000" }); // прыжок за сотню километров
    stored({ taken: 40, received: 0, lat: "41.31000000" });  // доехала из буфера
    const trail = await (await as("supervisor", 1)).getTrail({ agentId, date: "2026-12-23" });
    expect(trail.map(p => p.lat)).toEqual(["41.30000000", "41.30500000", "41.31000000"]);
    expect(trail[2].at).toEqual(ago(40));
    const day = await buildGeoDay(base.db, tenant, agentId, "2026-12-23");
    expect(pathLengthKm(trail.map(p => [Number(p.lat), Number(p.lng)]))).toBeCloseTo(day.distanceKm!, 1);
  });
});
