import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("drizzle-orm", () => ({
  eq:  (col: unknown, val: unknown) => ({ __kind: "eq", col, val }),
  gte: (col: unknown, val: unknown) => ({ __kind: "gte", col, val }),
  lte: (col: unknown, val: unknown) => ({ __kind: "lte", col, val }),
  and: (...conds: unknown[]) => ({ __kind: "and", conds }),
  desc: (col: unknown) => ({ __kind: "desc", col }),
  // Признак «у визита был заказ» в getPlans (services/no-order-visits.ts):
  // фрагмент с псевдонимом таблицы (sql.raw) и приведением к boolean (mapWith).
  sql: Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const node = { __kind: "sql", strings, values, mapWith: () => node };
      return node;
    },
    { raw: (text: string) => ({ __kind: "raw", text }) },
  ),
  isNull: (col: unknown) => ({ __kind: "isNull", col }),
  inArray: (col: unknown, vals: unknown[]) => ({ __kind: "inArray", col, vals }),
}));

vi.mock("../telegram-router", () => ({
  notifyAdmin: vi.fn(async () => {}),
  tgMessages: { newOrder: vi.fn(() => "mock message") },
}));

vi.mock("../lib/feature-gating", () => ({
  hasSubscriptionAccess: vi.fn(async () => true),
  checkSubscriptionAccess: vi.fn(async () => true),
  invalidateSubscriptionAccess: vi.fn(),
}));

vi.mock("../lib/rate-limit", async () => (await import("./helpers/rate-limit-mock")).rateLimitMock());

vi.mock("../lib/sse", () => ({
  sseBus: { emit: vi.fn() },
}));

vi.mock("../lib/sanitize", () => ({
  sanitizeString: (s: string) => s.replace(/<[^>]*>/g, "").trim(),
}));

import { agentLocations, dailyPlans, shops, users } from "@db/schema";
import { makeConditionEvaluator } from "./helpers/fake-conditions";

// ── Fake tables ──────────────────────────────────────────────────────────────
interface FakeUser { id: number; tenantId: number; name: string; email: string; role: string; status: string; }
interface FakeShop { id: number; tenantId: number; name: string; city: string; address: string; debt: string; status: string; agentId: number | null; idempotencyKey: string | null; }
/*
  visitedAt появился здесь не для полноты. Пока строка плана его не несла,
  нельзя было заметить, что путь с фотоотчётом статус меняет, а время визита
  не ставит — то есть колонка «Время визита» в журнале оказывалась заполненной
  ровно у тех, кто отметился без доказательства.
*/
interface FakePlan { id: number; tenantId: number; agentId: number; shopId: number; status: string; planDate: Date; notes: string | null; photoUrl: string | null; visitedAt: Date | null; createdBy: number; }
interface FakeLocation { id: number; tenantId: number; agentId: number; lat: string; lng: string; accuracy: string | null; batteryLevel: number | null; createdAt: Date; }

let usersTable: FakeUser[] = [];
let shopsTable: FakeShop[] = [];
let plansTable: FakePlan[] = [];
let locationsTable: FakeLocation[] = [];
let nextPlanId = 10;
let nextLocId = 10;
let nextShopId = 10;

function resetTables() {
  usersTable = [
    { id: 10, tenantId: 1, name: "Agent One", email: "a1@test.com", role: "agent", status: "active" },
    { id: 11, tenantId: 1, name: "Agent Two", email: "a2@test.com", role: "agent", status: "active" },
    { id: 1, tenantId: 1, name: "Supervisor", email: "s@test.com", role: "supervisor", status: "active" },
  ];
  shopsTable = [
    { id: 1, tenantId: 1, name: "Shop A", city: "Tashkent", address: "123 Main", debt: "0.00", status: "active", agentId: 10 , idempotencyKey: null },
    { id: 2, tenantId: 1, name: "Shop B", city: "Samarkand", address: "456 Side", debt: "100.00", status: "active", agentId: 10 , idempotencyKey: null },
    { id: 3, tenantId: 1, name: "Shop C", city: "Bukhara", address: "789 Blvd", debt: "0.00", status: "active", agentId: 11 , idempotencyKey: null },
  ];
  plansTable = [
    { id: 1, tenantId: 1, agentId: 10, shopId: 1, status: "planned", planDate: new Date(), notes: null, photoUrl: null, visitedAt: null, createdBy: 1 },
    { id: 2, tenantId: 1, agentId: 10, shopId: 2, status: "visited", planDate: new Date(), notes: "Visited", photoUrl: "data:image/png;base64,abc", visitedAt: new Date(), createdBy: 1 },
    { id: 3, tenantId: 1, agentId: 11, shopId: 3, status: "planned", planDate: new Date(), notes: null, photoUrl: null, visitedAt: null, createdBy: 1 },
  ];
  locationsTable = [];
  nextPlanId = 10;
  nextLocId = 10;
  nextShopId = 10;
}

