/**
 * Новая версия доходит до человека сама — но не посреди работы.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * 23.12.2026 исправили печать накладных, а назавтра арендатор снова писал, что
 * она не работает. Страницу отдаёт служебный работник из своей памяти, а новая
 * версия ждала, пока нажмут «Обновить» в сообщении. На деле это значило:
 *
 *   · вкладка, открытая с утра, о новой версии не узнавала вовсе;
 *   · F5 возвращал старую, сколько ни нажимай;
 *   · Ctrl+Shift+R показывал новую, но следующее F5 — опять старую.
 *
 * Сообщение просило «обновить, когда закончите», его закрывали — и работали на
 * старой версии неделями.
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 *
 * Открытая вкладка сама спрашивает, не вышла ли новая версия, и включает её в
 * первую же минуту, когда терять нечего: с тех пор как открыли страницу или
 * перешли в другой раздел, человек ничего не трогал. Тронул — появляется
 * сообщение с кнопкой, а версия включится сама при следующем переходе.
 *
 * Посреди работы страница по-прежнему не перезагружается: когда-то так пропадал
 * набранный приход на сорок строк (см. UpdatePrompt.tsx).
 */
import { APP_PAGE } from "@contracts/app-page";

/** Как часто открытая вкладка спрашивает о новой версии. */
const LOOK_EVERY_MS = 30 * 60_000;
/** Вернулись на вкладку или появилась связь — спросить, но не чаще этого. */
const LOOK_APART_MS = 10 * 60_000;
/** Сколько ждать, пока новая версия возьмёт страницу на себя. */
const TAKEOVER_MS = 4_000;
/** С одной и той же сборки вкладка уходит сама не чаще: иначе — перезагрузка по кругу. */
const TRY_APART_MS = 10 * 60_000;
const TRIED_KEY = "app_update_tried";

/**
 * Метка для public/first-update-sw.js: на этом устройстве страница уже умеет
 * обновляться сама, и помогать ей не нужно. Имя обязано совпадать.
 */
const BY_PAGE_MARK = "update-by-page";

/** Что считается работой на странице: после этого без спроса не обновляем. */
const TOUCHES = ["pointerdown", "keydown", "input", "wheel"] as const;

/**
 * Раздел, в котором человек работает: первые две части адреса. Шаги нового
 * заказа (/orders/new, /orders/new/items, /orders/new/review) — одна работа, а
 * не три, и обновляться между ними нельзя.
 */
export const sectionOf = (pathname: string) => pathname.split("/").slice(1, 3).join("/");

/**
 * На странице «Приложение» — ни перезагрузки, ни сообщения. Она приходит с
 * сервера мимо копии и уже новая, а сотрудник на ней ставит приложение, и в
 * инструкции у него «Нажмите „Установить“ или „Обновить“»: он нажал бы
 * «Обновить» в нашем сообщении и решил, что приложение поставлено. Копия
 * сменится, как только он перейдёт в другой раздел.
 */
export const staysQuiet = (pathname: string) => pathname === APP_PAGE;

const BUILD = /\/assets\/index-[\w-]+\.js/;

/** Какая сборка открыта. В разработке сборки нет. */
const ownBuild = () => [...document.scripts].map(s => BUILD.exec(s.src)?.[0]).find(Boolean);

/** Уже пробовали уйти с этой сборки, и только что: не помогло — значит, ждать кнопки. */
function justTried(): boolean {
  try {
    const own = ownBuild() ?? "";
    const last = JSON.parse(sessionStorage.getItem(TRIED_KEY) ?? "null") as { from?: string; at?: number } | null;
    if (last?.from === own && Date.now() - Number(last.at) < TRY_APART_MS) return true;
    sessionStorage.setItem(TRIED_KEY, JSON.stringify({ from: own, at: Date.now() }));
    return false;
  } catch { return true; } // не запомнить попытку — не поручиться, что не закружимся
}

/** Служебного работника нет — сравнить открытую сборку с той, что на сервере. */
async function serverHasOtherBuild(): Promise<boolean> {
  const own = ownBuild();
  if (!own) return false;
  const page = await fetch("/index.html", { cache: "no-store" });
  if (!page.ok) return false;
  const live = /<script[^>]+src="([^"]+)"/g;
  const html = await page.text();
  for (let m = live.exec(html); m; m = live.exec(html)) {
    const build = BUILD.exec(m[1])?.[0];
    if (build) return build !== own;
  }
  return false;
}

interface Page {
  reload: () => void;
  /** Идёт запись на сервер: перезагрузка оборвала бы её. */
  busy: () => boolean;
}

