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
 *
 * ── Когда просить прежнюю версию уйти ───────────────────────────────────────
 *
 * Уходит она, только когда ничем не занята, а все запросы страницы идут через
 * неё. Просили в самый миг перехода — и запросы нового раздела её будили. Через
 * четыре секунды страница перезагружалась, не дождавшись, и отвечала ей всё та
 * же прежняя версия: человек видел перезагрузку, оставался на старом и не знал
 * об этом (нашли 27.12.2026 в настоящем Chrome). Поэтому просим, когда раздел
 * догрузился, а пока она не ушла, сами не перезагружаемся.
 */
import { APP_PAGE } from "@contracts/app-page";

/** Как часто открытая вкладка спрашивает о новой версии. */
const LOOK_EVERY_MS = 30 * 60_000;
/** Вернулись на вкладку или появилась связь — спросить, но не чаще этого. */
const LOOK_APART_MS = 10 * 60_000;
/** Раздел только открыли: дать ему начать загрузку, прежде чем судить, занят ли он. */
const OPENING_MS = 500;
/** Как часто смотреть, освободилась ли страница. */
const POLL_MS = 250;
/** Дольше не ждём, пока раздел догрузится: на связи в поле это бывают минуты. */
const LOADING_MS = 10_000;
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

/** Сколько раз только что пробовали уйти с этой сборки — и всё ещё на ней. */
function tries(): number {
  try {
    const last = JSON.parse(sessionStorage.getItem(TRIED_KEY) ?? "null") as { from?: string; at?: number; n?: number } | null;
    return last?.from === (ownBuild() ?? "") && Date.now() - Number(last.at) < TRY_APART_MS ? last.n ?? 1 : 0;
  } catch { return Infinity; } // не запомнить попытку — не поручиться, что не закружимся
}
function noteTry(): boolean {
  try { sessionStorage.setItem(TRIED_KEY, JSON.stringify({ from: ownBuild() ?? "", at: Date.now(), n: tries() + 1 })); return true; }
  catch { return false; }
}

/** Открой страницу сейчас — пришла бы другая сборка? Отвечает служебный работник, а если его нет — сервер. */
async function otherBuildAnswers(): Promise<boolean> {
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
  /** Раздел ещё грузится: запросы держат прежнюю версию, и новой она место не уступит. */
  loading: () => boolean;
}

export function createAppUpdate({ reload, busy, loading }: Page) {
  const worker = typeof navigator !== "undefined" ? navigator.serviceWorker as ServiceWorkerContainer | undefined : undefined;
  let registration: ServiceWorkerRegistration | undefined;
  /** Первый в жизни служебный работник тоже «берёт страницу», но это не обновление. */
  let controlled = !!worker?.controller;
  let ready = false;
  let touched = false;
  let going = false;
  /** «Обновить» нажал сам человек. */
  let asked = false;
  /** Страница ещё прежняя, а отвечает на её запросы уже новая версия: перезагрузка точно поможет. */
  let newAtHelm = false;
  /** С какого мига ждём, пока раздел догрузится. */
  let since = 0;
  let section: string | null = null;
  let lookedAt = Date.now();
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let takeoverTimer: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();

  function found() {
    if (!ready) { ready = true; watchers.forEach(tell => tell()); }
    soon();
  }

  function soon() {
    clearTimeout(settleTimer);
    if (!ready) return;
    since = Date.now();
    settleTimer = setTimeout(settle, OPENING_MS);
  }

  /** Включить новую версию, если терять нечего. */
  function settle() {
    clearTimeout(settleTimer);
    if (!ready || touched || going || navigator.onLine === false) return;
    if (busy() || (loading() && Date.now() - since < LOADING_MS)) { settleTimer = setTimeout(settle, POLL_MS); return; }
    if (tries() < (newAtHelm ? 2 : 1) && noteTry()) go();
  }

  function go() {
    if (going) return;
    going = true;
    const waiting = registration?.waiting;
    // Новую версию уже включила другая вкладка, или служебного работника нет.
    if (!waiting) { leave(); return; }
    waiting.postMessage({ type: "SKIP_WAITING" });
    takeoverTimer = setTimeout(late, TAKEOVER_MS);
  }

  /**
   * Прежняя версия занята и места не уступила. Перезагрузиться сейчас — получить
   * её же, поэтому сами ждём, пока уйдёт: о смене скажет controllerchange. Но
   * нажавшего «Обновить» ждать не заставишь: вернётся старая — заметим в follow().
   */
  function late() {
    if (asked) leave(); else going = false;
  }

  function leave() {
    clearTimeout(takeoverTimer);
    // Взялся за дело, пока новая версия брала страницу: ждём следующего раздела.
    if (touched && !asked) { going = false; return; }
    // Новая версия ещё прибирает за прежней, на телефоне это секунды, и страницу
    // до тех пор не отдаст: перезагрузились бы посреди набранного. Ждём её.
    const next = worker?.controller;
    if (next?.state === "activating" && !asked) { next.addEventListener("statechange", leave, { once: true }); return; }
    asked = false;
    reload();
    // Страница осталась: на вопрос браузера о несохранённом ответили «остаться».
    setTimeout(() => { going = false; }, TAKEOVER_MS);
  }

  function onTakeover() {
    const first = !controlled;
    controlled = true;
    if (!first) newAtHelm = true;
    if (going) leave();
    else if (!first) found();
  }

  async function look() {
    if (ready || navigator.onLine === false) return;
    lookedAt = Date.now();
    try {
      if (registration) await registration.update();
      else if (await otherBuildAnswers()) found();
    } catch { /* нет связи или сервер перезапускается — спросим в следующий раз */ }
  }

  function onReturn() {
    if (document.visibilityState === "hidden") return;
    soon();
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
      // Только что уходили с этой сборки, а открылась опять она: ответить успела прежняя версия.
      if (tries() > 0) void otherBuildAnswers().then(other => { if (other) { newAtHelm = true; found(); } }, () => {});
      if (typeof caches !== "undefined") void caches.open(BY_PAGE_MARK).catch(() => {});
    },

    /** Открыли страницу: в новом разделе человек ещё ничего не трогал. */
    pageOpened(pathname: string) {
      const next = sectionOf(pathname);
      if (next === section) return;
      section = next;
      touched = staysQuiet(pathname);
      soon();
    },

    /** Нажали «Обновить». */
    now() { asked = true; noteTry(); if (newAtHelm) leave(); else go(); },

    isReady: () => ready,
    subscribe(tell: () => void) { watchers.add(tell); return () => { watchers.delete(tell); }; },
  };
}
