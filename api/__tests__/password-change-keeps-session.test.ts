/**
 * Сменил пароль — остался в системе; остальные входы погасли.
 *
 * Было: версия ключа поднималась и для того, кто менял пароль. Приложение
 * писало «Пароль изменён», а следующий запрос получал отказ «сессия кончилась»:
 * агента выбрасывало на вход посреди маршрута, слежение останавливалось.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("../lib/env", () => ({ env: { appSecret: "test-secret-test-secret-test-secret-32", isProduction: false } }));
vi.mock("../lib/redis", () => ({ getRedis: () => { throw new Error("no redis"); }, isRedisAvailable: () => false, subscribeChannel: () => false, publishChannel: () => {}, INSTANCE_ID: "t" }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../telegram-router", () => ({ notifyAdmin: async () => {}, tgMessages: {} }));

import * as t from "@db/schema";
import { hashPassword, verifyPassword } from "../auth/password";
import { authenticateRequest, signSessionToken } from "../auth";
import { everyTable, memoryDb } from "./helpers/memory-db";

let mem: ReturnType<typeof memoryDb>;
let db: never;
vi.mock("../queries/connection", () => ({ getDb: () => db }));

const OLD = "staryi-parol-1", NEW = "novyi-parol-2";
let id = 500;
const who = (token: string) => authenticateRequest(new Headers({ authorization: `Bearer ${token}` })).then(r => r.user.id, (e: Error) => e.message);

async function stand() {
  id += 1; // свой человек на тест: вход помнится в памяти процесса
  mem.put(t.tenants, { id, name: "T", slug: `t${id}`, plan: "trial", status: "active" });
  mem.put(t.users, { id, tenantId: id, name: "Ахмад", email: `a${id}@t`, role: "agent", status: "active", tokenVersion: 3, passwordHash: await hashPassword(OLD) });
  const phone = await signSessionToken({ userId: id, tv: 3 }), laptop = await signSessionToken({ userId: id, tv: 3 });
  const change = async (headers: Record<string, string>, currentPassword = OLD) => {
    const { userRouter } = await import("../user-router");
    const resHeaders = new Headers();
    const answer = await userRouter.createCaller({
      req: new Request("http://localhost/", { method: "POST", headers }), resHeaders, db,
      user: { id, tenantId: id, role: "agent", status: "active", name: "Ахмад", email: `a${id}@t` }, tenant: { id, slug: `t${id}`, name: "T", plan: "trial", status: "active" },
    } as never).changePassword({ currentPassword, newPassword: NEW }) as { success: boolean; token?: string };
    return { answer, cookie: resHeaders.get("set-cookie") };
  };
  return { phone, laptop, change, hash: () => mem.rows(t.users)[0].password_hash as string };
}

beforeEach(() => { mem = memoryDb(everyTable()); db = mem.db as never; });

describe("смена пароля", () => {
  it("телефон получает новый ключ и работает дальше, прежние ключи не действуют", async () => {
    const { phone, laptop, change, hash } = await stand();
    expect(await who(phone)).toBe(id);
    const { answer } = await change({ authorization: `Bearer ${phone}` });
    expect(answer.success).toBe(true);
    expect(await who(answer.token!)).toBe(id);
    for (const old of [phone, laptop]) expect(await who(old)).toMatch(/Session expired/);
    expect(await verifyPassword(NEW, hash())).toBe(true);
  });

  it("сайту — кука, а не ключ в ответе: страница его видеть не должна", async () => {
    const { change } = await stand();
    const { answer, cookie } = await change({ cookie: "session=old" });
    expect(answer).toEqual({ success: true });
    expect(cookie).toMatch(/HttpOnly/i);
    expect(await who(/=([^;]+)/.exec(cookie!)![1])).toBe(id);
  });

  it("пароль не подошёл — ничего не меняется и нового ключа нет", async () => {
    const { phone, change, hash } = await stand();
    await expect(change({ authorization: `Bearer ${phone}` }, "ne-tot")).rejects.toThrow("Current password is incorrect");
    expect(await who(phone)).toBe(id);
    expect(await verifyPassword(OLD, hash())).toBe(true);
  });
});