function tableOf(ref: unknown): string {
  if (ref === users) return "users";
  if (ref === shops) return "shops";
  if (ref === dailyPlans) return "dailyPlans";
  if (ref === agentLocations) return "agentLocations";
  return "other";
}

function rowsFor(table: string): Record<string, unknown>[] {
  if (table === "users") return usersTable as unknown as Record<string, unknown>[];
  if (table === "shops") return shopsTable as unknown as Record<string, unknown>[];
  if (table === "dailyPlans") return plansTable as unknown as Record<string, unknown>[];
  if (table === "agentLocations") return locationsTable as unknown as Record<string, unknown>[];
  return [];
}

const columnToFieldName = new Map<unknown, string>();
for (const t of [users, shops, dailyPlans, agentLocations]) {
  for (const [field, col] of Object.entries(t)) columnToFieldName.set(col, field);
}

/**
 * Разбор условий отдан общему строгому разборщику.
 *
 * Местная копия считала выполненным всё, чего не понимала: из операторов она
 * знала не более двух-трёх, а остальные — включая `isNull` и `inArray` —
 * молча проходили. Убери кто-нибудь такой фильтр из продакшена, тест остался
 * бы зелёным.
 *
 * treatMissingColumnAsMatch оставлен намеренно: строки этого стенда описаны
 * частично, и без послабления упали бы проверки, к самому продукту отношения
 * не имеющие. Флаг виден здесь при чтении и снимается отдельно, вместе с
 * доописыванием строк.
 */
const evalCond = makeConditionEvaluator({
  fieldOf: col => columnToFieldName.get(col) ?? (col as { name?: string } | null)?.name,
  treatMissingColumnAsMatch: true,
  // planDate — колонка типа DATE: MySQL сравнивает календарный день, времени в
  // ней нет вовсе. Стенд держит объекты Date, и без этого правила «сегодня в
  // 14:32» и «сегодня в 00:00» оказывались разными днями: проверка на дубликат
  // плана не срабатывала никогда, и стенд подтверждал отсутствие ошибки,
  // которой нет только у него.
  equals: (field, rowValue, condValue) => {
    if (field !== "planDate") return undefined;
    if (!(rowValue instanceof Date) || !(condValue instanceof Date)) return undefined;
    return rowValue.toISOString().slice(0, 10) === condValue.toISOString().slice(0, 10);
  },
  // Сырой sql`` этот стенд не воспроизводит; условие считается выполненным.
  // Решение записано здесь, а не спрятано в умолчании разборщика.
  rawSql: () => true,
});

function chainable(rows: Record<string, unknown>[]) {
  const p = Promise.resolve(rows) as Promise<Record<string, unknown>[]> & {
    limit?: (n: number) => ReturnType<typeof chainable>;
    orderBy?: (..._a: unknown[]) => ReturnType<typeof chainable>;
    groupBy?: (..._a: unknown[]) => ReturnType<typeof chainable>;
  };
  p.limit = (n: number) => chainable(rows.slice(0, n));
  p.orderBy = () => chainable(rows);
  p.groupBy = () => chainable(rows);
  return p;
}

