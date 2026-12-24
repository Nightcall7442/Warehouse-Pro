/**
 * Назначенный визит: перенести, передать, снять — и не ставить туда, где закрыто.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Поставленный по ошибке визит убирался только вместе со всем месяцем у всех
 * сразу — и вместе с прошедшими пропусками. Магазин уходил в архив, сотрудника
 * отключали, а визиты оставались. О назначенном человек не узнавал ничего.
 * Повторная галочка в расписании отвечала «внутренней ошибкой». Мерчендайзеру
 * визит назначить было нельзя, а журнал визитов показывал ему чужие.
 *
 * Запросы настоящие — см. helpers/memory-db.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../telegram-router", () => ({ notifyAdmin: async () => {}, tgMessages: {} }));
vi.mock("../services/push-service", () => ({ sendPushToUser: async () => {} }));

import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

const TODAY = "2026-12-24", TOMORROW = "2026-12-25", YESTERDAY = "2026-12-23";
let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const T = 1, AHMAD = 10, BOBUR = 11, FIRED = 12, MERCH = 13, STRANGER = 90;
const ctx = (role: string, id = 1) => ({
  req: new Request("http://localhost/", { method: "POST" }), resHeaders: new Headers(), db,
  user: { id, tenantId: T, role, status: "active", name: "Супервайзер", email: "s@t" }, tenant: { id: T, slug: "t", name: "T", plan: "trial", status: "active" },
}) as never;
const agent = async (role = "supervisor", id = 1) => (await import("../agent-router")).agentRouter.createCaller(ctx(role, id));
const schedule = async () => (await import("../schedule-router")).scheduleRouter.createCaller(ctx("supervisor"));

let id = 0;
const plan = (agentId: number, shopId: number, planDate = TODAY, status = "planned", tenantId = T) => {
  mem.put(t.dailyPlans, { id: ++id, tenantId, agentId, shopId, planDate, status });
  return id;
};
const plans = () => mem.rows(t.dailyPlans).map(p => `${p.agent_id}/${p.shop_id} ${p.plan_date} ${p.status}`).sort();
const notes = () => mem.rows(t.notifications).map(n => `${n.user_id}: ${n.title} — ${n.message}`);
const trace = () => mem.rows(t.auditLog).map(a => `${a.action} ${a.target_id ?? "все"} ${JSON.stringify(a.meta)}`);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T06:00:00Z"), toFake: ["Date"] });
  id = 100;
  mem = memoryDb(everyTable());
  db = mem.db as never;
  for (const [uid, name, role, status, tenantId] of [
    [1, "Супервайзер", "supervisor", "active", T], [AHMAD, "Ахмад", "agent", "active", T], [BOBUR, "Бобур", "agent", "active", T],
    [FIRED, "Дилшод", "agent", "inactive", T], [MERCH, "Мадина", "merchandiser", "active", T], [STRANGER, "Чужой", "agent", "active", 2],
  ] as const) mem.put(t.users, { id: uid, tenantId, name, role, status, email: `${uid}@t` });
  for (const [sid, name, status, tenantId] of [
    [1, "Барака", "active", T], [2, "Нур", "active", T], [3, "Олма", "active", T], [4, "Файз", "active", T], [8, "Закрыт", "inactive", T], [90, "Чужой", "active", 2],
  ] as const) mem.put(t.shops, { id: sid, tenantId, name, status, debt: "0" });
});
afterEach(() => { vi.useRealTimers(); });

describe("назначить", () => {
  it("одно сообщение на расстановку, повтор не удваивает и второй раз не сообщает", async () => {
    const api = await agent();
    expect(await api.createPlans({ agentId: AHMAD, shopIds: [1, 2, 3, 3], planDate: TOMORROW })).toEqual({ created: 3, skipped: 0, closed: 0, notFound: 0 });
    expect(await api.createPlans({ agentId: AHMAD, shopIds: [1, 2, 3], planDate: TOMORROW })).toMatchObject({ created: 0, skipped: 3 });
    expect(plans()).toEqual(["10/1 2026-12-25 planned", "10/2 2026-12-25 planned", "10/3 2026-12-25 planned"]);
    expect(notes()).toEqual(["10: Вам назначены визиты — 3 визита на 25.12"]);
  });

  it("по одному: второй такой же на тот же день — отказ словами, а не второй визит", async () => {
    const api = await agent();
    const one = await api.createPlan({ agentId: AHMAD, shopId: 1, planDate: TODAY });
    expect(mem.rows(t.dailyPlans)).toMatchObject([{ id: one.id, agent_id: AHMAD, shop_id: 1, created_by: 1 }]);
    await expect(api.createPlan({ agentId: AHMAD, shopId: 1, planDate: TODAY })).rejects.toThrow("уже существует");
    await expect(api.createPlan({ agentId: AHMAD, shopId: 90, planDate: TODAY })).rejects.toThrow("Магазин не найден");
    await expect(api.createPlans({ agentId: AHMAD, shopIds: [90], planDate: TODAY })).rejects.toThrow("Ни один из выбранных магазинов не найден");
    await expect(api.createPlans({ agentId: AHMAD, shopIds: [1], planDate: "не дата" })).rejects.toThrow("День задаётся как ГГГГ-ММ-ДД");
  });

  it("закрытому магазину и чужому визит не ставится, и это сказано числом", async () => {
    expect(await (await agent()).createPlans({ agentId: AHMAD, shopIds: [1, 8, 90], planDate: TODAY })).toEqual({ created: 1, skipped: 0, closed: 1, notFound: 1 });
    expect(plans()).toEqual(["10/1 2026-12-24 planned"]);
  });

  it("все выбранные закрыты или сотрудник отключён — отказ словами", async () => {
    const api = await agent();
    await expect(api.createPlans({ agentId: AHMAD, shopIds: [8], planDate: TODAY })).rejects.toThrow("Выбранные магазины в архиве — визиты туда не назначить");
    await expect(api.createPlan({ agentId: AHMAD, shopId: 8, planDate: TODAY })).rejects.toThrow("Магазин в архиве — визит туда не назначить");
    await expect(api.createPlans({ agentId: FIRED, shopIds: [1], planDate: TODAY })).rejects.toThrow("Сотрудник отключён — визиты ему не назначить");
    await expect(api.createPlans({ agentId: STRANGER, shopIds: [1], planDate: TODAY })).rejects.toThrow("Сотрудник не найден в вашей организации");
    expect(plans()).toEqual([]);
  });

  it("мерчендайзер — в списке тех, кому назначают; отключённых и чужих там нет", async () => {
    const api = await agent();
    expect((await api.listVisitors()).map(v => `${v.name} ${v.role}`)).toEqual(["Ахмад agent", "Бобур agent", "Мадина merchandiser"]);
    expect(await api.createPlan({ agentId: MERCH, shopId: 1, planDate: TODAY })).toEqual({ id: expect.any(Number) });
    expect(plans()).toEqual(["13/1 2026-12-24 planned"]);
  });

  it("за прошедший день сообщать не о чем", async () => {
    await (await agent()).createPlans({ agentId: AHMAD, shopIds: [1], planDate: YESTERDAY });
    expect(notes()).toEqual([]);
  });
});

describe("перенести и передать", () => {
  it("на другой день: сотрудник узнаёт, что и куда", async () => {
    const one = plan(AHMAD, 1);
    expect(await (await agent()).movePlans({ planIds: [one], planDate: TOMORROW })).toEqual({ moved: 1, skipped: 0 });
    expect(plans()).toEqual(["10/1 2026-12-25 planned"]);
    expect(notes()).toEqual(["10: Визиты перенесены на 25.12 — Барака"]);
    expect(trace()).toEqual(['plans.moved 10 {"count":1}']);
  });

  it("другому сотруднику: узнают оба", async () => {
    const ids = [1, 2, 3, 4].map(shop => plan(AHMAD, shop));
    await (await agent()).movePlans({ planIds: ids, agentId: BOBUR });
    expect(plans()).toEqual(["11/1 2026-12-24 planned", "11/2 2026-12-24 planned", "11/3 2026-12-24 planned", "11/4 2026-12-24 planned"]);
    expect(notes()).toEqual(["11: Вам назначены визиты — 4 визита на 24.12", "10: Визиты переданы другому сотруднику — Барака, Нур, Олма и ещё 1"]);
  });

  it("отмеченное и прошедшее не двигается, стоящее там не удваивается", async () => {
    const ids = [plan(AHMAD, 1), plan(AHMAD, 2, TODAY, "visited"), plan(AHMAD, 3, YESTERDAY), plan(AHMAD, 4)];
    plan(BOBUR, 4);
    expect(await (await agent()).movePlans({ planIds: ids, agentId: BOBUR })).toEqual({ moved: 1, skipped: 1 });
    expect(plans()).toEqual(["10/2 2026-12-24 visited", "10/3 2026-12-23 planned", "10/4 2026-12-24 planned", "11/1 2026-12-24 planned", "11/4 2026-12-24 planned"]);
  });

  it("два визита в один магазин, сдвинутые на один день, не становятся двумя", async () => {
    const ids = [plan(AHMAD, 1, TODAY), plan(AHMAD, 1, TOMORROW)];
    expect(await (await agent()).movePlans({ planIds: ids, planDate: "2026-12-26" })).toEqual({ moved: 1, skipped: 1 });
  });

  it("всё, что впереди у сотрудника, — одним действием", async () => {
    plan(AHMAD, 1, YESTERDAY); plan(AHMAD, 1); plan(AHMAD, 2, "2026-12-30"); plan(AHMAD, 3, TODAY, "visited");
    expect(await (await agent()).movePlans({ fromAgentId: AHMAD, agentId: BOBUR })).toEqual({ moved: 2, skipped: 0 });
    expect(plans()).toEqual(["10/1 2026-12-23 planned", "10/3 2026-12-24 visited", "11/1 2026-12-24 planned", "11/2 2026-12-30 planned"]);
    expect(notes()[0]).toBe("11: Вам назначены визиты — 2 визита на 24.12 – 30.12");
  });

  it("заболел до пятницы: уходят дни болезни, остальное остаётся за ним", async () => {
    for (const day of [YESTERDAY, TODAY, "2026-12-25", "2026-12-26", "2026-12-28"]) plan(AHMAD, 1, day);
    const api = await agent();
    expect(await api.movePlans({ fromAgentId: AHMAD, agentId: BOBUR, from: TODAY, to: "2026-12-25" })).toEqual({ moved: 2, skipped: 0 });
    // Отпуск со следующей недели: до него человек работает сам.
    expect(await api.movePlans({ fromAgentId: AHMAD, agentId: MERCH, from: "2026-12-28", to: "2026-12-31" })).toEqual({ moved: 1, skipped: 0 });
    expect(plans()).toEqual(["10/1 2026-12-23 planned", "10/1 2026-12-26 planned", "11/1 2026-12-24 planned", "11/1 2026-12-25 planned", "13/1 2026-12-28 planned"]);
    await expect(api.movePlans({ fromAgentId: AHMAD, agentId: BOBUR, from: "2026-12-20", to: YESTERDAY })).rejects.toThrow("Эти визиты уже отмечены, сняты или прошли");
  });

  it("в прошлое, отключённому, чужое — отказ", async () => {
    const one = plan(AHMAD, 1), foreign = plan(STRANGER, 90, TODAY, "planned", 2);
    const api = await agent();
    await expect(api.movePlans({ planIds: [one], planDate: YESTERDAY })).rejects.toThrow("Перенести визит можно на сегодня или на будущий день");
    await expect(api.movePlans({ planIds: [one], agentId: FIRED })).rejects.toThrow("Сотрудник отключён — визиты ему не назначить");
    await expect(api.movePlans({ planIds: [foreign], agentId: BOBUR })).rejects.toThrow("Эти визиты уже отмечены, сняты или прошли");
    await expect(api.movePlans({ planIds: [one] })).rejects.toThrow("Выберите новый день или другого сотрудника");
    expect(plans()).toEqual(["10/1 2026-12-24 planned", "90/90 2026-12-24 planned"]);
  });
});

describe("снять", () => {
  it("только запланированное с сегодняшнего дня; сотрудник узнаёт, в журнале след", async () => {
    const ids = [plan(AHMAD, 1), plan(AHMAD, 2, TODAY, "visited"), plan(AHMAD, 3, YESTERDAY), plan(STRANGER, 90, TODAY, "planned", 2)];
    expect(await (await agent()).removePlans({ planIds: ids })).toEqual({ removed: 1, kept: 3 });
    expect(plans()).toEqual(["10/2 2026-12-24 visited", "10/3 2026-12-23 planned", "90/90 2026-12-24 planned"]);
    expect(notes()).toEqual(["10: Визиты сняты — Барака"]);
    expect(trace()).toEqual(['plans.removed 10 {"count":1}']);
  });

  it("снимать нечего — так и сказано", async () => {
    await expect((await agent()).removePlans({ planIds: [plan(AHMAD, 1, TODAY, "skipped")] })).rejects.toThrow("Эти визиты уже отмечены, сняты или прошли");
  });
});

describe("магазин закрыли, сотрудника отключили", () => {
  const BEFORE = () => { plan(AHMAD, 1, YESTERDAY); plan(AHMAD, 1, TODAY, "visited"); plan(AHMAD, 1, TOMORROW); plan(BOBUR, 1, TODAY); plan(AHMAD, 2, TODAY); };

  it("в архив — визиты туда сняты у всех, прошедшие и отмеченные целы", async () => {
    BEFORE();
    const { archiveShops } = await import("../services/shop-archive");
    expect(await archiveShops(T, [1], 1, "закрылся")).toMatchObject({ archived: 1, visits: 2 });
    expect(plans()).toEqual(["10/1 2026-12-23 planned", "10/1 2026-12-24 visited", "10/2 2026-12-24 planned"]);
  });

  it.each([
    ["отключить", (api: { deactivate: (i: { id: number }) => Promise<unknown> }) => api.deactivate({ id: AHMAD })],
    ["статус в карточке", (api: { update: (i: { id: number; status: "inactive" }) => Promise<unknown> }) => api.update({ id: AHMAD, status: "inactive" })],
    ["передать вход и отключить", (api: { transferCredentials: (i: { id: number; email: string; password: string; deactivate: boolean }) => Promise<unknown> }) => api.transferCredentials({ id: AHMAD, email: "n@t.uz", password: "Proverka-2026", deactivate: true })],
  ])("%s — его визиты впереди сняты, чужие и прошедшие целы", async (_name, act) => {
    BEFORE();
    const { userRouter } = await import("../user-router");
    await act(userRouter.createCaller(ctx("ceo", 2)) as never);
    expect(plans()).toEqual(["10/1 2026-12-23 planned", "10/1 2026-12-24 visited", "11/1 2026-12-24 planned"]);
  });

  it("поправить телефон или роль — визиты на месте", async () => {
    BEFORE();
    const { userRouter } = await import("../user-router");
    await userRouter.createCaller(ctx("ceo", 2)).update({ id: AHMAD, phone: "+998901112233" });
    expect(plans()).toHaveLength(5);
  });
});

describe("расписание", () => {
  const cell = (agentId: number, shopId: number, dayOfWeek: number) => mem.put(t.visitSchedules, { id: ++id, tenantId: T, agentId, shopId, dayOfWeek, active: true, createdBy: 1 });
  const FRIDAY = 5; // 25.12.2026

  it("та же галочка второй раз — спокойный ответ с тем же номером", async () => {
    const api = await schedule();
    const first = await api.create({ agentId: AHMAD, shopId: 1, dayOfWeek: 2 });
    expect(await api.create({ agentId: AHMAD, shopId: 1, dayOfWeek: 2 })).toEqual(first);
    expect(first.id).toBeGreaterThan(0);
    expect(mem.rows(t.visitSchedules)).toHaveLength(1);
    await expect(api.create({ agentId: AHMAD, shopId: 8, dayOfWeek: 2 })).rejects.toThrow("Магазин не найден в вашей организации");
  });

  it("в планы не попадают закрытый магазин и отключённый сотрудник; сообщение одно", async () => {
    cell(AHMAD, 1, FRIDAY); cell(AHMAD, 2, 6); cell(AHMAD, 8, FRIDAY); cell(FIRED, 1, FRIDAY);
    expect(await (await schedule()).generatePlans({ startDate: TODAY, endDate: "2026-12-31" })).toEqual({ created: 2, skipped: 0 });
    expect(plans()).toEqual(["10/1 2026-12-25 planned", "10/2 2026-12-26 planned"]);
    expect(notes()).toEqual(["10: Вам назначены визиты — 2 визита на 25.12 – 26.12"]);
  });

  it("месяц по расписанию: закрытый магазин не считается", async () => {
    cell(AHMAD, 1, FRIDAY); cell(AHMAD, 8, FRIDAY);
    expect(await (await schedule()).planMonth({ agentId: AHMAD, month: "2027-01" })).toMatchObject({ created: 5, shops: 1, fromTemplate: true });
    expect(notes()).toEqual(["10: Вам назначены визиты — 5 визитов на 01.01 – 29.01"]);
  });

  it("месяц показывает мерчендайзера и отключённого — по имени", async () => {
    plan(FIRED, 1, YESTERDAY); plan(MERCH, 1);
    const { rows } = await (await schedule()).monthOverview({ month: "2026-12" });
    expect(rows.map(r => `${r.agentName} ${r.planned}${r.active ? "" : " отключён"}`)).toEqual(["Ахмад 0", "Бобур 0", "Мадина 1", "Дилшод 1 отключён"]);
  });
});

describe("очистить месяц", () => {
  const MONTH = () => { plan(AHMAD, 1, "2026-12-10"); plan(AHMAD, 1, TODAY); plan(AHMAD, 2, TODAY, "visited"); plan(BOBUR, 3, "2026-12-30"); plan(BOBUR, 3, "2027-01-05"); };

  it("прошедшие пропуски остаются — иначе невыполненный план станет выполненным", async () => {
    MONTH();
    expect(await (await schedule()).clearMonth({ month: "2026-12" })).toEqual({ deleted: 2, kept: 2 });
    expect(plans()).toEqual(["10/1 2026-12-10 planned", "10/2 2026-12-24 visited", "11/3 2027-01-05 planned"]);
    expect(trace()).toEqual(['plans.month_cleared все {"month":"2026-12","count":2}']);
  });

  it("у одного сотрудника — только у него, и в журнале видно, у кого", async () => {
    MONTH();
    expect(await (await schedule()).clearMonth({ month: "2026-12", agentId: BOBUR })).toEqual({ deleted: 1, kept: 0 });
    expect(trace()).toEqual(['plans.month_cleared 11 {"month":"2026-12","count":1}']);
  });

  it("прошедший месяц — история", async () => {
    await expect((await schedule()).clearMonth({ month: "2026-11" })).rejects.toThrow("Месяц уже прошёл — его визиты остаются историей");
  });
});

describe("журнал визитов", () => {
  const log = async (role: string, who: number, agentId?: number) => {
    const { reportsRouter } = await import("../reports-router");
    return (await reportsRouter.createCaller(ctx(role, who)).getVisitsLog({ dateFrom: "2026-12-01", dateTo: "2026-12-31", agentId })).map(r => r.agentName);
  };
  it("мерчендайзер видит свои визиты, начальник — все", async () => {
    plan(MERCH, 1); plan(AHMAD, 2);
    expect(await log("merchandiser", MERCH)).toEqual(["Мадина"]);
    expect(await log("merchandiser", MERCH, AHMAD)).toEqual([]);
    expect((await log("supervisor", 1)).sort()).toEqual(["Ахмад", "Мадина"]);
  });
});

describe("бот: «Мой план» и план команды", () => {
  const ask = async (agentId?: number) => (await import("../telegram/answers")).answerPlans({ tenantId: T, lang: "ru", currency: "сум", agentId } as never);
  it("в сообщение влезли не все — сказано, сколько осталось, и считаются все", async () => {
    for (let n = 1; n <= 40; n++) {
      mem.put(t.shops, { id: 200 + n, tenantId: T, name: `Точка ${n}`, status: "active", debt: "0" });
      plan(AHMAD, 200 + n, TODAY, n > 38 ? "visited" : "planned");
    }
    const { text } = await ask(AHMAD);
    // Было: «0 из 30» — ни десяти магазинов, ни двух посещённых в ответе не было.
    expect(text).toContain("2 из 40");
    expect(text).toContain("Точка 30");
    expect(text).not.toContain("Точка 31");
    expect(text).toMatch(/и ещё 10\s*$/);
  });

  it("у руководителя в ответе все, у кого сегодня визиты, а не первые двенадцать по алфавиту", async () => {
    for (let n = 1; n <= 20; n++) {
      mem.put(t.users, { id: 300 + n, tenantId: T, name: `Агент ${String(n).padStart(2, "0")}`, role: "agent", status: "active", email: `a${n}@t` });
      plan(300 + n, 1);
    }
    const { text } = await ask();
    expect(text.match(/^• /gm)).toHaveLength(20);
    expect(text).not.toContain("и ещё");
  });
});
