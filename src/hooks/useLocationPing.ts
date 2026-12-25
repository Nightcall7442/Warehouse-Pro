import { useEffect, useRef, useSyncExternalStore } from "react";
import { trpc } from "@/providers/trpc";

/*
  Точка местоположения из браузера — сама, раз в десять минут.

  ── Что было ────────────────────────────────────────────────────────────────

  На экране «GPS» стоял переключатель «Авто-трекинг», обещавший слежение.
  Браузер слежения в фоне не умеет: свернул вкладку — таймеры заморожены,
  след обрывается. Переключатель обещал то, чего веб дать не может, а
  включённым он оставался только пока агент сидел на этом одном экране.

  ── Что теперь ──────────────────────────────────────────────────────────────

  Решение владельца: в вебе никакого «авто-слежения», просто раз в десять
  минут точка уходит сама, пока приложение открыто — с любого экрана, без
  кнопок. Спрятали вкладку — молчим (в фоне браузер всё равно не даст),
  вернулись — если прошло десять минут, шлём сразу. Точность «грубая» и
  свежая позиция из кэша до пяти минут: батарею это не трогает. Отказ в
  доступе к геолокации — молчим до следующего запуска: спрашивать каждые
  десять минут значит раздражать, а не следить.

  «Грубая» — это по вышкам и Wi-Fi: в городе десятки метров, в кишлаке и на
  трассе — километр, а такую точку сервер не берёт ни на карту, ни в проверку
  визита. Вышло хуже двухсот метров — один раз спрашиваются спутники.

  И ещё одна точка — в момент отметки визита (pingNow): за десять минут между
  точками успевают зайти в магазин и уехать, и честный визит выглядел
  непроверенным. Так же делает мобильное приложение (lib/visit-ping).

  Настоящий фоновый след — только у мобильного приложения (там следит
  система, а не вкладка).
*/
export const PING_MS = 10 * 60 * 1000;
export const PING_MIN = PING_MS / 60_000;
/** Ключ — на человека: за одним компьютером работают по очереди, и точка
    одного не должна глушить точки другого и подписываться «отправлено» у него. */
const lastKey = (userId: number) => `gps_last_ping:${userId}`;
const FIX: PositionOptions = { enableHighAccuracy: false, timeout: 30_000, maximumAge: 5 * 60_000 };
/** Спутники: когда грубо не вышло и когда отмечают визит. Память — ноль: браузер
    смотрит только на возраст точки и отдал бы ту же грубую, что нашёл секунду назад. */
const SHARP: PositionOptions = { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 };
/** Хуже — сервер точку не считает (api/services/visit-stay, MAX_ACCURACY_M). */
const ROUGH_M = 200;

let atShop: (() => void) | null = null;
/** Визит отмечен — точка сразу, не дожидаясь десяти минут. Не вышло — молча: визит уже отмечен. */
export const pingNow = () => atShop?.();

/** Пора ли слать: прошло ли PING_MS с последней точки (или её не было). */
export function shouldPing(lastAt: number | null, now: number): boolean {
  return lastAt === null || now - lastAt >= PING_MS;
}

// ── Когда ушла последняя точка: читает экран «GPS», пишет хук ────────────────
const listeners = new Set<() => void>();
/** Приватный режим: хранилища нет — помним в памяти. */
const kept = new Map<number, number>();
function setLast(userId: number, at: number) {
  kept.set(userId, at);
  try { localStorage.setItem(lastKey(userId), String(at)); } catch { /* хватит памяти */ }
  listeners.forEach(l => l());
}
export function getLastPing(userId: number): number | null {
  // Сначала хранилище: точку могла отправить соседняя вкладка.
  try {
    const at = Number(localStorage.getItem(lastKey(userId)));
    if (at > 0) return at;
  } catch { /* хватит памяти */ }
  return kept.get(userId) ?? null;
}
function subscribeLastPing(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
export function useLastPing(userId: number): number | null {
  return useSyncExternalStore(subscribeLastPing, () => getLastPing(userId), () => null);
}

export function useLocationPing(enabled: boolean, userId = 0): void {
  const save = trpc.agent.saveLocation.useMutation({ onSuccess: (_r, vars) => setLast(userId, vars.recordedAt ? Date.parse(vars.recordedAt) : Date.now()) });
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; }, [save]);

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !navigator.geolocation) return;
    let denied = false;
    let looking = false;
    let visited = false;
    let sought: number | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const done = (pos: GeolocationPosition | null) => {
      looking = false;
      if (pos) {
        saveRef.current.mutate({
          lat: String(pos.coords.latitude), lng: String(pos.coords.longitude),
          accuracy: String(Math.round(pos.coords.accuracy)),
          recordedAt: new Date(pos.timestamp || Date.now()).toISOString(),
        });
      }
      if (visited) visit();
    };
    const refused = (e: GeolocationPositionError) => { if (e.code === e.PERMISSION_DENIED) denied = true; return denied; };
    /** Сначала так; не нашлось или вышло грубо — иначе, и уходит лучшее из двух. */
    const send = (first: PositionOptions, second: PositionOptions) => {
      if (denied || looking || document.hidden || !navigator.onLine) return;
      looking = true;
      const again = (was: GeolocationPosition | null) => {
        // Под крышей спутников нет, и через минуту не будет: спрашивать их каждую
        // минуту, пока место не нашлось, — только есть батарею.
        if (second === SHARP) {
          if (!shouldPing(sought, Date.now())) { done(was); return; }
          sought = Date.now();
        }
        navigator.geolocation.getCurrentPosition(
          pos => done(was && was.coords.accuracy <= pos.coords.accuracy ? was : pos),
          e => { refused(e); done(was); },
          second,
        );
      };
      navigator.geolocation.getCurrentPosition(
        pos => (pos.coords.accuracy > ROUGH_M ? again(pos) : done(pos)),
        e => (refused(e) ? done(null) : again(null)),
        first,
      );
    };
    const ping = () => { if (shouldPing(getLastPing(userId), Date.now())) send(FIX, SHARP); };
    // Достали телефон у магазина и сразу отметили: очередная точка ещё ищется, а
    // она может быть из памяти, пятиминутной давности. Точка визита — следом.
    const visit = () => {
      visited = looking;
      if (!looking) send(SHARP, FIX);
    };
    atShop = visit;

    // Проверка раз в минуту, а не таймер на десять: вкладка после сна
    // должна отправить сразу, как только прошло время, а не через десять
    // минут после пробуждения.
    const start = () => { if (timer === null) { ping(); timer = setInterval(ping, 60_000); } };
    const stop = () => { if (timer !== null) { clearInterval(timer); timer = null; } };
    const onVisibility = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) start();
    return () => { document.removeEventListener("visibilitychange", onVisibility); stop(); atShop = null; };
  }, [enabled, userId]);
}
