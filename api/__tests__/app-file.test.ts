/**
 * APK приложения: взят по ссылке сборки один раз, дальше — у себя.
 *
 * Ссылка сборки живёт две недели, а страницу «Приложение» открывают и через
 * полгода. Поэтому важно не «скачалось», а три вещи: файл переживает смерть
 * ссылки и смену контейнера; до телефона доходит только он, байт в байт; и
 * оборванная загрузка продолжается, а не начинается заново.
 *
 * Диск, потоки и HTTP здесь настоящие, подменены хранилище и сеть.
 *
 * Нарочные поломки: убери сверку отпечатка из save — упадёт «подменённый
 * файл»; верни из fromStorage null — «новый контейнер»; отдай файл без
 * отмены потока — «телефон ушёл из сети»; убери маршрут страницы — «с сервера».
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRequestListener } from "@hono/node-server";
import { Hono } from "hono";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

const h = await vi.hoisted(async () => {
  const { createHash } = await import("node:crypto"); const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
  // Своя временная папка: в общей лежал бы файл соседнего прогона.
  const tmp = mkdtempSync(join(tmpdir(), "app-file-test-"));
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmp;
  const apk = Buffer.alloc(4 * 1024 * 1024, "Warehouse Pro ");
  return {
    tmp, apk, sha: createHash("sha256").update(apk).digest("hex"),
    s3: true, allowed: true, production: true, sent: [] as string[], stored: new Map<string, Buffer>(), handles: [] as FileHandle[],
    source: null as Buffer | null, asked: 0,
  };
});
vi.mock("../lib/env", () => ({ env: { appSecret: "test-secret-for-the-app-file", s3Bucket: "photos", get isProduction() { return h.production; } } }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/rate-limit", () => ({ checkRateLimit: async () => h.allowed }));
vi.mock("../lib/app-release", () => ({ APP_RELEASE: { version: "9.9.9", bytes: h.apk.length, sha256: h.sha, source: "https://build.test/app.apk", android: "7.0" } }));
vi.mock("node:fs/promises", async real => {
  const fs = await real<typeof import("node:fs/promises")>();
  return { ...fs, open: async (...a: Parameters<typeof fs.open>) => { const f = await fs.open(...a); h.handles.push(f); return f; } };
});
vi.mock("../lib/s3", () => ({
  isS3Configured: () => h.s3, serverSideEncryption: () => ({}),
  s3Client: async () => ({
    send: async (cmd: { constructor: { name: string }; input: { Bucket: string; Key: string; Body?: Buffer } }) => {
      const { Bucket, Key, Body } = cmd.input; const what = cmd.constructor.name.replace("ObjectCommand", "").toUpperCase(); const at = `${Bucket}/${Key}`;
      h.sent.push(`${what} ${Bucket}`);
      if (what === "PUT") { h.stored.set(at, Buffer.from(Body!)); return {}; }
      const file = h.stored.get(at);
      if (!file) throw Object.assign(new Error("NotFound"), { $metadata: { httpStatusCode: 404 } });
      return what === "HEAD" ? { ContentLength: file.length } : { Body: Readable.from([file.subarray(0, 1000), file.subarray(1000)]) };
    },
  }),
}));

const DIR = join(h.tmp, "warehouse-pro-app");
const onDisk = () => (existsSync(DIR) ? readdirSync(DIR) : []);
const spoiled = () => { const b = Buffer.from(h.apk); b[2_000_000] ^= 1; return b; };
/** Новый процесс: память чистая, диск как был. */
const start = async () => { vi.resetModules(); return { ...await import("../services/app-file"), routes: (await import("../http/app-file")).default }; };
/** Выкладка: и диск у контейнера новый. */
const deploy = () => { rmSync(DIR, { recursive: true, force: true }); return start(); };