function makeMockDb() {
  const db: any = {
    select: () => {
      let currentTable = "other";
      const api: Record<string, any> = {
        from(ref: unknown) { currentTable = tableOf(ref); return api; },
        leftJoin() { return api; },
        where(cond: unknown) {
          const filtered = rowsFor(currentTable).filter((r) => evalCond(r, cond as Record<string, unknown>));
          return chainable(filtered);
        },
        limit(n: number) { return chainable(rowsFor(currentTable).slice(0, n)); },
        orderBy() { return chainable(rowsFor(currentTable)); },
        groupBy() { return chainable(rowsFor(currentTable)); },
      };
      return api;
    },
    insert: (ref: unknown) => ({
      values: function insertValues(vals: Record<string, unknown> | Record<string, unknown>[]): Promise<{ insertId: number }[]> {
        // Настоящий drizzle принимает и одну строку, и массив. Пакетная вставка
        // планов передаёт массив, и мок, знавший только объект, записал бы одну
        // строку с полями undefined — тест прошёл бы на сломанном коде.
        if (Array.isArray(vals)) {
          let last: Promise<{ insertId: number }[]> = Promise.resolve([{ insertId: 0 }]);
          for (const one of vals) last = insertValues(one);
          return last;
        }
        const table = tableOf(ref);
        if (table === "dailyPlans") {
          const id = nextPlanId++;
          plansTable.push({
            id, tenantId: vals.tenantId as number, agentId: vals.agentId as number,
            shopId: vals.shopId as number, status: (vals.status as string) ?? "planned",
            planDate: (vals.planDate as Date) ?? new Date(),
            notes: (vals.notes as string) ?? null,
            photoUrl: (vals.photoUrl as string) ?? null,
            // Новый план ещё не посещён: как в схеме, где колонка пуста.
            visitedAt: (vals.visitedAt as Date) ?? null,
            createdBy: (vals.createdBy as number) ?? 0,
          });
          return Promise.resolve([{ insertId: id }]);
        }
        if (table === "agentLocations") {
          const id = nextLocId++;
          locationsTable.push({
            id, tenantId: vals.tenantId as number, agentId: vals.agentId as number,
            lat: String(vals.lat ?? "0"), lng: String(vals.lng ?? "0"),
            accuracy: (vals.accuracy as string) ?? null,
            batteryLevel: (vals.batteryLevel as number) ?? null,
            createdAt: new Date(),
          });
          return Promise.resolve([{ insertId: id }]);
        }
        if (table === "shops") {
          const key = (vals.idempotencyKey as string) ?? null;
          // Уникальный индекс uq_shops_idempotency, воспроизведённый в моке.
          // Без него тест на гонку проверял бы не то: защита от повтора держится
          // именно на отказе базы, а предварительная проверка её только
          // дополняет. NULL-ы индекс не считает одинаковыми — как и MySQL.
          if (key !== null && shopsTable.some(s => s.tenantId === vals.tenantId && s.idempotencyKey === key)) {
            const dup = new Error("Duplicate entry for key 'uq_shops_idempotency'") as Error & { code?: string };
            dup.code = "ER_DUP_ENTRY";
            return Promise.reject(dup);
          }
          const id = nextShopId++;
          shopsTable.push({
            id, tenantId: vals.tenantId as number, name: String(vals.name ?? ""),
            city: String(vals.city ?? ""), address: String(vals.address ?? ""),
            debt: String(vals.debt ?? "0.00"), status: String(vals.status ?? "active"),
            agentId: (vals.agentId as number) ?? null,
            idempotencyKey: key,
          });
          return Promise.resolve([{ insertId: id }]);
        }
        return Promise.resolve([{ insertId: 1 }]);
      },
    }),
    update: (ref: unknown) => ({
      set(patch: Record<string, unknown>) {
        return {
          where(cond: unknown) {
            for (const row of rowsFor(tableOf(ref))) {
              if (!evalCond(row as Record<string, unknown>, cond as Record<string, unknown>)) continue;
              for (const [key, val] of Object.entries(patch)) {
                if (val !== undefined) row[key] = val;
              }
            }
            return Promise.resolve();
          },
        };
      },
    }),
    delete: () => ({
      where: () => Promise.resolve(),
    }),
    transaction: async (fn: (tx: Record<string, unknown>) => Promise<unknown>) => fn(db),
    execute: () => Promise.resolve(),
  };
  return db;
}

