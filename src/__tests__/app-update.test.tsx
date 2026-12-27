// @vitest-environment jsdom
/**
 * Новая версия доходит до человека сама — и никогда посреди работы.
 *
 * ── Жалоба, 24.12.2026 ──────────────────────────────────────────────────────
 *
 * Печать накладных починили накануне, а арендатор снова писал, что она не
 * работает: у него была открыта старая версия. F5 возвращал старую, а новая
 * ждала кнопки в сообщении, которое закрыли. Правила — в lib/app-update.ts.
 *
 * Вторая половина важнее первой: вкладка, в которой что-то набирают, сама не
 * перезагружается. Так однажды пропал приход на сорок строк.
 *
 * Нарочная поломка: убери в settle() проверку touched — падает «человек
 * печатает»; убери justTried() — падает «не закружится»; убери в leave() проверку
 * touched — падает «взялся за дело»; убери staysQuiet из pageOpened или из
 * UpdatePrompt — падают проверки страницы «Приложение».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, act } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createAppUpdate, sectionOf } from "@/lib/app-update";

const MIN = 60_000;

/** Служебный работник браузера — ровно то, чем пользуется app-update. */
class Worker extends EventTarget {
  state: string;
  posted: unknown[] = [];
  constructor(state: string) { super(); this.state = state; }
  postMessage(m: unknown) { this.posted.push(m); }
  become(state: string) { this.state = state; this.dispatchEvent(new Event("statechange")); }
}
class Registration extends EventTarget {
  active: Worker | null = new Worker("activated");
  waiting: Worker | null = null;
  installing: Worker | null = null;
  update = vi.fn(async () => {});
  /** Сервер отдал новую версию, и она установилась. */
  release() {
    const sw = new Worker("installing");
    this.installing = sw;
    this.dispatchEvent(new Event("updatefound"));
    this.installing = null; this.waiting = sw;
    sw.become("installed");
    return sw;
  }
}

let container: EventTarget & { controller: unknown };
let stop: () => void = () => {};
const reload = vi.fn();
let writing = false;

function tab({ worker = true, controller = {} as unknown } = {}) {
  container = Object.assign(new EventTarget(), { controller });
  Object.defineProperty(navigator, "serviceWorker", { value: worker ? container : undefined, configurable: true });
  const update = createAppUpdate({ reload, busy: () => writing });
  stop = update.start();
  update.pageOpened("/orders");
  const reg = new Registration();
  if (worker) update.follow(reg as unknown as ServiceWorkerRegistration);
  return { update, reg };
}
const takeover = () => { container.dispatchEvent(new Event("controllerchange")); };
const touch = () => { window.dispatchEvent(new Event("pointerdown")); };
const setOnline = (on: boolean) => { Object.defineProperty(navigator, "onLine", { value: on, configurable: true }); };

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear(); writing = false; sessionStorage.clear(); setOnline(true);
  vi.stubGlobal("caches", { open: vi.fn(async () => ({})) });
});
afterEach(() => { stop(); cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); document.head.innerHTML = ""; });

