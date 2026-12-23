/**
 * Агент на фоне остальных: выручка, серия дней, лучший за месяц.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Выручка умножалась на число визитов, серия стояла на нуле, пока сегодня нет
 * доставленного заказа, а лучшим агентом месяца мог стать уволенный — за
 * тридцать суток и с возвращённым товаром. Разбор — в services/team-standing.
 *
 * Запросы настоящие — см. helpers/memory-db. Часы стоят: четверг, 24.12.2026,
 * 15:00 по Ташкенту.
 */
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@db/schema";
import { businessDayStart } from "@contracts/business-time";
import { everyTable, memoryDb } from "./helpers/memory-db";
import { streakOf, teamStanding } from "../services/team-standing";

const NOW = new Date("2026-12-24T10:00:00Z");
const [ALI, BEK, VALI, FIRED] = [10, 11, 12, 13];
let mem: ReturnType<typeof memoryDb>;
let next = 1;
const at = (day: string, hour = 10) => new Date(businessDayStart(day).getTime() + hour * 3_600_000);
const sale = (agentId: number, day: string, total: number, over: Record<string, unknown> = {}) => {
  const id = next++;
  mem.put(t.orders, { id, tenantId: 1, orderNumber: `№${id}`, shopId: 1, agentId, status: "delivered", total: String(total), createdAt: at(day), ...over });
  return id;
};
const standing = (id = ALI, now = NOW) => teamStanding(mem.db as never, 1, id, now);

beforeEach(() => {
  next = 1;
  mem = memoryDb(everyTable());
  for (const [id, name, status] of [[ALI, "Али", "active"], [BEK, "Бек", "active"], [VALI, "Вали", "active"], [FIRED, "Уволенный", "inactive"]] as const) {
    mem.put(t.users, { id, tenantId: 1, name, role: "agent", status });
  }
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", status: "active" });
});

describe("неделя", () => {
  it("выручка не умножается на число визитов", async () => {
    sale(ALI, "2026-12-23", 1_000_000);
    for (let i = 0; i < 40; i++) mem.put(t.dailyPlans, { tenantId: 1, agentId: ALI, shopId: 1, planDate: "2026-12-23", status: "visited" });
    expect((await standing()).leaderboard[0]).toEqual({ rank: 1, agentId: ALI, agentName: "Али", orderCount: 1, revenue: 1_000_000 });
  });

  it("сегодня и шесть дней до него, день — ташкентский", async () => {
    sale(ALI, "2026-12-18", 100, { createdAt: new Date(at("2026-12-18", 0).getTime()) });
    sale(ALI, "2026-12-17", 5_000, { createdAt: new Date(at("2026-12-18", 0).getTime() - 1000) });
    expect((await standing()).myStats).toMatchObject({ weeklyOrders: 1, weeklyRevenue: 100 });
  });

  it("возврат уменьшает выручку той недели, когда его провели", async () => {
    const old = sale(ALI, "2026-12-02", 900_000);
    sale(ALI, "2026-12-22", 500_000);
    mem.put(t.returns, { tenantId: 1, returnNumber: "В-1", shopId: 1, orderId: old, agentId: ALI, status: "completed", totalAmount: "200000", createdAt: at("2026-12-23") });
    expect((await standing()).myStats.weeklyRevenue).toBe(300_000);
  });

  it("при равных заказах выше тот, у кого выручка больше; уволенного и чужой организации нет", async () => {
    sale(ALI, "2026-12-23", 100); sale(BEK, "2026-12-23", 900); sale(FIRED, "2026-12-23", 9_000);
    mem.put(t.users, { id: 90, tenantId: 2, name: "Чужой", role: "agent", status: "active" });
    sale(90, "2026-12-23", 9_000, { tenantId: 2 });
    expect((await standing()).leaderboard.map(r => r.agentName)).toEqual(["Бек", "Али", "Вали"]);
  });
});

describe("серия дней", () => {
  const taken = (...days: string[]) => days.forEach(d => sale(ALI, d, 100, { status: "new" }));

  it("сегодня заказов ещё нет — вчерашняя серия цела", async () => {
    taken("2026-12-21", "2026-12-22", "2026-12-23");
    expect((await standing()).myStats.streak).toBe(3);
  });

  it("заказ в счёт с того дня, как взят, а не как привезли", async () => {
    taken("2026-12-23", "2026-12-24");
    expect((await standing()).myStats.streak).toBe(2);
  });

  it("воскресенье серию не рвёт, а пропущенный рабочий день — рвёт", async () => {
    taken("2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2026-12-23"); // 20-е — воскресенье
    expect((await standing()).myStats.streak).toBe(5);
    taken("2026-12-16"); // 17-го ничего
    expect((await standing()).myStats.streak).toBe(5);
  });

  it("отменённый заказ днём работы не считается", async () => {
    taken("2026-12-23");
    sale(ALI, "2026-12-22", 100, { status: "cancelled" });
    expect((await standing()).myStats.streak).toBe(1);
    expect(streakOf(new Set(), NOW)).toBe(0);
  });
});

describe("месяц и достижения", () => {
  it("лучший — за календарный месяц, с вычетом возвратов и без уволенных", async () => {
    sale(FIRED, "2026-12-10", 9_000_000);
    sale(BEK, "2026-11-30", 8_000_000);
    const returned = sale(BEK, "2026-12-05", 3_000_000);
    mem.put(t.returns, { tenantId: 1, returnNumber: "В-1", shopId: 1, orderId: returned, agentId: BEK, status: "completed", totalAmount: "2500000", createdAt: at("2026-12-06") });
    sale(ALI, "2026-12-07", 1_000_000);
    expect((await standing()).topAgent).toEqual({ name: "Али", revenue: 1_000_000 });
  });

  it("первого числа лучшего ещё нет", async () => {
    sale(BEK, "2026-12-30", 8_000_000);
    expect((await standing(ALI, new Date("2027-01-01T04:00:00Z"))).topAgent).toBeNull();
  });

  it("достижения — по доставленным заказам и по серии, без картинок клавиатуры", async () => {
    for (let i = 0; i < 10; i++) sale(ALI, "2026-12-01", 100);
    ["2026-12-21", "2026-12-22", "2026-12-23"].forEach(d => sale(ALI, d, 100, { status: "new" }));
    const { achievements } = await standing();
    expect(achievements.map(a => a.id)).toEqual(["first_order", "orders_10", "streak_3"]);
    expect(JSON.stringify(achievements)).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