let mockDb: ReturnType<typeof makeMockDb>;
vi.mock("../queries/connection", () => ({ getDb: () => mockDb }));

function makeCtx(tenantId: number, userId: number, role = "operator"): any {
  return {
    req: new Request("http://localhost/"),
    resHeaders: new Headers(),
    user: { id: userId, tenantId, role, status: "active" as const, name: "Test", email: "t@t.com", passwordHash: "x", avatar: null, phone: null, createdAt: new Date(), updatedAt: new Date(), lastSignInAt: new Date() },
    tenant: { id: tenantId, slug: "test", name: "Test Co", plan: "trial" as const, status: "active" as const, createdAt: new Date(), updatedAt: new Date() },
    db: mockDb,
  };
}

beforeEach(() => {
  resetTables();
  mockDb = makeMockDb();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe("agent.getPlans", () => {
  it("returns own plans for agent role", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.getPlans({ date: new Date().toISOString().split("T")[0] }) as any;
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result.every((p: any) => p.agentId === 10)).toBe(true);
  });

  it("returns all plans for supervisor role", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.getPlans({ date: new Date().toISOString().split("T")[0] }) as any;
    expect(result.length).toBeGreaterThanOrEqual(2);
  });

  it("returns filtered plans when agentId specified", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.getPlans({ agentId: 11, date: new Date().toISOString().split("T")[0] }) as any;
    expect(result.every((p: any) => p.agentId === 11)).toBe(true);
  });
});

describe("agent.createPlan", () => {
  it("creates a plan for an agent", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    // Магазин 3: у агента 10 на сегодня он ещё не запланирован. Раньше здесь
    // стоял магазин 1, который в наборе УЖЕ запланирован на сегодня, — в бою это
    // отказ по дубликату, но стенд сравнивал planDate как полную метку времени
    // и дубликата не видел, поэтому тест зеленел на сценарии, невозможном в бою.
    const result = await caller.createPlan({ agentId: 10, shopId: 3, planDate: new Date().toISOString().split("T")[0] });
    expect(result.id).toBe(10);
  });

  it("отказывает, если план на этот день уже есть", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    await expect(caller.createPlan({ agentId: 10, shopId: 1, planDate: new Date().toISOString().split("T")[0] }))
      .rejects.toThrow("уже существует");
  });

  it("throws if agent not in tenant", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    await expect(caller.createPlan({ agentId: 999, shopId: 1, planDate: "2025-01-01" })).rejects.toThrow("Агент не найден");
  });

  it("throws if shop not in tenant", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    await expect(caller.createPlan({ agentId: 10, shopId: 999, planDate: "2025-01-01" })).rejects.toThrow("Магазин не найден");
  });
});

describe("agent.createPlans — назначение территории одним вызовом", () => {
  const today = new Date().toISOString().split("T")[0];

  it("создаёт планы по всем магазинам за один вызов", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    // Магазин 3 ещё не назначен агенту 10, магазины 1 и 2 уже назначены (см. resetTables).
    const result = await caller.createPlans({ agentId: 10, shopIds: [3], planDate: today });
    expect(result).toMatchObject({ created: 1, skipped: 0, notFound: 0 });
  });

  it("уже назначенный магазин пропускается, а не роняет весь вызов", async () => {
    // Это и есть исходная ошибка: цикл createPlan обрывался на первом дубликате,
    // часть территории оставалась незаписанной, а супервайзер видел только отказ.
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.createPlans({ agentId: 10, shopIds: [1, 2, 3], planDate: today });
    expect(result.skipped).toBe(2);
    expect(result.created).toBe(1);
  });

  it("чужой магазин отбрасывается, свои записываются", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.createPlans({ agentId: 10, shopIds: [3, 999], planDate: today });
    expect(result).toMatchObject({ created: 1, notFound: 1 });
  });

  it("повторяющиеся id в списке не создают двойных планов", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.createPlans({ agentId: 10, shopIds: [3, 3, 3], planDate: today });
    expect(result.created).toBe(1);
  });

  it("отказывает по агенту из чужого тенанта", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    await expect(caller.createPlans({ agentId: 999, shopIds: [1], planDate: today }))
      .rejects.toThrow("Агент не найден");
  });

  it("отказывает на некорректной дате, а не пишет Invalid Date", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    await expect(caller.createPlans({ agentId: 10, shopIds: [3], planDate: "не дата" }))
      .rejects.toThrow("Некорректная дата");
  });
});

