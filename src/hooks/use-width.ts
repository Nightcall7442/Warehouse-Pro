import { useEffect, useState } from "react";

/**
 * Помещается ли окно в медиазапрос.
 *
 * jsdom (тесты страниц) matchMedia не знает — там всегда false, то есть вид
 * большого экрана: он и есть основной.
 */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(query);
    const sync = () => setOn(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, [query]);
  return on;
}

/** Планшет: шире телефона, но таблице и меню в 264 точки вместе места нет — меню становится узким (NavRail). */
export const useIsTablet = () => useMedia("(min-width: 768px) and (max-width: 1279.98px)");
