/**
 * Человек вышел с телефона — телефон о его заказах больше не говорит.
 *
 * Было: адрес уведомлений снимали отдельной просьбой после выхода, без ключа, и
 * она всегда получала отказ. Сброс пароля, «выйти везде» и передача входа адрес
 * не трогали вовсе, а уволенному уведомления шли, как прежде.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../lib/env", () => ({ env: { appSecret: "test-secret-test-secret-test-secret-32", isProduction: false } }));
vi.mock("../lib/redis", () => ({ getRedis: () => { throw new Error("no redis"); }, isRedisAvailable: () => false, subscribeChannel: () => false, publishChannel: () => {}, INSTANCE_ID: "t" }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../telegram-router", () => ({ notifyAdmin: async () => {}, tgMessages: {} }));

import * as t from "@db/schema";
import { signSessionToken, verifySessionToken } from "../auth";
import { hashPassword } from "../auth/password";
import { isSessionRevoked } from "../auth/revocation";
import { sendPushToUser } from "../services/push-service";
import { everyTable, memoryDb } from "./helpers/memory-db";

let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const PHONE = "ExponentPushToken[tel]", OTHER = "ExponentPushToken[drugoi]";
let id = 900;
const address = (who = id) => mem.rows(t.users).find(u => u.id === who)?.push_token ?? null;

beforeEach(async () => {
  mem = memoryDb(everyTable());
  db = mem.db as never;
  id += 2;
  mem.put(t.tenants, { id, name: "T", slug: `t${id}`, plan: "trial", status: "active" });
  mem.put(t.users, { id, tenantId: id, name: "Ахмад", email: `a${id}@t`, role: "agent", status: "active", tokenVersion: 3, pushToken: PHONE, passwordHash: await hashPassword("staryi-parol-1") });
  mem.put(t.users, { id: id + 1, tenantId: id, name: "Директор", email: `d${id}@t`, role: "ceo", status: "active", tokenVersion: 0 });
});

describe("выход с телефона", () => {
  const leave = async (body?: string) => {
    const { default: routes } = await import("../http/auth");
    const key = await signSessionToken({ userId: id, tv: 3 });
    const res = await routes.request("/api/logout", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body });
    return { status: res.status, revoked: await isSessionRevoked((await verifySessionToken(key))!.jti!) };
  };

  it("ключ погашен, адрес снят", async () => {
    expect(await leave(JSON.stringify({ pushToken: PHONE }))).toEqual({ status: 200, revoked: true });
    expect(address()).toBeNull();
  });

  it("человек уже вошёл на другом телефоне — тот продолжает получать", async () => {
    expect(await leave(JSON.stringify({ pushToken: OTHER }))).toEqual({ status: 200, revoked: true });
    expect(address()).toBe(PHONE);
  });

  it.each([undefined, "null", "не JSON", "{}", '{"pushToken":7}'])("тело «%s» — как раньше: ключ погашен, прочее на месте", async (body) => {
    expect(await leave(body)).toEqual({ status: 200, revoked: true });
    expect(address()).toBe(PHONE);
  });
});

describe("вход закончили без него", () => {
  const call = async (as: { id: number; role: string }, headers: Record<string, string> = {}) => {
    const { userRouter } = await import("../user-router");
    return userRouter.createCaller({
      req: new Request("http://localhost/", { method: "POST", headers }), resHeaders: new Headers(), db,
      user: { ...as, tenantId: id, status: "active", name: "Кто-то", email: "x@t" }, tenant: { id, slug: `t${id}`, name: "T", plan: "trial", status: "active" },
    } as never);
  };

  it("директор сбросил пароль", async () => {
    await (await call({ id: id + 1, role: "ceo" })).resetPassword({ id, newPassword: "novyi-parol-2" });
    expect(address()).toBeNull();
  });

  it("«выйти везде»", async () => {
    await (await call({ id, role: "agent" })).logoutAll();
    expect(address()).toBeNull();
  });

  it("сменил пароль с сайта — телефон вышел; с телефона — телефон остался", async () => {
    const change = { currentPassword: "staryi-parol-1", newPassword: "novyi-parol-2" };
    await (await call({ id, role: "agent" }, { authorization: "Bearer x" })).changePassword(change);
    expect(address()).toBe(PHONE);
    await (await call({ id, role: "agent" }, { cookie: "session=x" })).changePassword({ currentPassword: "novyi-parol-2", newPassword: "tretii-parol-3" });
    expect(address()).toBeNull();
  });
});

it("уволенному уведомления не идут, даже если адрес остался", async () => {
  const fetchMock = vi.fn(async () => ({ json: async () => ({ data: { status: "ok" } }) }));
  vi.stubGlobal("fetch", fetchMock);
  await sendPushToUser(id, { title: "Т", body: "Б" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await (db as { update: (x: unknown) => { set: (v: object) => Promise<unknown> } }).update(t.users).set({ status: "inactive" });
  await sendPushToUser(id, { title: "Т", body: "Б" });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
