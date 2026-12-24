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

/**
 * Ноутбук 1280–1366 с раскрытым меню: списку остаётся 946–1032 точки — та же
 * теснота, что на планшете. Второстепенное уходит под главное, суммы в четырёх
 * плитках пишутся коротко. 25.12.2026 здесь же у «Возвратов» и «Приходов» край
 * таблицы с кнопками был срезан, по-узбекски — на 124 точки.
 */
export const useIsCompact = () => useMedia("(max-width: 1439.98px)");

/** Таблице с кнопками в строке не хватает и двух строк в ячейке: ниже 1024 список идёт карточками. */
export const useIsNarrow = () => useMedia("(max-width: 1023.98px)");