describe("agent.updatePlanStatus", () => {
  it("updates plan status to visited", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.updatePlanStatus({ planId: 1, status: "visited" });
    expect(result.success).toBe(true);
    expect(plansTable.find((p) => p.id === 1)!.status).toBe("visited");
  });

  it("updates plan status to skipped", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.updatePlanStatus({ planId: 1, status: "skipped" });
    expect(plansTable.find((p) => p.id === 1)!.status).toBe("skipped");
  });

  it("чужой план — отказ вслух, а не «успех» с нулём строк", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    // План 3 у агента 11. Раньше — success при нуле изменённых строк: мобилка
    // считала отметку доставленной и удаляла её из очереди, визит терялся молча.
    await expect(caller.updatePlanStatus({ planId: 3, status: "visited" })).rejects.toThrow(/не найден|другому/);
    expect(plansTable.find((p) => p.id === 3)!.status).toBe("planned");
  });

  it("несуществующий план — тоже отказ", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await expect(caller.updatePlanStatus({ planId: 999, status: "visited" })).rejects.toThrow(/не найден/);
  });

  it("отметка из очереди несёт время визита, а не отправки", async () => {
    // Визит был утром без связи, ушёл вечером: в журнале должно стоять утро.
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const morning = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    await caller.updatePlanStatus({ planId: 1, status: "visited", recordedAt: morning });
    expect(plansTable.find((p) => p.id === 1)!.visitedAt).toEqual(new Date(morning));
    await caller.saveVisitPhoto({ planId: 1, photoUrl: "data:image/png;base64,test", recordedAt: morning });
    expect(plansTable.find((p) => p.id === 1)!.visitedAt).toEqual(new Date(morning));
  });

  it("время из будущего не принимается — визит отмечен «сейчас»", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const before = Date.now();
    await caller.updatePlanStatus({ planId: 1, status: "visited", recordedAt: new Date(before + 60 * 60 * 1000).toISOString() });
    const at = (plansTable.find((p) => p.id === 1)!.visitedAt as Date).getTime();
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
  });

  it("повторное «пропущен» на пропущенном плане — по-прежнему успех", async () => {
    // Число изменённых строк тут не годится: MySQL считает изменённые, а не
    // найденные, и повтор дал бы ноль при живом и своём плане.
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.updatePlanStatus({ planId: 1, status: "skipped" });
    await expect(caller.updatePlanStatus({ planId: 1, status: "skipped" })).resolves.toEqual({ success: true });
  });
});

