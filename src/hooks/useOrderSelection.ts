import { useCallback, useState } from "react";

const KEY = "order_selection";

/**
 * Отмеченные заказы — рабочая пачка: переживает листание, фильтры и карточку.
 *
 * Лежит в sessionStorage, а не в адресе. Хранилище может быть недоступно:
 * приватное окно, запрет на данные сайта, переполнение. Выделение — удобство,
 * а не работа: терять из-за него сам список нельзя.
 */
export function useOrderSelection() {
  const [selected, setRaw] = useState<Set<number>>(() => {
    try {
      const saved = sessionStorage.getItem(KEY);
      return saved ? new Set(JSON.parse(saved) as number[]) : new Set();
    } catch { return new Set(); }
  });
  const setSelected = useCallback((fn: (prev: Set<number>) => Set<number>) => {
    setRaw(prev => {
      const next = fn(prev);
      try { sessionStorage.setItem(KEY, JSON.stringify([...next])); } catch { /* не сохранилось — не беда */ }
      return next;
    });
  }, []);
  const clear = useCallback(() => {
    setRaw(new Set());
    try { sessionStorage.removeItem(KEY); } catch { /* не удалилось — не беда */ }
  }, []);
  const toggle = useCallback((id: number) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), [setSelected]);
  /** Заказ закрыт или удалён со своей строки — в пачке ему делать нечего. */
  const drop = useCallback((id: number) => setSelected(prev => {
    if (!prev.has(id)) return prev;
    const next = new Set(prev);
    next.delete(id);
    return next;
  }), [setSelected]);
  /** Все отмечены — снять именно их; иначе добавить, не трогая отмеченных на других страницах. */
  const toggleAll = useCallback((ids: number[]) => setSelected(prev => {
    const allOn = ids.length > 0 && ids.every(id => prev.has(id));
    const next = new Set(prev);
    for (const id of ids) {
      if (allOn) next.delete(id); else next.add(id);
    }
    return next;
  }), [setSelected]);
  /** «Оставить первые N»: порядок в Set — порядок отметок, а не случайный. */
  const keepFirst = useCallback((n: number) => setSelected(prev => new Set([...prev].slice(0, n))), [setSelected]);
  /** Пачка прошла не вся: отмеченными остаются те, что не прошли. */
  const only = useCallback((ids: number[]) => setSelected(() => new Set(ids)), [setSelected]);
  return { selected, clear, toggle, toggleAll, keepFirst, only, drop };
}
export type OrderSelection = ReturnType<typeof useOrderSelection>;