beforeEach(() => {
  process.env.S3_BACKUP_BUCKET = "backups";
  Object.assign(h, { s3: true, allowed: true, production: true, source: h.apk, asked: 0 }); h.sent.length = 0; h.handles.length = 0; h.stored.clear();
  rmSync(DIR, { recursive: true, force: true });
  vi.stubGlobal("fetch", vi.fn(async () => { h.asked++; if (!h.source) return new Response("gone", { status: 404 }); return new Response(new Uint8Array(h.source)); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete process.env.S3_BACKUP_BUCKET; });
afterAll(() => rmSync(h.tmp, { recursive: true, force: true }));

describe("файл у себя", () => {
  it("новый контейнер берёт его из хранилища — ссылка сборки уже не нужна", async () => {
    const first = await start();
    expect(await first.prepareAppFile()).toEqual({ version: "9.9.9", stored: true });
    expect([...h.stored.keys()]).toEqual([`backups/app/${h.sha.slice(0, 12)}/Warehouse-Pro-9.9.9.apk`]);
    // Второй раз делать нечего: файл на месте и там и тут.
    h.sent.length = 0; await first.prepareAppFile();
    expect(h.sent).toEqual(["HEAD backups"]);

    h.source = null; h.asked = 0;
    const next = await deploy();
    expect((await readFile(await next.appFile())).equals(h.apk)).toBe(true);
    expect(h.asked).toBe(0);
    expect(next.appFileAvailable()).toBe(true);
  });

  it("общего бакета с фотографиями не касается, когда у копий есть свой", async () => {
    await (await start()).prepareAppFile();
    expect(h.sent.length).toBeGreaterThan(0);
    expect(h.sent.filter(s => !s.endsWith(" backups"))).toEqual([]);
  });

  it("подменённый файл не отдаётся — ни из хранилища, ни по ссылке", async () => {
    await (await start()).prepareAppFile();
    for (const k of h.stored.keys()) h.stored.set(k, spoiled());
    h.source = spoiled();
    const app = await deploy();
    await expect(app.appFile()).rejects.toThrow(/отпечаток не сходится/);
    expect(onDisk(), "ни файла, ни черновика").toEqual([]);
    expect(app.appFileAvailable()).toBe(false);
  });

  it("испорченный на диске заменяется настоящим", async () => {
    const path = await (await start()).appFile();
    writeFileSync(path, spoiled());
    expect((await readFile(await (await start()).appFile())).equals(h.apk)).toBe(true);
  });

  it("не вышло — страница пробует снова, но не чаще раза в минуту", async () => {
    h.source = null;
    const app = await start();
    await expect(app.appFile()).rejects.toThrow();
    h.source = h.apk; h.asked = 0;
    expect(app.appFileAvailable()).toBe(false);
    expect(h.asked).toBe(0);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    expect(app.appFileAvailable()).toBe(false);
    await vi.waitFor(() => expect(app.appFileAvailable()).toBe(true));
    expect(h.asked).toBe(1);
  });

  it("просят сразу трое — несём один раз", async () => {
    const app = await start();
    await Promise.all([app.appFile(), app.appFile(), app.appFile()]);
    expect(h.asked).toBe(1);
  });

  it("без хранилища (стенд, проверки) сама в сеть не ходит", async () => {
    h.s3 = false;
    expect(await (await start()).prepareAppFile()).toEqual({ version: "9.9.9", stored: false });
    expect(h.asked).toBe(0);
  });
});

describe("сама страница, /api/app", () => {
  const BROWSER = { headers: { Accept: "text/html,application/xhtml+xml" } };
  /** Порядок как в boot.ts: маршрут, отказ на неизвестные /api/…, страницы сайта. */
  const site = async () => {
    const root = join(h.tmp, "site"); mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "index.html"), readFileSync("index.html", "utf-8"));
    const app = new Hono();
    app.route("/", (await start()).routes);
    app.all("/api/*", c => c.json({ error: "Not Found" }, 404));
    (await import("../lib/vite")).serveStaticFiles(app as never, { root });
    return app;
  };

  it("приходит с сервера, всегда свежая; соседние адреса страницей не отвечают", async () => {
    const app = await site();
    const page = await app.request("/api/app", BROWSER);
    expect([page.status, page.headers.get("cache-control")]).toEqual([200, "no-cache"]);
    expect(await page.text()).toContain('<div id="root">');
    for (const path of ["/api/appx", "/api/app/android"]) expect((await app.request(path, BROWSER)).status, path).toBe(404);
    const boot = readFileSync("api/boot.ts", "utf-8");
    expect(boot.indexOf('app.route("/", appFileRoutes)')).toBeGreaterThan(0);
    expect(boot.indexOf('app.route("/", appFileRoutes)')).toBeLessThan(boot.indexOf('app.all("/api/*"'));
  });

  it("карточка ссылки в чате говорит, что по ней делать, а не рекламирует программу", async () => {
    const r = await (await site()).request("/api/app", { headers: { Accept: "*/*" } });
    const html = await r.text();
    expect(r.status).toBe(200);
    expect(html).toContain('<meta property="og:title" content="Приложение Warehouse Pro для телефона"');
    expect(html, "заголовок вкладки уехал бы в другие разделы").toContain("<title>Warehouse Pro — ");
    expect(html).toContain('<meta property="og:url" content="https://www.warehouse-pro.uz/api/app"');
    expect(html).toContain('<meta property="og:image" content="https://www.warehouse-pro.uz/icon-512.png"');
    expect(html).toContain('<meta name="twitter:card" content="summary"');
    expect(html).toMatch(/og:description" content="Откройте на телефоне[^"]+Yuklab olish/);
    expect(html.slice(html.indexOf('<div id="root">'), html.indexOf("<!--/root-fallback-->"))).toContain("Yuklab olish");
    expect(html).not.toContain("Начать бесплатно");
  });

  it("в разработке страницы отдаёт Vite — ведёт к нему", async () => {
    h.production = false;
    const r = await (await start()).routes.request("/api/app", BROWSER);
    expect([r.status, r.headers.get("location")]).toEqual([302, "/app"]);
  });
});

describe("скачивание", () => {
  const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());

  it("файл целиком: имя, размер и тип, по которым телефон предложит установку", async () => {
    const app = await start();
    const r = await app.routes.request(app.appFileUrl(5));
    expect(r.status).toBe(200);
    expect(Object.fromEntries(r.headers)).toMatchObject({
      "content-type": "application/vnd.android.package-archive", "content-disposition": 'attachment; filename="Warehouse-Pro-9.9.9.apk"',
      "content-length": String(h.apk.length), "accept-ranges": "bytes", etag: `"${h.sha}"`,
    });
    expect((await bytes(r)).equals(h.apk)).toBe(true);
  });

  it("оборвалось на середине — докачивает остаток, и файл сходится", async () => {
    const app = await start(); const url = app.appFileUrl(5); const half = 1_500_000;
    const head = await bytes(await app.routes.request(url, { headers: { Range: `bytes=0-${half - 1}` } }));
    const rest = await app.routes.request(url, { headers: { Range: `bytes=${half}-`, "If-Range": `"${h.sha}"` } });
    expect(rest.status).toBe(206);
    expect(rest.headers.get("content-range")).toBe(`bytes ${half}-${h.apk.length - 1}/${h.apk.length}`);
    expect(Buffer.concat([head, await bytes(rest)]).equals(h.apk)).toBe(true);
  });

  it("вышла новая сборка — остаток к началу старой не приклеивает", async () => {
    const app = await start(); const url = app.appFileUrl(5);
    const again = await app.routes.request(url, { headers: { Range: "bytes=100-", "If-Range": '"previous"' } });
    expect(again.status).toBe(200);
    expect((await bytes(again)).length).toBe(h.apk.length);
    expect((await app.routes.request(url, { headers: { Range: "bytes=100-", "If-Match": '"previous"' } })).status).toBe(412);
  });

  it("файл уже весь — 416, а не тот же файл ещё раз", async () => {
    const app = await start();
    const r = await app.routes.request(app.appFileUrl(5), { headers: { Range: `bytes=${h.apk.length}-` } });
    expect([r.status, r.headers.get("content-range")]).toEqual([416, `bytes */${h.apk.length}`]);
  });

  it("на вопрос о заголовках отвечает, не открывая файл", async () => {
    const app = await start();
    const r = await app.routes.request(app.appFileUrl(5), { method: "HEAD" });
    expect([r.status, r.headers.get("content-length")]).toEqual([200, String(h.apk.length)]);
    expect(h.handles).toEqual([]);
  });

  it("чужая и просроченная метка: загрузчику — отказ, человеку — страница со свежей", async () => {
    const app = await start(); const good = app.appFileUrl(5);
    const old = app.appFileUrl(5, Date.now() - 24 * 3_600_000 - 60_000);
    for (const url of [good.replace("/5.", "/6."), good.replace(/\.[\w-]{22}\//, `.${"A".repeat(22)}/`), old]) {
      expect((await app.routes.request(url)).status, url).toBe(403);
      const page = await app.routes.request(url, { headers: { Accept: "text/html,application/xhtml+xml" } });
      expect([page.status, page.headers.get("location")], url).toEqual([302, "/api/app"]);
    }
    const nearlyOld = app.appFileUrl(5, Date.now() - 23 * 3_600_000);
    expect((await app.routes.request(nearlyOld, { method: "HEAD" })).status).toBe(200);
  });

  it("файла нет — 503 загрузчику и страница человеку, а не пустой APK", async () => {
    h.source = null;
    const app = await start();
    expect((await app.routes.request(app.appFileUrl(5))).status).toBe(503);
    expect((await app.routes.request(app.appFileUrl(5), { headers: { Accept: "text/html" } })).headers.get("location")).toBe("/api/app");
  });

  it("сотня загрузок в час от одного человека — предел", async () => {
    const app = await start(); h.allowed = false;
    expect((await app.routes.request(app.appFileUrl(5))).status).toBe(429);
  });

  it("телефон ушёл из сети посреди загрузки — файл закрыт, а не висит открытым", async () => {
    const app = await start();
    const server = http.createServer(getRequestListener(app.routes.fetch, { overrideGlobalObjects: false }));
    await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
    try {
      await new Promise<void>((done, fail) => {
        http.get(`http://127.0.0.1:${(server.address() as AddressInfo).port}${app.appFileUrl(5)}`, res => { res.once("data", () => { res.destroy(); done(); }); }).on("error", fail);
      });
      expect(h.handles).toHaveLength(1);
      await vi.waitFor(() => expect(h.handles[0].fd).toBe(-1));
    } finally {
      server.closeAllConnections(); server.close();
    }
  });
});