describe("agent.saveVisitPhoto", () => {
  it("saves photo and marks plan as visited", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.saveVisitPhoto({ planId: 1, photoUrl: "data:image/png;base64,test" });
    expect(result.success).toBe(true);
    const plan = plansTable.find((p) => p.id === 1)!;
    expect(plan.status).toBe("visited");
    expect(plan.photoUrl).toBe("data:image/png;base64,test");
  });

  it("saves notes along with photo", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.saveVisitPhoto({ planId: 1, photoUrl: "data:image/png;base64,test", notes: "Good visit" });
    expect(plansTable.find((p) => p.id === 1)!.notes).toBe("Good visit");
  });

  it("подменённые координаты (эмулятор) вдали от магазина — визит заблокирован", async () => {
    // Проверка на подлог брала точки без признака mocked: +50 за эмулятор не
    // начислялось никогда, порог 70 был недостижим, блокировка не работала.
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    Object.assign(shopsTable.find((s) => s.id === 1)!, { gpsLat: "41.3111", gpsLng: "69.2797" });
    locationsTable.push({ id: 99, tenantId: 1, agentId: 10, lat: "39.6542", lng: "66.9597", accuracy: "10", batteryLevel: 80, createdAt: new Date(), mocked: true } as never);
    await expect(caller.saveVisitPhoto({ planId: 1, photoUrl: "data:image/png;base64,test" }))
      .rejects.toThrow(/заблокирован.*эмулятор/i);
    expect(plansTable.find((p) => p.id === 1)!.status).toBe("planned");
    // И кнопкой «Без фото» запрет не обойти: раньше он стоял только на снимке.
    await expect(caller.updatePlanStatus({ planId: 1, status: "visited" })).rejects.toThrow(/заблокирован.*эмулятор/i);
    expect(plansTable.find((p) => p.id === 1)!.status).toBe("planned");
    // Отложить визит при этом можно — это не отметка о посещении.
    await caller.updatePlanStatus({ planId: 1, status: "skipped" });
    expect(plansTable.find((p) => p.id === 1)!.status).toBe("skipped");
    // Двойник базы отдаёт строку целиком, какой бы ни была проекция, — поэтому
    // проекция проверяется по исходнику: точки для проверки читаются с mocked.
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../services/anti-fraud.ts", import.meta.url), "utf8");
    expect(src.slice(src.indexOf("const PING = {"), src.indexOf("};", src.indexOf("const PING = {")))).toMatch(/mocked:\s*agentLocations\.mocked/);
  });

  it("чужой план — отказ вслух, снимок не привязывается", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    // План 3 у агента 11: раньше проверка на подлог пропускалась (план «не
    // найден» по id без агента), а UPDATE менял ноль строк и отвечал success.
    await expect(caller.saveVisitPhoto({ planId: 3, photoUrl: "data:image/png;base64,test" })).rejects.toThrow(/не найден|другому/);
    expect(plansTable.find((p) => p.id === 3)!.status).toBe("planned");
  });
});

/*
  ── Отметка визита: время ставится обоими путями ─────────────────────────────

  Отметить визит можно двумя способами: «Без фото» (updatePlanStatus) и «С
  фото» (saveVisitPhoto). Время визита ставил только первый. В журнале визитов
  есть колонка «Время визита», и она заполнялась ровно у тех, кто отметился
  без доказательства, и пустовала у тех, кто снял магазин, — то есть ровно
  наоборот тому, зачем фотоотчёт заводят.
*/
describe("время визита", () => {
  it("отметка без фото ставит время", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.updatePlanStatus({ planId: 1, status: "visited" });

    const plan = plansTable.find(p => p.id === 1)!;
    expect(plan.visitedAt, "время визита не поставлено").toBeInstanceOf(Date);
  });

  it("отметка с фотоотчётом ставит время тоже", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.saveVisitPhoto({ planId: 1, photoUrl: "data:image/png;base64,test" });

    const plan = plansTable.find(p => p.id === 1)!;
    expect(plan.status).toBe("visited");
    expect(plan.visitedAt, "визит с доказательством остался без времени").toBeInstanceOf(Date);
  });

  it("возврат плана в «запланирован» время стирает", async () => {
    // Оставшаяся отметка описывала бы визит, которого больше нет.
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.updatePlanStatus({ planId: 1, status: "visited" });
    await caller.updatePlanStatus({ planId: 1, status: "planned" });

    expect(plansTable.find(p => p.id === 1)!.visitedAt).toBeNull();
  });
});

describe("agent.saveLocation", () => {
  it("saves agent GPS location", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.saveLocation({ lat: "41.3111", lng: "69.2797" });
    expect(result.success).toBe(true);
    expect(locationsTable.length).toBe(1);
    expect(locationsTable[0].lat).toBe("41.3111");
  });

  it("saves accuracy and battery level", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.saveLocation({ lat: "41.3111", lng: "69.2797", accuracy: "10", batteryLevel: 85 });
    expect(locationsTable[0].accuracy).toBe("10");
    expect(locationsTable[0].batteryLevel).toBe(85);
  });
});

