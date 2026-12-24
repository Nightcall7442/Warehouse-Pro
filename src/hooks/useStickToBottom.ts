import { useLayoutEffect, type RefObject } from "react";

/**
 * Держит разговор у последней реплики.
 *
 * Докрутить один раз мало: догрузился шрифт, выросло поле ответа, открылась
 * клавиатура — и последняя строка снова под краем. Если человек отлистал вверх,
 * не трогаем: он читает. Крутим само окно — scrollIntoView двигал и страницу.
 *
 * `key` меняется, когда вниз нужно в любом случае: пришла или уходит реплика,
 * открыли другой разговор.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const down = () => { el.scrollTop = el.scrollHeight; };
    down();
    if (typeof ResizeObserver === "undefined") return;
    let near = true;
    const onScroll = () => { near = el.scrollHeight - el.scrollTop - el.clientHeight < 48; };
    el.addEventListener("scroll", onScroll, { passive: true });
    const sizes = new ResizeObserver(() => { if (near) down(); });
    sizes.observe(el);
    for (const child of Array.from(el.children)) sizes.observe(child);
    return () => { sizes.disconnect(); el.removeEventListener("scroll", onScroll); };
  }, [ref, key]);
}
