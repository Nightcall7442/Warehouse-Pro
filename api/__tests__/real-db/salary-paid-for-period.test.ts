/**
 * Зарплата за прошлый месяц не выдаётся дважды.
 *
 * Сентябрь платят в октябре. Выплата помнила только дату выдачи и гасила
 * октябрь: в сентябре остаток не менялся, и «Выдать всем» выдавало его снова.
 *
 * Нарочная поломка: убери forDay из recordPayout — упадёт первый тест; верни
 * в myPayouts одно условие paidForPeriod — «подтвердить».
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import * as schema from "@db/schema";
import { ctxFor, hasRealDb, connectRealDb, closeRealDb, truncateAll, seed, type ServiceDb, type Seeded } from "./harness";
import { getPeriod } from "../../lib/period";

let current: ServiceDb;
vi.mock("../../queries/connection", () => ({ getDb: () => current, getPool: () => null }));

describe.skipIf(!hasRealDb)("выплата относится к своему периоду", () => {
  let s: Seeded;
  beforeAll(async () => { current = await connectRealDb(); }, 180_000);
  afterAll(async () => { await closeRealDb(); });
  beforeEach(async () => { await truncateAll(); s = await seed(); });

  const as = async (userId: number, role: string) =>
    (await import("../../kpi-router")).kpiRouter.createCaller(ctxFor(current, s.tenantId, userId, role as never));
  const sums = (rows: Array<{ amount: string }>) => rows.map(r => Number(r.amount));

  it("выданное сегодня за прошлый месяц гасит прошлый, а не текущий", async () => {
    const ceo = await as(s.agentId, "ceo");
    await ceo.recordPayout({ userId: s.courierId, amount: "500", period: "month", offset: 1 });
    await ceo.recordPayout({ userId: s.courierId, amount: "70", kind: "advance" });

    expect(sums(await ceo.payouts({ period: "month", offset: 1 }))).toEqual([500]);
    expect(sums(await ceo.payouts({ period: "month", offset: 0 }))).toEqual([70]);
    expect(sums(await ceo.payouts({ period: "month", offset: 2 }))).toEqual([]);
  });

  it("запись без периода (до миграции) остаётся в месяце выдачи", async () => {
    const paidAt = getPeriod("month", 1).periodStart;
    await current.insert(schema.salaryPayouts).values({ tenantId: s.tenantId, userId: s.courierId, amount: "300", paidAt, createdBy: s.agentId });
    const ceo = await as(s.agentId, "ceo");
    expect(sums(await ceo.payouts({ period: "month", offset: 1 }))).toEqual([300]);
    expect(sums(await ceo.payouts({ period: "month", offset: 0 }))).toEqual([]);
  });

  it("сотрудник видит и может подтвердить выданное за прошлый месяц, но в текущий оно не входит", async () => {
    const ceo = await as(s.agentId, "ceo");
    const { id } = await ceo.recordPayout({ userId: s.courierId, amount: "500", period: "month", offset: 1 });
    await ceo.recordPayout({ userId: s.courierId, amount: "70", kind: "advance" });

    const me = await as(s.courierId, "courier");
    const mine = await me.myPayouts({ period: "month", offset: 0 });
    expect(mine.map(p => [Number(p.amount), p.inPeriod]).sort()).toEqual([[500, false], [70, true]]);
    await me.confirmPayout({ id });
    expect((await me.myPayouts({ period: "month", offset: 0 })).find(p => p.id === id)!.confirmedAt).not.toBeNull();
  });
});