describe("agent.createShop", () => {
  it("creates shop linked to agent", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.createShop({ name: "New Shop" });
    expect(result.id).toBe(10);
    const created = shopsTable.find((s) => s.id === result.id)!;
    expect(created.name).toBe("New Shop");
    expect(created.agentId).toBe(10);
    expect(created.status).toBe("active");
  });

  it("sanitizes shop name", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await caller.createShop({ name: "Shop <script>alert(1)</script>" });
    const created = shopsTable.find((s) => s.id === 10)!;
    expect(created.name).not.toContain("<script>");
  });

  // Ради этих четырёх проверок и заводился ключ. В боевой базе на момент правки
  // лежало 114 групп дублей, созданных из приложения одним и тем же агентом с
  // интервалом от нуля до десяти секунд: связь рвалась после того, как строка
  // уже закоммитилась, агент видел ошибку и нажимал «Создать» второй раз.
  const KEY = "11111111-2222-4333-8444-555555555555";

  it("повтор с тем же ключом возвращает тот же магазин и не создаёт второй", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));

    const first = await caller.createShop({ name: "Дўстлик Market", idempotencyKey: KEY });
    const second = await caller.createShop({ name: "Дўстлик Market", idempotencyKey: KEY });

    expect(second.id).toBe(first.id);
    expect(second.idempotent).toBe(true);
    expect(shopsTable.filter((s) => s.name === "Дўстлик Market")).toHaveLength(1);
  });

  it("гонка двух повторов: отказ уникального индекса отдаёт существующий магазин, а не ошибку", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));

    // Оба запроса стартуют до того, как любой из них успел вставить строку, —
    // предварительная проверка пропускает обоих, и второго ловит уже база.
    const [a, b] = await Promise.all([
      caller.createShop({ name: "Anor market", idempotencyKey: KEY }),
      caller.createShop({ name: "Anor market", idempotencyKey: KEY }),
    ]);

    expect(a.id).toBe(b.id);
    expect(shopsTable.filter((s) => s.idempotencyKey === KEY)).toHaveLength(1);
  });

  it("разные ключи создают разные магазины", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));

    const a = await caller.createShop({ name: "Bek market", idempotencyKey: KEY });
    const b = await caller.createShop({ name: "Bek market", idempotencyKey: "99999999-8888-4777-8666-555555555555" });

    expect(b.id).not.toBe(a.id);
    expect(shopsTable.filter((s) => s.name === "Bek market")).toHaveLength(2);
  });

  it("тот же ключ в другой организации не мешает: индекс составной", async () => {
    const { agentRouter } = await import("../agent-router");
    const first = await agentRouter.createCaller(makeCtx(1, 10, "agent")).createShop({ name: "Globus", idempotencyKey: KEY });
    const other = await agentRouter.createCaller(makeCtx(2, 10, "agent")).createShop({ name: "Globus", idempotencyKey: KEY });

    expect(other.id).not.toBe(first.id);
    expect(other.idempotent).toBe(false);
  });

  it("без ключа поведение прежнее — старые клиенты продолжают работать", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));

    const a = await caller.createShop({ name: "Mango market" });
    const b = await caller.createShop({ name: "Mango market" });

    expect(b.id).not.toBe(a.id);
    expect(shopsTable.filter((s) => s.name === "Mango market")).toHaveLength(2);
  });
});

