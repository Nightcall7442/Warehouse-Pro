/**
 * Служебный работник помогает страницам, которые сами обновиться не умеют, —
 * public/first-update-sw.js.
 *
 * Собранные до 24.12.2026 ждут кнопки в сообщении. Собранные 24–27.12.2026
 * перезагружаются, не дождавшись, пока прежняя версия уйдёт, и получают её же.
 *
 * Нарочная поломка: убери turn.known или servedHere — падает «не трогаем»;
 * убери проверку в activate — «сменились не сразу»; ASKS_WITHIN_MS — «открыли
 * позже»; проверку адреса — «окно печати».
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const code = readFileSync(resolve(__dirname, "../../public/first-update-sw.js"), "utf-8");
async function install({ active = true, marked = false, tabs = 1 }) {
  const skipWaiting = vi.fn(async () => {});
  const self = Object.assign(new EventTarget(), {
    registration: { active: active ? {} : null }, skipWaiting,
    clients: { matchAll: vi.fn(async () => Array.from({ length: tabs })) },
  });
  const has = vi.fn(async (name: string) => marked && name === "update-by-page");
  new Function("self", "caches", code)(self, { has });
  let work: Promise<void> | undefined;
  self.dispatchEvent(Object.assign(new Event("install"), { waitUntil: (p: Promise<void>) => { work = p; } }));
  await work;
  return skipWaiting;
}

it("одна вкладка на старой странице — новая версия не ждёт кнопки", async () => {
  expect(await install({})).toHaveBeenCalledTimes(1);
});
it("вкладок две — в другой могут заполнять приход, всё остаётся по кнопке", async () => {
  expect(await install({ tabs: 2 })).not.toHaveBeenCalled();
});
it("страница уже умеет обновляться сама — решает она", async () => {
  expect(await install({ marked: true })).not.toHaveBeenCalled();
});
it("первая установка — помогать некому", async () => {
  expect(await install({ active: false })).not.toHaveBeenCalled();
});
/** Новая версия, которую попросили смениться при открытых вкладках known; дальше — события браузера. */
async function asked({ after = 4_100, known = ["work"], frame = "top-level", url = "https://x/agent/shops" } = {}) {
  const navigate = vi.fn(async () => null);
  const self = Object.assign(new EventTarget(), {
    skipWaiting: vi.fn(), registration: { active: {} }, location: { origin: "https://x" },
    clients: {
      matchAll: vi.fn(async () => known.map(id => ({ id }))),
      get: vi.fn(async (id: string) => ({ id, url, frameType: frame, navigate })),
    },
  });
  new Function("self", "caches", code)(self, { has: vi.fn(async () => true) });
  const send = async (type: string, more: object) => {
    let work: Promise<unknown> | undefined;
    self.dispatchEvent(Object.assign(new Event(type), { waitUntil: (p: Promise<unknown>) => { work = p; } }, more));
    await work;
  };
  await send("message", { data: { type: "SKIP_WAITING" } });
  vi.advanceTimersByTime(after);
  await send("activate", {});
  const asks = (clientId: string, knowsPages = true) => send("fetch", { clientId, request: { mode: "cors" }, ...(knowsPages && { resultingClientId: "" }) });
  const serve = (id: string) => send("fetch", { clientId: "", resultingClientId: id, request: { mode: "navigate" } });
  return { navigate, asks, serve };
}

it("страница перезагрузилась раньше смены, и ей ответила прежняя версия — открываем заново, один раз", async () => {
  const { navigate, asks } = await asked();
  await asks("fresh");
  expect(navigate).toHaveBeenCalledExactlyOnceWith("https://x/agent/shops");
  await asks("fresh"); await asks("other");
  expect(navigate).toHaveBeenCalledTimes(1);
});
it("вкладку, где работают, и страницу, которую отдала уже новая версия, не трогаем", async () => {
  const { navigate, asks, serve } = await asked({ known: ["work", "invoice"] });
  await asks("work"); await asks("invoice");
  await serve("mine"); await asks("mine");
  expect(navigate).not.toHaveBeenCalled();
});
it("сменились не сразу после перезагрузки — в странице уже могут работать", async () => {
  const { navigate, asks } = await asked({ after: 7_500 });
  await asks("fresh");
  expect(navigate).not.toHaveBeenCalled();
});
it("окно, которое открыли позже, — уже не та страница", async () => {
  const { navigate, asks } = await asked();
  vi.advanceTimersByTime(12_000);
  await asks("fresh");
  expect(navigate).not.toHaveBeenCalled();
});
it.each(["blob:https://x/3f2a", "about:blank"])("окно печати %s не перезагружаем: вышло бы пустым", async url => {
  const { navigate, asks } = await asked({ url });
  await asks("print");
  expect(navigate).not.toHaveBeenCalled();
});
it("окно внутри страницы и браузер, где свою страницу не узнать, — не трогаем", async () => {
  const inside = await asked({ frame: "nested" });
  await inside.asks("frame");
  expect(inside.navigate).not.toHaveBeenCalled();
  const blind = await asked();
  await blind.asks("fresh", false);
  expect(blind.navigate).not.toHaveBeenCalled();
});

it("файл подключён к служебному работнику и отдаётся без суточного кэша", () => {
  expect(readFileSync(resolve(__dirname, "../../vite.config.ts"), "utf-8")).toMatch(/importScripts:\s+\["\/first-update-sw\.js"\]/);
  // api/lib/vite.ts: «no-cache» — тому, что кончается на sw.js.
  expect(readFileSync(resolve(__dirname, "../../api/lib/vite.ts"), "utf-8")).toContain('reqPath.endsWith("sw.js")');
});
