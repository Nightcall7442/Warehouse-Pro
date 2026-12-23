import { useEffect, useSyncExternalStore } from "react";

/**
 * Имя открытого документа для шапки телефона.
 *
 * Шапку рисует Layout, а какой документ открыт, знает только страница: над
 * карточкой арбуза стояло «Товары / Товары». Страница называет себя сама,
 * при уходе с неё имя снимается.
 */
let shown: string | null = null;
const readers = new Set<() => void>();
function show(title: string | null) {
  if (title === shown) return;
  shown = title;
  readers.forEach(f => f());
}
const subscribe = (f: () => void) => { readers.add(f); return () => { readers.delete(f); }; };

/** Страница документа: «это ПР-00012». Пока не загрузилось — пусто, шапка пишет вид документа. */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    show(title || null);
    return () => show(null);
  }, [title]);
}

export const useShownPageTitle = () => useSyncExternalStore(subscribe, () => shown, () => null);