export function createAppUpdate({ reload, busy }: Page) {
  const worker = typeof navigator !== "undefined" ? navigator.serviceWorker as ServiceWorkerContainer | undefined : undefined;
  let registration: ServiceWorkerRegistration | undefined;
  /** Первый в жизни служебный работник тоже «берёт страницу», но это не обновление. */
  let controlled = !!worker?.controller;
  let ready = false;
  let touched = false;
  let going = false;
  /** «Обновить» нажал сам человек. */
  let asked = false;
  let section: string | null = null;
  let lookedAt = Date.now();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let takeoverTimer: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();

  function found() {
    if (!ready) { ready = true; watchers.forEach(tell => tell()); }
    settle();
  }

  /** Включить новую версию, если терять нечего. */
  function settle() {
    clearTimeout(settleTimer);
    if (!ready || touched || going || navigator.onLine === false) return;
    if (busy()) { settleTimer = setTimeout(settle, 500); return; }
    if (!justTried()) go();
  }

  function go() {
    if (going) return;
    going = true;
    const waiting = registration?.waiting;
    // Новую версию уже включила другая вкладка, или служебного работника нет.
    if (!waiting) { leave(); return; }
    waiting.postMessage({ type: "SKIP_WAITING" });
    takeoverTimer = setTimeout(leave, TAKEOVER_MS);
  }

  function leave() {
    clearTimeout(takeoverTimer);
    if (touched && !asked) {
      // Прежняя версия отдаёт страницу не сразу, до четырёх секунд, и человек
      // уже взялся за дело. Сообщение с кнопкой на экране, ждём следующего раздела.
      going = false;
      try { sessionStorage.removeItem(TRIED_KEY); } catch { /* память недоступна — останется кнопка */ }
      return;
    }
    asked = false;
    reload();
    // Страница осталась: на вопрос браузера о несохранённом ответили «остаться».
    setTimeout(() => { going = false; }, TAKEOVER_MS);
  }

  function onTakeover() {
    const first = !controlled;
    controlled = true;
    if (going) leave();
    else if (!first) found();
  }

  async function look() {
    if (ready || navigator.onLine === false) return;
    lookedAt = Date.now();
    try {
      if (registration) await registration.update();
      else if (await serverHasOtherBuild()) found();
    } catch { /* нет связи или сервер перезапускается — спросим в следующий раз */ }
  }

  function onReturn() {
    if (document.visibilityState === "hidden") return;
    settle();
    if (Date.now() - lookedAt >= LOOK_APART_MS) void look();
  }

  function onTouch() { touched = true; }

  return {
    /** Начать следить; возвращает, как перестать. */
    start() {
      TOUCHES.forEach(e => window.addEventListener(e, onTouch, { capture: true, passive: true }));
      worker?.addEventListener("controllerchange", onTakeover);
      document.addEventListener("visibilitychange", onReturn);
      window.addEventListener("online", onReturn);
      const every = setInterval(() => { void look(); }, LOOK_EVERY_MS);
      return () => {
        TOUCHES.forEach(e => window.removeEventListener(e, onTouch, { capture: true }));
        worker?.removeEventListener("controllerchange", onTakeover);
        document.removeEventListener("visibilitychange", onReturn);
        window.removeEventListener("online", onReturn);
        clearInterval(every);
        clearTimeout(settleTimer);
        clearTimeout(takeoverTimer);
      };
    },

    /** Служебный работник зарегистрирован: следить за его сменой. */
    follow(reg: ServiceWorkerRegistration | undefined) {
      if (!reg) return;
      registration = reg;
      const watch = (sw: ServiceWorker | null) => {
        // reg.active есть — значит, это замена, а не самая первая установка.
        const installed = () => { if (sw?.state === "installed" && reg.active) found(); };
        installed();
        sw?.addEventListener("statechange", installed);
      };
      watch(reg.waiting);
      watch(reg.installing);
      reg.addEventListener("updatefound", () => watch(reg.installing));
      if (typeof caches !== "undefined") void caches.open(BY_PAGE_MARK).catch(() => {});
    },

    /** Открыли страницу: в новом разделе человек ещё ничего не трогал. */
    pageOpened(pathname: string) {
      const next = sectionOf(pathname);
      if (next === section) return;
      section = next;
      touched = staysQuiet(pathname);
      settle();
    },

    /** Нажали «Обновить». */
    now() { asked = true; go(); },

    isReady: () => ready,
    subscribe(tell: () => void) { watchers.add(tell); return () => { watchers.delete(tell); }; },
  };
}
