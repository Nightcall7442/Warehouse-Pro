/**
 * Минутный сбой сервера — не отказ.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * База перезапускалась минуту, агент в это время поймал связь, и очередь
 * телефона ушла на сервер. Ответ «Внутренняя ошибка сервера» приходил с тем же
 * конвертом, что и настоящий отказ, и приложение навсегда помечало все
 * накопленные визиты и заказы «сервер отклонил»: сами они больше не уходили.
 *
 * Обратная сторона — отказ, который прятался под «внутренней ошибкой»: товар с
 * названием «EXTRA» латиницей принимали за код сетевой ошибки, и агент не
 * узнавал, что на складе просто не хватает.
 *
 * Проверяется настоящим HTTP-входом: код ответа и конверт видит телефон.
 */
import { describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

vi.mock("../lib/env", () => ({ env: { isProduction: true, rateLimitWindowMs: 60_000, rateLimitGlobalMax: 1000 } }));
vi.mock("../lib/rate-limit", () => ({ checkRateLimit: vi.fn(async () => true), rateLimitSubject: () => "t", getClientIp: () => null }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const logged = vi.hoisted(() => vi.fn());
vi.mock("../lib/error-log", () => ({ logError: logged }));
const session = vi.hoisted(() => ({ fail: null as null | Error }));
vi.mock("../context", async () => {
  const { TRPCError: E } = await import("@trpc/server");
  return {
    createContext: async ({ req }: { req: Request }) => {
      if (session.fail) throw new E({ code: "SERVICE_UNAVAILABLE", message: "Не удалось проверить сессию. Повторите попытку.", cause: session.fail });
      return { req, resHeaders: new Headers(), db: {}, user: null, tenant: null };
    },
  };
});
vi.mock("../router", async () => {
  const { createRouter, publicQuery } = await import("../middleware");
  return { appRouter: createRouter({ mark: publicQuery.mutation(() => { throw thrownNow; }) }) };
});
let thrownNow: unknown;

import routes from "../http/trpc-adapter";
import { isTemporaryFailure } from "../lib/db-errors";

const PHONE = { "content-type": "application/json", "x-lang": "ru" };
const SITE = { ...PHONE, "x-client-version": "web/4.33.0" };

async function send(thrown: unknown, headers: Record<string, string> = PHONE) {
  thrownNow = thrown;
  const res = await routes.request("/api/trpc/mark", { method: "POST", headers, body: JSON.stringify({ json: {} }) });
  return { status: res.status, lang: res.headers.get("content-language"), body: await res.json() as { error: unknown } };
}
/** Ошибка драйвера, как её отдаёт drizzle: своя обёртка, причина внутри. */
const driver = (code: string, text = "x") => Object.assign(new Error("Failed query: update `daily_plans` …"), { cause: Object.assign(new Error(text), { code }) });
const envelope = (body: { error: unknown }) => (body.error as { json: { message: string; data: Record<string, unknown> } }).json;

describe("база недоступна минуту", () => {
  it.each(["ECONNREFUSED", "PROTOCOL_CONNECTION_LOST", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "ETIMEDOUT", "ER_SERVER_SHUTDOWN"])("%s — телефону голый 503: повторить позже", async (code) => {
    const a = await send(driver(code));
    expect(a).toEqual({ status: 503, lang: "ru", body: { error: "Сервер сейчас не отвечает. Попробуйте через минуту." } });
  });

  it("пул переполнен — кода у ошибки нет, узнаётся по тексту", async () => {
    expect((await send(new Error("Queue limit reached."))).status).toBe(503);
  });

  it("на языке телефона", async () => {
    const a = await send(driver("ECONNRESET"), { ...PHONE, "x-lang": "uz" });
    expect(a).toMatchObject({ status: 503, lang: "uz", body: { error: "Server hozir javob bermayapti. Bir daqiqadan so'ng urinib ko'ring." } });
  });

  it("не смогли проверить сессию — то же самое", async () => {
    session.fail = new Error("connect ECONNREFUSED");
    try {
      expect(await send(null)).toMatchObject({ status: 503, body: { error: "Сервер сейчас не отвечает. Попробуйте через минуту." } });
    } finally { session.fail = null; }
  });

  // Что очередь сайта с этим кодом делает — src/__tests__/offline-queue-does-not-loop.test.ts.
  it("сайт получает конверт, и код в нём — «сейчас не отвечаю»", async () => {
    const a = await send(driver("ECONNREFUSED"), SITE);
    expect(a.status).toBe(503);
    expect(envelope(a.body)).toMatchObject({ message: "Сервер сейчас не отвечает. Попробуйте через минуту.", data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503, failure: "busy", lang: "ru" } });
  });

  it("в журнал ошибок сбой попадает", async () => {
    logged.mockClear();
    await send(driver("ECONNREFUSED"));
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe("ошибка в коде", () => {
  it("остаётся 500 с конвертом, но с пометкой: решения не было", async () => {
    const a = await send(new TypeError("Cannot read properties of undefined"));
    expect(a.status).toBe(500);
    expect(envelope(a.body)).toMatchObject({ message: "Внутренняя ошибка сервера. Попробуйте позже.", data: { code: "INTERNAL_SERVER_ERROR", failure: "broken" } });
  });

  it("нарушенный индекс сам не пройдёт — это не «временно»", async () => {
    expect((await send(driver("ER_DUP_ENTRY", "Duplicate entry 'Магазин'"))).status).toBe(500);
    expect(isTemporaryFailure(driver("ER_BAD_FIELD_ERROR"))).toBe(false);
    expect(isTemporaryFailure(null)).toBe(false);
  });
});

describe("отказ по существу", () => {
  const refusal = async (thrown: unknown) => envelope((await send(thrown)).body);

  it("доходит словами и без пометки о сбое", async () => {
    const r = await refusal(new Error("Магазин не найден в вашей организации"));
    expect(r.message).toBe("Магазин не найден в вашей организации");
    expect(r.data.failure).toBeUndefined();
    expect((await refusal(new TRPCError({ code: "NOT_FOUND", message: "Заказ не найден" }))).data.failure).toBeUndefined();
  });

  it.each(["EXTRA кола 1 л", "ELITE чай", "Сок SELECT", `Печенье ${"очень ".repeat(40)}вкусное`])("название товара «%s» отказ не прячет", async (name) => {
    expect((await refusal(new Error(`«${name}»: на складе 3, а в заказе 10`))).message).toBe(`«${name}»: на складе 3, а в заказе 10`);
  });

  it("настоящая сетевая ошибка с русским словом внутри по-прежнему спрятана", async () => {
    expect((await refusal(new Error("Не вышло: connect ECONNREFUSED 10.0.0.5:3306"))).message).toBe("Внутренняя ошибка сервера. Попробуйте позже.");
  });
});
