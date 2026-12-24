/**
 * Балл агента: один на его телефоне и у директора, и из тех же полос, что на экране.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Агент с телефоном без разрешения на GPS видел у себя «55 · D», а директор в
 * списке — «25 · F»: список считал подозрительными ВСЕ визиты, если за период нет
 * ни одной точки. Шесть заказов на два визита давали конверсию 300 % и «100 · A»
 * при полосках на 62. Недостача вычиталась из зарплаты без единого слова.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import * as t from "@db/schema";
import { averageScore, hasKpiData } from "@contracts/kpi-score";
import { calculateAgentKpi, calculateSalary, getAgentList } from "../services/kpi";
import { getPeriod } from "../lib/period";
import { everyTable, memoryDb } from "./helpers/memory-db";

const NOW = new Date("2026-12-23T12:00:00Z");
const AGENT = 10, MERCH = 11, COURIER = 12;
let mem: ReturnType<typeof memoryDb>;
let db: never, id = 0;

const period = () => getPeriod("month");
const kpi = (who = AGENT) => { const p = period(); return calculateAgentKpi(db, who, 1, p.periodStart, p.periodEnd); };
const inList = async () => { const p = period(); return (await getAgentList(db, 1, p.periodStart, p.periodEnd)).find(a => a.agentId === AGENT)!; };
const salary = (who: number) => { const p = period(); return calculateSalary(db, who, 1, p.periodStart, p.periodEnd, undefined, false); };
const visit = (who: number, day: number, status = "visited") => mem.put(t.dailyPlans, { id: ++id, tenantId: 1, agentId: who, shopId: 1, planDate: `2026-12-${String(day).padStart(2, "0")}`, status, ...(status === "visited" ? { visitedAt: new Date(Date.UTC(2026, 11, day, 6)) } : {}) });
const order = (total: number, over: Record<string, unknown> = {}) => mem.put(t.orders, { id: ++id, tenantId: 1, orderNumber: `№${id}`, shopId: 1, agentId: AGENT, status: "delivered", paymentMethod: "cash", subtotal: String(total), total: String(total), createdAt: new Date("2026-12-20T06:00:00Z"), deliveredAt: new Date("2026-12-20T09:00:00Z"), firstDeliveredAt: new Date("2026-12-20T09:00:00Z"), ...over });
const shortage = (who: number, amount: number) => mem.put(t.orderShortages, { id: ++id, tenantId: 1, orderId: 1, userId: who, amount: String(amount), createdAt: new Date("2026-12-21T09:00:00Z") });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  id = 100;
  mem = memoryDb(everyTable());
  db = mem.db as never;
  for (const [who, role] of [[AGENT, "agent"], [MERCH, "merchandiser"], [COURIER, "courier"]] as const) {
    mem.put(t.users, { id: who, tenantId: 1, name: role, role, status: "active" });
    mem.put(t.commissions, { id: who, tenantId: 1, userId: who, periodType: "monthly", periodStart: "2026-12-01", periodEnd: "2026-12-31", baseSalary: "3000000", deliveryRate: "1000000" });
  }
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", status: "active", agentId: AGENT });
});
afterEach(() => { vi.useRealTimers(); });

describe("балл", () => {
  it("телефон без GPS: у агента и в списке директора — одно и то же", async () => {
    for (let day = 10; day <= 22; day++) visit(AGENT, day);
    const own = await kpi(), row = await inList();
    expect(own.kpiScore).toBe(55);
    expect({ score: row.kpiScore, grade: row.kpiGrade, suspicious: row.suspiciousVisits }).toEqual({ score: own.kpiScore, grade: own.kpiGrade, suspicious: 0 });
    expect(row.gpsPings).toBe(0); // «без GPS» список по-прежнему показывает — отдельно от балла
  });

  it("настоящая подделка видна обоим", async () => {
    visit(AGENT, 21);
    mem.put(t.shops, { id: 2, tenantId: 1, name: "Далеко", status: "active", agentId: AGENT, gpsLat: "41.3", gpsLng: "69.2" });
    mem.put(t.dailyPlans, { id: ++id, tenantId: 1, agentId: AGENT, shopId: 2, planDate: "2026-12-22", status: "visited", visitedAt: new Date("2026-12-22T06:00:00Z") });
    for (let m = 0; m < 6; m++) mem.put(t.agentLocations, { id: ++id, tenantId: 1, agentId: AGENT, lat: "41.9", lng: "69.9", accuracy: "10", recordedAt: new Date(Date.UTC(2026, 11, 22, 5, 50 + m * 4)), createdAt: new Date(Date.UTC(2026, 11, 22, 5, 50 + m * 4)) });
    const own = await kpi(), row = await inList();
    expect(own.suspiciousVisits).toBe(1);
    expect([row.suspiciousVisits, row.fraudRate, row.kpiScore]).toEqual([own.suspiciousVisits, own.fraudRate, own.kpiScore]);
  });

  it("заказов больше, чем визитов: балл — сумма полос, какими их рисует экран", async () => {
    visit(AGENT, 21); visit(AGENT, 22, "skipped");
    for (let i = 0; i < 6; i++) order(100_000);
    const k = await kpi();
    const bar = (v: number) => Math.max(0, Math.min(100, v));
    const bars = bar(k.visitCompletionRate) * 0.30 + bar((k.revenue / 10_000_000) * 100) * 0.25 + bar((k.orderCount / k.totalPlans) * 100) * 0.20 + bar(100 - k.returnRate) * 0.15 + bar(k.debtCollectionRate) * 0.10;
    expect(k.kpiScore).toBe(Math.round(bars));
    expect(k.kpiScore).toBeLessThan(70);
  });

  it("мерчендайзер, посетивший всё, — «A»: продаж ему не поручали", async () => {
    for (let day = 10; day <= 22; day++) visit(MERCH, day);
    expect(await kpi(MERCH)).toMatchObject({ kpiScore: 100, kpiGrade: "A", visitsOnly: true });
    expect((await kpi()).visitsOnly).toBe(false);
  });

  it("месячная норма сравнивается только с месяцем", async () => {
    mem.put(t.salesTargets, { id: 1, tenantId: 1, userId: AGENT, periodType: "monthly", periodStart: "2026-12-01", periodEnd: "2026-12-31", targetAmount: "10000000" });
    order(5_000_000);
    expect(await kpi()).toMatchObject({ targetRevenue: 10_000_000, targetProgress: 50 });
    for (const name of ["week", "quarter"] as const) {
      const p = getPeriod(name);
      expect(await calculateAgentKpi(db, AGENT, 1, p.periodStart, p.periodEnd), name).toMatchObject({ revenue: 5_000_000, targetRevenue: 0, targetProgress: 0 });
    }
  });

  it("нечего мерить — балла нет, и средний по команде он не тянет вниз", () => {
    const idle = { orderCount: 0, totalPlans: 0, kpiScore: 25 };
    expect(hasKpiData(idle)).toBe(false);
    expect(averageScore([idle, { orderCount: 1, totalPlans: 0, kpiScore: 80 }, { orderCount: 0, totalPlans: 3, kpiScore: 60 }])).toBe(70);
    expect(averageScore([idle])).toBeNull();
  });
});

describe("недостача в зарплате", () => {
  const parts = (s: Awaited<ReturnType<typeof salary>>) => Object.values(s.breakdown).reduce((sum, v) => sum + v, 0);

  it("названа и вместе с остальными частями даёт итог", async () => {
    order(500_000, { courierId: COURIER, deliveryStatus: "delivered" });
    shortage(COURIER, 400_000);
    const s = await salary(COURIER);
    expect(s).toMatchObject({ baseSalary: 3_000_000, deliveryPay: 1_000_000, totalSalary: 3_600_000, cashShortageLeft: 0 });
    expect(s.breakdown.cashShortage).toBe(-400_000);
    expect(parts(s)).toBe(s.totalSalary);
  });

  it("больше начисленного: удержано всё, остаток назван", async () => {
    shortage(AGENT, 3_500_000);
    const s = await salary(AGENT);
    expect(s).toMatchObject({ totalSalary: 0, cashShortageLeft: 500_000 });
    expect(s.breakdown.cashShortage).toBe(-3_000_000);
    expect(parts(s)).toBe(0);
  });

  it("не посчиталась — расчёта нет: молчаливый ноль отдал бы деньги, которых человек не сдал", async () => {
    const { OrderCloseService } = await import("../services/order-close");
    const spy = vi.spyOn(OrderCloseService, "shortageIn").mockRejectedValue(new Error("Lock wait timeout exceeded"));
    await expect(salary(AGENT)).rejects.toThrow("Lock wait timeout");
    spy.mockRestore();
  });
});
