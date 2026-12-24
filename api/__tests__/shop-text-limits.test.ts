/**
 * Тексты карточки магазина: длиннее, чем помещается, — отказ словами.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Предела не было ни в одной ручке. Телефон с двумя номерами через запятую
 * отвергала база, человек читал «внутренняя ошибка сервера» и не знал, что
 * сократить, а новый магазин из очереди телефона не уходил никогда.
 *
 * Проверяется настоящим HTTP-входом: важны слова, которые увидит человек.
 *
 * Нарочная поломка: верни `z.string().optional()` полю phone в lib/shop-fields.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentTerritories, auditLog, dailyPlans, shops, territories, users } from "@db/schema";
import { SHOP_TEXT_MAX } from "@contracts/shop-text";
import { memoryDb } from "./helpers/memory-db";

const TABLES = [agentTerritories, auditLog, dailyPlans, shops, territories, users];
let base = memoryDb(TABLES);
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));
vi.mock("../lib/env", () => ({ env: { isProduction: true, rateLimitWindowMs: 60_000, rateLimitGlobalMax: 1000 } }));
vi.mock("../lib/rate-limit", () => ({ checkRateLimit: async () => true, rateLimitSubject: () => "t", getClientIp: () => null }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/error-log", () => ({ logError: vi.fn() }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../context", () => ({
  createContext: async ({ req }: { req: Request }) => ({
    req, resHeaders: new Headers(), db: base.db,
    user: { id: 1, tenantId: 1, role: "ceo", status: "active", name: "Д", email: "d@t" }, tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active" },
  }),
}));
vi.mock("../router", async () => {
  const [{ createRouter }, { agentRouter }, { shopRouter }] = await Promise.all([import("../middleware"), import("../agent-router"), import("../shop-router")]);
  return { appRouter: createRouter({ agent: agentRouter, shop: shopRouter }) };
});

import routes from "../http/trpc-adapter";

type Field = keyof typeof SHOP_TEXT_MAX;
const FIELDS = Object.keys(SHOP_TEXT_MAX) as Field[];
const DOORS: [string, object][] = [["agent.createShop", { name: "Лавка" }], ["agent.updateMyShop", { id: 1 }], ["shop.create", { name: "Лавка" }], ["shop.update", { id: 1 }]];

async function call(path: string, input: object, lang = "ru") {
  const res = await routes.request(`/api/trpc/${path}`, {
    method: "POST", headers: { "content-type": "application/json", "x-lang": lang, "x-client-version": "web/4" }, body: JSON.stringify({ json: input }),
  });
  const body = await res.json() as { error?: { json: { message: string } } };
  return [res.status, body.error?.json.message];
}
const saved = () => base.rows(shops);

beforeEach(() => {
  base = memoryDb(TABLES);
  base.put(shops, { id: 1, tenantId: 1, name: "Хумо", phone: "+998901112233", status: "active", debt: "0.00" });
});

it("пределы — те же, что у столбцов таблицы", () => {
  for (const field of FIELDS) {
    expect([field, shops[field].getSQLType()]).toEqual([field, field === "notes" ? "text" : `varchar(${SHOP_TEXT_MAX[field]})`]);
  }
  // text держит 65 535 байт, а кириллица занимает два, эмодзи — четыре.
  expect(SHOP_TEXT_MAX.notes * 4).toBeLessThan(65_535);
});

describe("длиннее предела", () => {
  const WORDS: Record<Field, string> = {
    name: "«Название» — не длиннее 255 символов", ownerName: "«Имя владельца» — не длиннее 255 символов", phone: "«Телефон» — не длиннее 20 символов",
    address: "«Адрес» — не длиннее 500 символов", city: "«Город» — не длиннее 100 символов", district: "«Район» — не длиннее 100 символов",
    notes: "«Заметки» — не длиннее 10000 символов",
  };

  it.each(FIELDS)("%s — отказ с названием поля во всех четырёх ручках, в базе ничего", async (field) => {
    const before = saved();
    for (const [door, rest] of DOORS) {
      expect([door, ...await call(door, { ...rest, [field]: "я".repeat(SHOP_TEXT_MAX[field] + 1) })]).toEqual([door, 400, WORDS[field]]);
    }
    expect(saved()).toEqual(before);
  });

  it("по-узбекски — по-узбекски", async () => {
    expect(await call("agent.createShop", { name: "Лавка", phone: "+998901112233, +998912223344" }, "uz")).toEqual([400, "«Telefon» — ko'pi bilan 20 belgi"]);
  });
});

it("ровно по пределу — принято", async () => {
  const full = Object.fromEntries(FIELDS.map(f => [f, "я".repeat(SHOP_TEXT_MAX[f])]));
  for (const [door, rest] of DOORS) expect([door, (await call(door, { ...rest, ...full }))[0]]).toEqual([door, 200]);
  expect(saved()).toHaveLength(3);
  expect(saved()[0]).toMatchObject({ phone: "я".repeat(20), notes: "я".repeat(10_000) });
});
