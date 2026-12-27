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
 * печатает»; убери tries() — падает «не закружится»; убери в leave() проверку
 * touched — падает «взялся за дело»; сделай late() перезагрузкой для всех —
 * падает «места не уступила»; убери loading() — падает «догрузится»; убери
 * staysQuiet из pageOpened — падают проверки страницы «Приложение».
 *
 * Сообщение на экране — update-prompt.test.tsx, помощь страницам прежних
 * сборок — first-update-sw.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppUpdate, sectionOf } from "@/lib/app-update";
import { FakeRegistration, FakeWorker } from "./helpers/fake-service-worker";

const MIN = 60_000;

let container: EventTarget & { controller: unknown };
let stop: () => void = () => {};
const reload = vi.fn();
let writing = false;
let loading = false;
/** Раздел открылся, и страница посмотрела, не пора ли. */
const opened = () => { vi.advanceTimersByTime(600); };

function tab({ worker = true, controller = {} as unknown } = {}) {
  container = Object.assign(new EventTarget(), { controller });
  Object.defineProperty(navigator, "serviceWorker", { value: worker ? container : undefined, configurable: true });
  const update = createAppUpdate({ reload, busy: () => writing, loading: () => loading });
  stop = update.start();
  update.pageOpened("/orders");
  const reg = new FakeRegistration();
  if (worker) update.follow(reg as unknown as ServiceWorkerRegistration);
  return { update, reg };
}
const takeover = () => { container.dispatchEvent(new Event("controllerchange")); };
const touch = () => { window.dispatchEvent(new Event("pointerdown")); };
const setOnline = (on: boolean) => { Object.defineProperty(navigator, "onLine", { value: on, configurable: true }); };

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear(); writing = false; loading = false; sessionStorage.clear(); setOnline(true);
  vi.stubGlobal("caches", { open: vi.fn(async () => ({})) });
});
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals(); document.head.innerHTML = ""; });