// Здесь была утечка: `input.agentId ?? (isPrivileged ? undefined : ctx.user.id)`
// подставляет своё значение только когда agentId НЕ прислан. Прислали — брали
// присланное, кем бы ни был спрашивающий. Агент, подставив чужой
// идентификатор, получал чужой план визитов вместе с полем shopDebt.
describe("agent.getPlans — чужие планы", () => {
  it("агент не может запросить планы другого агента", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await expect(caller.getPlans({ agentId: 11 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("мерчандайзер тоже не может", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "merchandiser"));
    await expect(caller.getPlans({ agentId: 11 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("свой собственный agentId прислать можно", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const rows = await caller.getPlans({ agentId: 10 });
    expect(rows.every(r => r.shopId !== undefined)).toBe(true);
  });

  it("без agentId агент по-прежнему получает свои", async () => {
    const { agentRouter } = await import("../agent-router");
    const rows = await agentRouter.createCaller(makeCtx(1, 10, "agent")).getPlans({});
    expect(rows.length).toBeGreaterThan(0);
  });

  it("супервайзер по-прежнему может смотреть чужие — это его работа", async () => {
    const { agentRouter } = await import("../agent-router");
    const rows = await agentRouter.createCaller(makeCtx(1, 1, "supervisor")).getPlans({ agentId: 11 });
    expect(rows.length).toBeGreaterThan(0);
  });

  it("отказ приходит и на getOptimizedRoute — там была та же строка", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    await expect(caller.getOptimizedRoute({ agentId: 11, currentLat: 41.3, currentLng: 69.2 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("курьеру эндпоинт недоступен вовсе — планы визитов не его дело", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "courier"));
    await expect(caller.getPlans({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("agent.getOptimizedRoute", () => {
  it("returns plans sorted by distance", async () => {
    shopsTable.push({ id: 20, tenantId: 1, name: "Far Shop", city: "X", address: "Y", debt: "0", status: "active", agentId: 10 , idempotencyKey: null });
    plansTable.push({ id: 20, tenantId: 1, agentId: 10, shopId: 20, status: "planned", planDate: new Date(), notes: null, photoUrl: null, visitedAt: null, createdBy: 1 });

    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.getOptimizedRoute({ currentLat: 41.3, currentLng: 69.2 }) as any;
    expect(result.plans).toBeDefined();
    expect(result.totalStops).toBeGreaterThanOrEqual(1);
    expect(typeof result.totalDistance).toBe("number");
  });

  it("filters out non-planned visits", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.getOptimizedRoute({ currentLat: 41.3, currentLng: 69.2 }) as any;
    expect(result.plans.every((p: any) => p.status === "planned")).toBe(true);
  });
});

describe("agent.listAgents", () => {
  it("returns active agents for supervisor", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.listAgents() as any;
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0].name).toBeDefined();
  });
});

describe("agent.myShops", () => {
  it("returns shops for agent's tenant", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 10, "agent"));
    const result = await caller.myShops() as any;
    expect(result.length).toBeGreaterThanOrEqual(1);
  });

  /*
    Магазины арендатора, а не только закреплённые за агентом.

    Здесь стояло ещё и `shops.agentId = ctx.user.id`. Закрепление —
    необязательное: у большинства арендаторов его не делали, и агент открывал
    «Магазины» на пустом экране, при том что магазины в организации есть и он
    их обслуживает. Заказ на такой магазин оформить было можно, а найти в
    своём разделе — нельзя.
  */
  it("не прячет магазины, не закреплённые за этим агентом", async () => {
    const { agentRouter } = await import("../agent-router");
    // Два разных агента одного арендатора видят один и тот же список.
    const первый = await agentRouter.createCaller(makeCtx(1, 10, "agent")).myShops() as any[];
    const второй = await agentRouter.createCaller(makeCtx(1, 11, "agent")).myShops() as any[];
    expect(второй.map(s => s.id).sort()).toEqual(первый.map(s => s.id).sort());
    expect(первый.length).toBeGreaterThan(0);
  });

  it("закрепление всё ещё видно — по нему строится порядок на экране", async () => {
    const { agentRouter } = await import("../agent-router");
    const result = await agentRouter.createCaller(makeCtx(1, 10, "agent")).myShops() as any[];
    // Без agentId страница не отличит свои магазины от чужих и не поставит
    // их первыми.
    expect(result[0]).toHaveProperty("agentId");
  });

  it("чужой арендатор в список не попадает", async () => {
    const { agentRouter } = await import("../agent-router");
    const свои = await agentRouter.createCaller(makeCtx(1, 10, "agent")).myShops() as any[];
    const чужие = await agentRouter.createCaller(makeCtx(2, 10, "agent")).myShops() as any[];
    const пересечение = свои.filter(s => чужие.some(o => o.id === s.id));
    expect(пересечение, "магазины утекли между организациями").toEqual([]);
  });
});

describe("agent.listShopsForPlan", () => {
  it("returns shop names for supervisor plan creation", async () => {
    const { agentRouter } = await import("../agent-router");
    const caller = agentRouter.createCaller(makeCtx(1, 1, "supervisor"));
    const result = await caller.listShopsForPlan() as any;
    expect(result.length).toBeGreaterThanOrEqual(1);
    expect(result[0].name).toBeDefined();
  });
});
