/**
 * Норма месяца: одна на человека и одна и та же на всех экранах.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Супервайзер правил норму с телефона — заводилась вторая. Агент видел
 *     прежние 50 млн, прогноз считал от новых 30, сводка складывала 80 и
 *     продажи агента — дважды.
 *   · Норму не завели на декабрь: у директора действовала ноябрьская, агент
 *     читал «норма не назначена».
 *   · Норму нельзя было снять: сохранили пустую строку — старая осталась.
 *   · «Визиты 80 %» при норме 80 % показывались как выполненные на 80, а не на
 *     100; не наступившие визиты месяца считались несделанными.
 *   · «Нужно в день» у агента делилось на календарные дни, у директора — на
 *     рабочие.
 *
 * Запросы выполняет база (helpers/memory-db), «сегодня» — среда 23.12.2026.
 *
 * Нарочная поломка: в saveNorm не ищи существующую; в normsOf убери desc(id);
 * сними isEmptyNorm; не передавай month в actualsForTargets; убери «по сегодня»
 * из визитов.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  agentLocations, dailyPlans, orderItems, orders, payments, products, returnItems, returns, salesTargets, shops, users, visitReports,
} from "@db/schema";
import { quotaOverall, quotaPart } from "@contracts/plan-forecast";
import { memoryDb } from "./helpers/memory-db";

const TABLES = [agentLocations, dailyPlans, orderItems, orders, payments, products, returnItems, returns, salesTargets, shops, users, visitReports];
let base = memoryDb(TABLES);
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));
vi.mock("../lib/rate-limit", async () => (await import("./helpers/rate-limit-mock")).rateLimitMock());

// Кэш отчётов живёт в процессе: у каждого теста своя организация.
let tenant = 500;
const AGENT = 10, OTHER = 11, FIRED = 12, FOREIGN = 90;
const DEC = { periodStart: "2026-12-01", periodEnd: "2026-12-31" };

const ctx = (role: string, id: number) => ({
  req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db: base.db,
  user: { id, tenantId: tenant, role, status: "active", name: "А", email: "a@t" },
  tenant: { id: tenant, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const boss = async () => (await import("../sales-target-router")).salesTargetRouter.createCaller(ctx("supervisor", 1));
const agent = async () => (await import("../sales-target-router")).salesTargetRouter.createCaller(ctx("agent", AGENT));
const kpi = async () => (await import("../kpi-router")).kpiRouter.createCaller(ctx("supervisor", 1)).agentDetail({ agentId: AGENT, period: "month" });

let id = 0;
const norm = (o: Partial<typeof salesTargets.$inferInsert> & { start?: string } = {}) => {
  const { start = "2026-12-01", ...row } = o;
  base.put(salesTargets, { id: ++id, tenantId: tenant, userId: AGENT, periodType: "monthly", periodStart: start, periodEnd: start.slice(0, 8) + "30", targetAmount: "0.00", ...row });
};
const sale = (total: string, at: string, who = AGENT) =>
  base.put(orders, { id: ++id, tenantId: tenant, agentId: who, shopId: 1, orderNumber: `ORD-${id}`, status: "delivered", total, createdAt: new Date(at) });
const visit = (day: string, status: string) => base.put(dailyPlans, { id: ++id, tenantId: tenant, agentId: AGENT, shopId: 1, planDate: day, status });
const saved = () => (base.db as never as { select(): { from(t: unknown): Promise<(typeof salesTargets.$inferSelect)[]> } }).select().from(salesTargets);

/** Что о норме агента говорят все экраны сразу. */
async function everywhere() {
  const b = await boss();
  const [mine, forecast, summary, list, detail] = [await (await agent()).myQuota(), await b.forecast(), await b.summary(), await b.list({ periodType: "monthly" }), await kpi()];
  return {
    agent: mine?.revenue.target ?? null,
    forecast: forecast.agents.find(a => a.userId === AGENT)?.plan ?? null,
    summary: summary.filter(s => s.userId === AGENT).map(s => Number(s.targetAmount)),
    list: list.filter(r => r.userId === AGENT).map(r => Number(r.targetAmount)),
    kpi: detail.targetRevenue,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T07:00:00Z"), toFake: ["Date"] });
  base = memoryDb(TABLES);
  tenant++; id = 0;
  const person = (pid: number, name: string, role: string, status = "active", tenantId = tenant) => base.put(users, { id: pid, tenantId, name, role, status });
  person(1, "Шеф", "supervisor"); person(AGENT, "Азиз", "agent"); person(OTHER, "Барно", "agent"); person(FIRED, "Вали", "agent", "inactive");
  person(FOREIGN, "ЧУЖОЙ", "agent", "active", 9_999);
});
afterEach(() => { vi.useRealTimers(); });

describe("правка нормы", () => {
  const fromPhone = (targetAmount: number, visitTarget?: number) => ({ userId: AGENT, periodType: "monthly" as const, ...DEC, targetAmount, visitTarget });

  it("с телефона дважды — одна норма, и все видят последнюю", async () => {
    const b = await boss();
    const first = await b.upsert(fromPhone(50_000_000));
    const second = await b.upsert(fromPhone(30_000_000));
    expect(second.id).toBe(first.id);
    expect(await saved()).toHaveLength(1);
    expect(await everywhere()).toEqual({ agent: 30_000_000, forecast: 30_000_000, summary: [30_000_000], list: [30_000_000], kpi: 30_000_000 });
  });

  it("телефон не знает про норму заказов — и не стирает её", async () => {
    const b = await boss();
    await b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, targetAmount: 50_000_000, orderCountTarget: 120, visitTarget: 90 }] });
    await b.upsert(fromPhone(30_000_000));
    expect((await (await agent()).myQuota())).toMatchObject({ revenue: { target: 30_000_000 }, orders: { target: 120 }, visits: { target: 90 } });
  });

  it("на сайте поправили одно число — остальные целы", async () => {
    const b = await boss();
    await b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, targetAmount: 50_000_000, visitTarget: 90 }] });
    expect(await b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, orderCountTarget: 100 }] })).toMatchObject({ created: 0, updated: 1 });
    expect((await saved())[0]).toMatchObject({ targetAmount: "50000000.00", orderCountTarget: 100, visitTarget: "90.00" });
  });

  it("чужой сотрудник — отказ, и половина команды с новой нормой не остаётся", async () => {
    const b = await boss();
    await expect(b.upsert({ ...fromPhone(1), userId: FOREIGN })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, targetAmount: 5 }, { userId: FOREIGN, targetAmount: 5 }] })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await saved()).toHaveLength(0);
  });
});