describe("новая версия включается сама", () => {
  it("страницу открыли и ничего не трогали — включается сразу", () => {
    const { reg } = tab();
    const next = reg.release();
    expect(next.posted).toEqual([{ type: "SKIP_WAITING" }]);
    expect(reload).not.toHaveBeenCalled();
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("новая версия ждала ещё до открытия страницы — F5 её и включает", () => {
    Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), { controller: {} }), configurable: true });
    const update = createAppUpdate({ reload, busy: () => false });
    stop = update.start();
    update.pageOpened("/orders");
    const reg = new Registration();
    reg.waiting = new Worker("installed");
    update.follow(reg as unknown as ServiceWorkerRegistration);
    expect(reg.waiting.posted).toEqual([{ type: "SKIP_WAITING" }]);
  });

  it("человек печатает — ничего не происходит; перешёл в другой раздел — включается", () => {
    const { update, reg } = tab();
    window.dispatchEvent(new Event("keydown"));
    const next = reg.release();
    vi.advanceTimersByTime(3 * 60 * MIN);
    expect(next.posted).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    expect(update.isReady()).toBe(true);

    update.pageOpened("/shops");
    expect(next.posted).toHaveLength(1);
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("пока новая версия брала страницу, человек взялся за дело — перезагрузка ждёт следующего раздела", () => {
    const { update, reg } = tab();
    expect(reg.release().posted).toHaveLength(1);
    vi.advanceTimersByTime(3_000);
    touch();
    vi.advanceTimersByTime(1_000);
    reg.waiting = null;
    takeover();
    vi.advanceTimersByTime(2 * MIN);
    expect(reload).not.toHaveBeenCalled();
    expect(update.isReady()).toBe(true);       // сообщение с кнопкой на экране
    update.pageOpened("/shops");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("версия уже включается, а человек нажал «Обновить» — страница перезагружается", () => {
    const { update, reg } = tab();
    reg.release();
    touch();
    update.now();
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerdown", "keydown", "input", "wheel"])("%s — это уже работа", event => {
    const { reg } = tab();
    window.dispatchEvent(new Event(event));
    expect(reg.release().posted).toEqual([]);
  });

  it("шаги нового заказа — одна работа: между ними не обновляем", () => {
    const { update, reg } = tab();
    update.pageOpened("/orders/new");
    touch();
    const next = reg.release();
    update.pageOpened("/orders/new/items");
    update.pageOpened("/orders/new/review");
    expect(next.posted).toEqual([]);
    update.pageOpened("/orders/815");
    expect(next.posted).toHaveLength(1);
  });

  it("разделы различаются первыми двумя частями адреса", () => {
    expect(sectionOf("/orders/new/items")).toBe(sectionOf("/orders/new"));
    expect(sectionOf("/orders/5")).not.toBe(sectionOf("/orders"));
    expect(sectionOf("/")).not.toBe(sectionOf("/orders"));
  });

  it("запись на сервер не обрывается: ждём, пока закончится", () => {
    const { reg } = tab();
    writing = true;
    const next = reg.release();
    vi.advanceTimersByTime(5_000);
    expect(next.posted).toEqual([]);
    writing = false;
    vi.advanceTimersByTime(600);
    expect(next.posted).toHaveLength(1);
  });

  it("пока ждали записи, человек начал печатать — не обновляем", () => {
    const { reg } = tab();
    writing = true;
    const next = reg.release();
    touch();
    writing = false;
    vi.advanceTimersByTime(5_000);
    expect(next.posted).toEqual([]);
  });

  it("без связи не обновляем, а появилась — обновляем", () => {
    const { reg } = tab();
    setOnline(false);
    const next = reg.release();
    expect(next.posted).toEqual([]);
    setOnline(true);
    window.dispatchEvent(new Event("online"));
    expect(next.posted).toHaveLength(1);
  });

  it("не закружится: не помогло — второй раз сама не пробует, а кнопка работает", () => {
    const first = tab();
    first.reg.release();
    vi.advanceTimersByTime(4_000);            // новая версия так и не взяла страницу
    expect(reload).toHaveBeenCalledTimes(1);
    stop();

    const again = tab();                       // страница открылась снова, и снова старая
    const next = again.reg.release();
    expect(next.posted).toEqual([]);
    expect(again.update.isReady()).toBe(true);
    again.update.now();
    expect(next.posted).toHaveLength(1);
  });

  it("обновились — и следующая версия через пять минут тоже включится сама", () => {
    const entry = (name: string) => { document.head.innerHTML = `<script type="module" src="/assets/index-${name}.js"></script>`; };
    entry("AAA");
    tab().reg.release();
    takeover();
    stop();
    entry("BBB");
    vi.advanceTimersByTime(5 * MIN);
    expect(tab().reg.release().posted).toHaveLength(1);
  });

  it("на вопрос браузера о несохранённом ответили «остаться» — спросит при следующем переходе", () => {
    const { update, reg } = tab();
    touch();
    reg.release();
    update.now();
    takeover();
    reg.waiting = null;                        // новая версия уже у руля
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4_000);
    expect(reload).toHaveBeenCalledTimes(1);   // второй раз подряд не спрашиваем
    update.pageOpened("/shops");
    expect(reload).toHaveBeenCalledTimes(2);
  });
});

describe("страница «Приложение»", () => {
  it("сотрудник ставит приложение: сайт под ним не перезагружается, а обновится в следующем разделе", () => {
    const { update, reg } = tab();
    update.pageOpened("/api/app");
    const next = reg.release();                // ничего не трогали — и всё равно тихо
    vi.advanceTimersByTime(60 * MIN);
    window.dispatchEvent(new Event("online"));
    expect(next.posted).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
    update.pageOpened("/shops");
    expect(next.posted).toHaveLength(1);
  });

  it("новая версия ждала ещё до этой страницы — подождёт и здесь", () => {
    const { update, reg } = tab();
    touch();
    const next = reg.release();
    update.pageOpened("/api/app");
    expect(next.posted).toEqual([]);
    update.pageOpened("/shops");
    expect(next.posted).toHaveLength(1);
  });
});

describe("несколько вкладок", () => {
  it("обновилась другая вкладка: эта, где работают, остаётся, пока не перейдут", () => {
    const { update } = tab();
    touch();
    takeover();
    expect(reload).not.toHaveBeenCalled();
    expect(update.isReady()).toBe(true);
    update.pageOpened("/shops");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("самая первая установка — не обновление: страница не перезагружается", () => {
    const { update, reg } = tab({ controller: null });
    reg.active = null;
    reg.release();
    takeover();
    expect(update.isReady()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("открытая вкладка узнаёт о новой версии", () => {
  it("спрашивает раз в полчаса; без связи — нет; отказ сервера не мешает", async () => {
    const { reg } = tab();
    await vi.advanceTimersByTimeAsync(29 * MIN);
    expect(reg.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * MIN);
    expect(reg.update).toHaveBeenCalledTimes(1);
    reg.update.mockRejectedValueOnce(new Error("502"));
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(reg.update).toHaveBeenCalledTimes(2);
    setOnline(false);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(reg.update).toHaveBeenCalledTimes(2);
  });

  it("вернулись на вкладку — спрашивает, но не чаще раза в десять минут", async () => {
    const { reg } = tab();
    const back = () => document.dispatchEvent(new Event("visibilitychange"));
    back();
    expect(reg.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(11 * MIN);
    back(); back();
    expect(reg.update).toHaveBeenCalledTimes(1);
  });

  const page = (name: string) => `<html><script type="application/ld+json">{}</script><script type="module" crossorigin src="/assets/index-${name}.js"></script></html>`;
  it.each([
    ["другая сборка — узнаёт", page("BBB"), 200, true],
    ["та же сборка", page("AAA"), 200, false],
    ["сервер перезапускается и отдаёт запасную страницу", page("BBB"), 502, false],
    ["вместо страницы пришло что-то другое", "<html>Технические работы</html>", 200, false],
  ])("служебного работника нет: %s", async (_name, html, status, found) => {
    document.head.innerHTML = `<script type="module" src="/assets/index-AAA.js"></script>`;
    const ask = vi.fn(async () => new Response(html, { status }));
    vi.stubGlobal("fetch", ask);
    const { update } = tab({ worker: false });
    touch();
    await vi.advanceTimersByTimeAsync(31 * MIN);
    expect(ask).toHaveBeenCalledWith("/index.html", { cache: "no-store" });
    expect(update.isReady()).toBe(found);
    expect(reload).not.toHaveBeenCalled();
    update.pageOpened("/shops");
    expect(reload).toHaveBeenCalledTimes(found ? 1 : 0);
  });
});

describe("помощь страницам, которые сами обновляться не умеют", () => {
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
  it("метку страница ставит под тем же именем", () => {
    tab();
    expect(caches.open).toHaveBeenCalledWith("update-by-page");
  });
  it("файл подключён к служебному работнику и отдаётся без суточного кэша", () => {
    expect(readFileSync(resolve(__dirname, "../../vite.config.ts"), "utf-8")).toMatch(/importScripts:\s+\["\/first-update-sw\.js"\]/);
    // api/lib/vite.ts: «no-cache» — тому, что кончается на sw.js.
    expect(readFileSync(resolve(__dirname, "../../api/lib/vite.ts"), "utf-8")).toContain('reqPath.endsWith("sw.js")');
  });
});

describe("сообщение на экране", () => {
  /** Страница, на которой уже что-то трогали, и новая версия, установленная после этого. */
  async function open(path: string) {
    vi.useRealTimers();
    Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), { controller: {} }), configurable: true });
    vi.resetModules();
    const options: { onRegisteredSW?: (url: string, r: unknown) => void } = {};
    vi.doMock("virtual:pwa-register/react", () => ({ useRegisterSW: (o: object) => { Object.assign(options, o); } }));
    vi.doMock("@/providers/trpc", () => ({ queryClient: { isMutating: () => 0 } }));
    const { UpdatePrompt } = await import("@/components/UpdatePrompt");
    const { Toaster } = await import("sonner");
    const { MemoryRouter, useNavigate } = await import("react-router");
    const Go = () => { const go = useNavigate(); return <button onClick={() => { void go("/shops"); }}>дальше</button>; };
    render(<MemoryRouter initialEntries={[path]}><Go /><UpdatePrompt /><Toaster /></MemoryRouter>);

    const reg = new Registration();
    act(() => { options.onRegisteredSW?.("/sw.js", reg); touch(); });
    let next!: Worker;
    act(() => { next = reg.release(); });
    return next;
  }
  afterEach(() => { vi.doUnmock("virtual:pwa-register/react"); vi.doUnmock("@/providers/trpc"); });

  it("на странице «Приложение» молчит: «Обновить» приняли бы за установку приложения", async () => {
    const next = await open("/api/app");
    await new Promise(r => setTimeout(r, 100));
    expect(screen.queryByText("Доступна новая версия")).toBeNull();
    expect(next.posted).toEqual([]);
    act(() => { screen.getByText("дальше").click(); });
    expect(next.posted).toHaveLength(1);
  });

  it("человек занят — видит, что версия включится сама, и кнопку; окно поверх страницы — тоже работа", async () => {
    const next = await open("/orders");
    expect(await screen.findByText("Доступна новая версия")).toBeTruthy();
    expect(screen.getByText(/Включится сама, когда откроете другой раздел/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Обновить" })).toBeTruthy();
    expect(next.posted).toEqual([]);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.appendChild(dialog);
    act(() => { screen.getByText("дальше").click(); });
    await new Promise(r => setTimeout(r, 50));
    expect(next.posted).toEqual([]);
    dialog.remove();
    await vi.waitFor(() => expect(next.posted).toHaveLength(1), { timeout: 2_000 });
  });
});