describe("новая версия включается сама", () => {
  it("страницу открыли и ничего не трогали — включается сразу", () => {
    const { reg } = tab();
    const next = reg.release();
    opened();
    expect(next.posted).toEqual([{ type: "SKIP_WAITING" }]);
    expect(reload).not.toHaveBeenCalled();
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("новая версия ждала ещё до открытия страницы — F5 её и включает", () => {
    Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), { controller: {} }), configurable: true });
    const update = createAppUpdate({ reload, busy: () => false, loading: () => false });
    stop = update.start();
    update.pageOpened("/orders");
    const reg = new FakeRegistration();
    reg.waiting = new FakeWorker("installed");
    update.follow(reg as unknown as ServiceWorkerRegistration);
    opened();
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
    opened();
    expect(next.posted).toHaveLength(1);
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("пока новая версия брала страницу, человек взялся за дело — перезагрузка ждёт следующего раздела", () => {
    const { update, reg } = tab();
    const next = reg.release();
    opened();
    expect(next.posted).toHaveLength(1);
    vi.advanceTimersByTime(3_000);
    touch();
    reg.waiting = null;
    takeover();
    vi.advanceTimersByTime(2 * MIN);
    expect(reload).not.toHaveBeenCalled();
    expect(update.isReady()).toBe(true);       // сообщение с кнопкой на экране
    update.pageOpened("/shops");
    opened();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("раздел ещё грузится — новая версия ждёт, пока догрузится, но не дольше десяти секунд", () => {
    const { update, reg } = tab();
    touch();
    const next = reg.release();
    update.pageOpened("/shops");
    vi.advanceTimersByTime(200);
    loading = true;                            // запросы раздела держат прежнюю версию
    vi.advanceTimersByTime(3_000);
    expect(next.posted).toEqual([]);
    loading = false;
    vi.advanceTimersByTime(300);
    expect(next.posted).toHaveLength(1);

    stop(); sessionStorage.clear(); loading = true;
    const slow = tab().reg.release();
    vi.advanceTimersByTime(9_000);
    expect(slow.posted).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(slow.posted).toHaveLength(1);
  });

  it("новая версия ещё прибирает за прежней — страница ждёт её, а коснулись экрана — остаётся", () => {
    const taking = () => { const sw = new FakeWorker("activating"); container.controller = sw; takeover(); return sw; };
    const calm = tab();
    calm.reg.release();
    opened();
    const ready = taking();
    vi.advanceTimersByTime(6_000);
    expect(reload).not.toHaveBeenCalled();
    ready.become("activated");
    expect(reload).toHaveBeenCalledTimes(1);
    stop(); sessionStorage.clear();

    const { update, reg } = tab();
    reg.release();
    opened();
    const next = taking();
    touch();
    next.become("activated");
    expect(reload).toHaveBeenCalledTimes(1);   // только та, первая
    reg.waiting = null;
    update.pageOpened("/shops");
    opened();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("новая версия прибирает, а человек нажал «Обновить» — перезагружаемся сразу: подождёт уже браузер", () => {
    const { update, reg } = tab();
    reg.release();
    opened();
    container.controller = new FakeWorker("activating");
    takeover();
    vi.advanceTimersByTime(20_000);            // прибирает бесконечно
    expect(reload).not.toHaveBeenCalled();
    touch();
    update.now();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("сменилась позже, сама, и ещё прибирает — страница ждёт и тогда", () => {
    const { reg } = tab();
    reg.release();
    vi.advanceTimersByTime(25_000);            // места ей не уступали
    reg.waiting = null;
    const next = new FakeWorker("activating");
    container.controller = next;
    takeover();
    opened();
    expect(reload).not.toHaveBeenCalled();
    next.become("activated");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("прежняя версия занята и места не уступила — сами не перезагружаемся: ответила бы она же", () => {
    const { update, reg } = tab();
    const next = reg.release();
    vi.advanceTimersByTime(25_000);
    expect(next.posted).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
    reg.waiting = null;
    takeover();                                // ушла сама, через полминуты
    opened();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(update.isReady()).toBe(true);
  });

  it("нажали «Обновить», а прежняя всё не уступает — ждать не заставляем", () => {
    const { update, reg } = tab();
    touch();
    reg.release();
    update.now();
    vi.advanceTimersByTime(4_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("перезагрузились, а открылась опять прежняя — замечает это и включает новую, но один раз", async () => {
    document.head.innerHTML = `<script type="module" src="/assets/index-AAA.js"></script>`;
    let answers = "AAA";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`<script type="module" src="/assets/index-${answers}.js"></script>`)));
    const first = tab();
    touch();
    first.reg.release();
    first.update.now();
    vi.advanceTimersByTime(4_000);
    expect(reload).toHaveBeenCalledTimes(1);
    stop();

    answers = "BBB";                           // за рулём уже новая, а страница прежняя
    const again = tab();
    await vi.advanceTimersByTimeAsync(600);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(again.update.isReady()).toBe(true);
    stop();

    tab();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(reload).toHaveBeenCalledTimes(2);   // не закружилась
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
    const next = reg.release();
    opened();
    expect(next.posted).toEqual([]);
  });

  it("шаги нового заказа — одна работа: между ними не обновляем", () => {
    const { update, reg } = tab();
    update.pageOpened("/orders/new");
    touch();
    const next = reg.release();
    update.pageOpened("/orders/new/items");
    update.pageOpened("/orders/new/review");
    opened();
    expect(next.posted).toEqual([]);
    update.pageOpened("/orders/815");
    opened();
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
    opened();
    expect(next.posted).toEqual([]);
    setOnline(true);
    window.dispatchEvent(new Event("online"));
    opened();
    expect(next.posted).toHaveLength(1);
  });

  it("не закружится: не помогло — второй раз сама не пробует, а кнопка работает", () => {
    const first = tab();
    first.reg.release();
    opened();
    takeover();
    expect(reload).toHaveBeenCalledTimes(1);
    stop();

    const again = tab();                       // страница открылась снова, и снова старая
    const next = again.reg.release();
    opened();
    expect(next.posted).toEqual([]);
    expect(again.update.isReady()).toBe(true);
    again.update.now();
    expect(next.posted).toHaveLength(1);
  });

  it("обновились — и следующая версия через пять минут тоже включится сама", () => {
    const entry = (name: string) => { document.head.innerHTML = `<script type="module" src="/assets/index-${name}.js"></script>`; };
    entry("AAA");
    tab().reg.release();
    opened();
    takeover();
    stop();
    entry("BBB");
    vi.advanceTimersByTime(5 * MIN);
    const next = tab().reg.release();
    opened();
    expect(next.posted).toHaveLength(1);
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
    opened();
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
    opened();
    expect(next.posted).toHaveLength(1);
  });

  it("новая версия ждала ещё до этой страницы — подождёт и здесь", () => {
    const { update, reg } = tab();
    touch();
    const next = reg.release();
    update.pageOpened("/api/app");
    opened();
    expect(next.posted).toEqual([]);
    update.pageOpened("/shops");
    opened();
    expect(next.posted).toHaveLength(1);
  });
});

describe("несколько вкладок", () => {
  it("обновилась другая вкладка: эта, где работают, остаётся, пока не перейдут", () => {
    const { update } = tab();
    touch();
    takeover();
    opened();
    expect(reload).not.toHaveBeenCalled();
    expect(update.isReady()).toBe(true);
    update.pageOpened("/shops");
    opened();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("самая первая установка — не обновление: страница не перезагружается", () => {
    const { update, reg } = tab({ controller: null });
    reg.active = null;
    reg.release();
    takeover();
    opened();
    expect(update.isReady()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("открытая вкладка узнаёт о новой версии", () => {
  it("ставит метку: на этом устройстве страница уже обновляется сама (public/first-update-sw.js)", () => {
    tab();
    expect(caches.open).toHaveBeenCalledWith("update-by-page");
  });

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
    opened();
    expect(reload).toHaveBeenCalledTimes(found ? 1 : 0);
  });
});
