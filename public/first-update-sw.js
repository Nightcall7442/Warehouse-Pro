/*
  Помощь тем, кто застрял на старой версии. Подключается к sw.js (importScripts
  в vite.config.ts). Когда таких страниц ни у кого не останется, файл можно
  убрать: после 01.07.2027.

  1. Страницы, собранные до 24.12.2026, включают новую версию только по кнопке
  «Обновить» в сообщении; закрыл его — и F5 возвращает старую сколько угодно.
  Сами себя они уже не исправят, а служебный работник может: не ждать кнопки.

  Делает он это, только если открыта одна вкладка. Новую версию браузер ищет,
  когда страницу открывают или обновляют, — значит, эту вкладку только что
  открыли, и набранного в ней нет. Вкладок несколько — в другой могут
  заполнять приход, там всё остаётся по кнопке.

  Новые страницы ставят метку и решают сами (src/lib/app-update.ts).
*/
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    if (!self.registration.active) return;            // первая установка: ждать некого
    if (await caches.has("update-by-page")) return;   // страница обновляется сама
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (tabs.length < 2) await self.skipWaiting();
  })());
});

/*
  2. Страницы, собранные 24–27.12.2026, просят новую версию взять их на себя и
  через четыре секунды перезагружаются, даже если прежняя ещё не ушла. Она
  успевает ответить своей же старой страницей, а новая берёт её на себя мигом
  позже — и страница не знает, что устарела.

  Узнать такую можно: когда просили смениться, её ещё не было, а отдали её не
  мы. Смена случилась сразу после перезагрузки — значит, странице секунда-две и
  набранного в ней нет: открываем заново.
*/
const RELOADS_AFTER_MS = 4_000;
/** Первый же запрос такой страницы приходит сразу после смены; позже — это уже кто-то другой. */
const ASKS_WITHIN_MS = 15_000;
let turn = null;
const servedHere = new Set();
self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "SKIP_WAITING") return;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((tabs) => {
    turn = { at: Date.now(), known: new Set(tabs.map((tab) => tab.id)) };
  }));
});
self.addEventListener("activate", () => {
  // Сменились позже — прежнюю держала другая вкладка, а в этой уже могут работать.
  if (turn && Date.now() - turn.at > RELOADS_AFTER_MS + 3_000) turn = null;
});
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") { servedHere.add(event.resultingClientId); return; }
  const id = event.clientId;
  // Не знает браузер resultingClientId — свою страницу от чужой не отличить: не помогаем.
  if (!turn || !id || typeof event.resultingClientId !== "string") return;
  if (turn.known.has(id) || servedHere.has(id)) return;
  if (Date.now() - turn.at > ASKS_WITHIN_MS) { turn = null; return; }
  event.waitUntil(self.clients.get(id).then((tab) => {
    if (!turn || !tab || !tab.navigate || tab.frameType === "nested") return null;
    if (!tab.url.startsWith(self.location.origin + "/")) return null;   // окно печати: blob:, about:blank
    turn = null;                                      // не больше одного раза
    return tab.navigate(tab.url);
  }).catch(() => {}));
});