describe("какая норма действует", () => {
  it("накопленные дубли: последняя, а продажи агента посчитаны один раз", async () => {
    norm({ targetAmount: "50000000.00" });
    norm({ targetAmount: "30000000.00" });
    sale("12000000.00", "2026-12-10T06:00:00Z");
    expect(await everywhere()).toEqual({ agent: 30_000_000, forecast: 30_000_000, summary: [30_000_000], list: [30_000_000], kpi: 30_000_000 });
    expect((await (await boss()).summary()).map(s => [s.actualAmount, s.revenueCompletion])).toEqual([["12000000.00", 40]]);
  });

  it("на декабрь не завели — и агенту, и директору ноябрьская, с декабрьскими продажами", async () => {
    norm({ start: "2026-11-01", targetAmount: "20000000.00" });
    sale("19000000.00", "2026-11-10T06:00:00Z");
    sale("5000000.00", "2026-12-10T06:00:00Z");
    expect(await (await agent()).myQuota()).toMatchObject({ revenue: { target: 20_000_000, actual: 5_000_000, pct: 25 }, since: "2026-11-01", month: "2026-12-01" });
    const [line] = (await (await boss()).forecast()).agents.filter(a => a.userId === AGENT);
    expect([line.plan, line.fact, line.planStart]).toEqual([20_000_000, 5_000_000, "2026-11-01"]);
    expect((await (await boss()).summary())[0]).toMatchObject({ actualAmount: "5000000.00", revenueCompletion: 25 });
  });

  it("сводка за прошлый месяц — его норма и его продажи", async () => {
    norm({ start: "2026-11-01", targetAmount: "20000000.00" });
    norm({ start: "2026-12-01", targetAmount: "30000000.00" });
    sale("19000000.00", "2026-11-10T06:00:00Z");
    sale("5000000.00", "2026-12-10T06:00:00Z");
    expect(await (await boss()).summary({ month: "2026-11" })).toMatchObject([{ targetAmount: "20000000.00", actualAmount: "19000000.00", since: "2026-11-01" }]);
  });

  it("норму сняли — её нет нигде, и ноябрьская не оживает", async () => {
    norm({ start: "2026-11-01", targetAmount: "20000000.00" });
    const b = await boss();
    await b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, targetAmount: 30_000_000, orderCountTarget: 10, visitTarget: 80 }] });
    await b.bulkUpsert({ ...DEC, targets: [{ userId: AGENT, targetAmount: 0, orderCountTarget: null, visitTarget: null }] });
    expect(await everywhere()).toEqual({ agent: null, forecast: null, summary: [], list: [20_000_000], kpi: 0 });
  });

  it("норма на один магазин — не норма человека; уволенного в сводке нет", async () => {
    norm({ targetAmount: "30000000.00" });
    norm({ targetAmount: "1000000.00", shopId: 7 });
    norm({ targetAmount: "40000000.00", userId: FIRED });
    expect((await (await boss()).summary()).map(s => [s.userName, Number(s.targetAmount)])).toEqual([["Азиз", 30_000_000]]);
    expect((await (await agent()).myQuota())?.revenue.target).toBe(30_000_000);
  });
});

describe("сколько выполнено", () => {
  it("визиты: 8 из 10 при норме 80 % — норма закрыта; завтрашние не в счёт", async () => {
    norm({ visitTarget: "80.00" });
    for (let i = 1; i <= 8; i++) visit("2026-12-21", "visited");
    visit("2026-12-22", "skipped"); visit("2026-12-23", "planned");
    for (let i = 0; i < 10; i++) visit("2026-12-24", "planned");
    const mine = await (await agent()).myQuota();
    expect(mine!.visits).toEqual({ target: 80, actual: 80, pct: 100 });
    expect((await (await boss()).summary())[0]).toMatchObject({ actualVisitPct: "80.00", visitCompletion: 100 });
  });

  it("рабочие дни у агента — те же, что в прогнозе директора", async () => {
    norm({ targetAmount: "30000000.00" });
    const mine = await (await agent()).myQuota(), { days } = await (await boss()).forecast();
    expect(mine!.workDays).toEqual(days);
    // 23.12.2026: Пн–Сб в декабре 27, прошло 20, осталось 7.
    expect(days).toEqual({ total: 27, passed: 20, left: 7 });
  });

  it("норма целиком: незаданная часть не тянет вниз", () => {
    const none = quotaPart(0, 0);
    expect(quotaOverall({ revenue: quotaPart(30, 30), orders: none, visits: none })).toBe(100);
    expect(quotaOverall({ revenue: quotaPart(15, 30), orders: quotaPart(20, 10), visits: none })).toBe(69); // (50·50 + 100·30) / 80
    expect(quotaOverall({ revenue: none, orders: none, visits: none })).toBeNull();
  });
});
