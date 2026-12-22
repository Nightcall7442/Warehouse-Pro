import { describe, it, expect, vi, afterEach } from "vitest";

/**
 * Хранилище перезапускается или стоит под нагрузкой — копия ждёт, а не падает.
 *
 * Пять попыток за тридцать секунд перезапуска не переживали, а сам перезапуск
 * временным сбоем и не считался: посредник отвечает 502 не-XML («XML parse
 * error»), порт закрыт (ECONNREFUSED) — работа сдавалась с первого раза.
 *
 * Нарочные поломки: `RETRY_ATTEMPTS = 1` — падает первая проверка; убери
 * TRANSIENT_STATUS из isTransient — падает «перезапуск хранилища»; убери
 * outOfTime — падает «полчаса».
 */
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { withStorageRetry } = await import("../cron/backup");
const noSleep = async () => {};

afterEach(() => { vi.useRealTimers(); });

/** Ошибки сняты с настоящего клиента: сервер отвечал так на загрузку 3 МБ. */
const sdkError = (message: string, extra: Record<string, unknown>) => Object.assign(new Error(message), extra);

describe("копия переживает «не сейчас» от хранилища", () => {
  it("SlowDown дважды подряд — третья попытка проходит, работа удачна", async () => {
    let calls = 0;
    const result = await withStorageRetry("primary", async () => {
      calls++;
      if (calls < 3) throw new Error("A timeout occurred while trying to lock a resource, please reduce your request rate");
      return "ok";
    }, noSleep);
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it.each([
    ["посредник отвечает 502 за хранилище", sdkError("@aws-sdk XML parse error: unexpected content.", { $metadata: { httpStatusCode: 502 } })],
    ["пустой ответ 503", sdkError("UnknownError", { name: "Unknown", $metadata: { httpStatusCode: 503 } })],
    ["порт закрыт", sdkError("connect ECONNREFUSED 10.0.0.1:9000", { code: "ECONNREFUSED" })],
    ["имя службы пропало", sdkError("getaddrinfo ENOTFOUND minio.railway.internal", { code: "ENOTFOUND" })],
    ["не соединилось за 5 секунд", sdkError("the request socket did not establish a connection with the server within the configured timeout of 5000 ms.", { name: "TimeoutError" })],
    ["зависло и оборвано по пределу", sdkError("a request has exceeded the configured 120000 ms requestTimeout.", { name: "TimeoutError", code: "ETIMEDOUT" })],
  ])("перезапуск хранилища — это «подождать»: %s", async (_what, error) => {
    let calls = 0;
    const result = await withStorageRetry("primary", async () => { calls++; if (calls < 2) throw error; return "ok"; }, noSleep);
    expect(result).toBe("ok");
    expect(calls).toBe(2);
  });

  it("временная ошибка каждый раз — сдаёмся после девятой попытки с той же ошибкой", async () => {
    let calls = 0;
    await expect(withStorageRetry("offsite", async () => { calls++; throw new Error("connect ECONNRESET"); }, noSleep))
      .rejects.toThrow("ECONNRESET");
    expect(calls).toBe(9);
  });

  it.each([
    ["нет доступа", sdkError("Access Denied.", { name: "AccessDenied", $metadata: { httpStatusCode: 403 } })],
    ["нет корзины", sdkError("The specified bucket does not exist", { name: "NoSuchBucket", $metadata: { httpStatusCode: 404 } })],
    ["кончилось место", sdkError("Storage backend has reached its minimum free drive threshold.", { name: "XMinioStorageFull", $metadata: { httpStatusCode: 507 } })],
  ])("«%s» не повторяется — это не временно", async (_what, error) => {
    let calls = 0;
    await expect(withStorageRetry("primary", async () => { calls++; throw error; }, noSleep)).rejects.toBe(error);
    expect(calls).toBe(1);
  });

  it("пауза растёт вдвое, от пяти секунд до десяти минут; вместе — двадцать одна минута", async () => {
    delete process.env.BACKUP_RETRY_BASE_MS;
    const waits: number[] = [];
    let calls = 0;
    await expect(withStorageRetry("primary", async () => { calls++; throw new Error("SlowDown"); }, async ms => { waits.push(ms); }))
      .rejects.toThrow("SlowDown");
    expect(waits.map(ms => ms / 1000)).toEqual([5, 10, 20, 40, 80, 160, 320, 640]);
    expect(waits.reduce((a, b) => a + b, 0) / 60_000).toBeCloseTo(21.25);
  });

  it("попытки, которые сами висят по шесть минут, вместе не дольше получаса с одной попыткой сверху", async () => {
    delete process.env.BACKUP_RETRY_BASE_MS;
    vi.useFakeTimers({ toFake: ["Date"] });
    const started = Date.now();
    const pass = (ms: number) => { vi.setSystemTime(Date.now() + ms); };
    await expect(withStorageRetry("primary", async () => { pass(6 * 60_000); throw new Error("SlowDown"); }, async ms => { pass(ms); }))
      .rejects.toThrow("SlowDown");
    expect((Date.now() - started) / 60_000).toBeLessThanOrEqual(36);
  });
});
