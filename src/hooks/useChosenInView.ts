import { useEffect, useRef, type RefObject } from "react";

/**
 * Лента вкладок шире экрана телефона — выбранная стоит на виду.
 *
 * Крутим саму ленту: scrollIntoView подтягивал заодно и страницу, и пришедшее
 * с сервера число над длинным списком уводило человека наверх.
 *
 * `layout` — от чего зависит вид ленты кроме выбора. Обычно это число вкладок:
 * часть приходит с сервера позже выбранной и сдвигает её за край («Машины» на
 * складе, «Доставлены» у агента).
 */
export function useChosenInView<T extends HTMLElement = HTMLDivElement>(chosen: unknown, layout?: unknown): RefObject<T | null> {
  const strip = useRef<T>(null);
  useEffect(() => {
    const box = strip.current;
    const on = box?.querySelector('[aria-selected="true"], [aria-pressed="true"], [aria-current]');
    if (!box || !on) return;
    const a = box.getBoundingClientRect(), b = on.getBoundingClientRect();
    box.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [chosen, layout]);
  return strip;
}
