import { useEffect, useRef } from "react";

/*
  Накладная на экране — такой, какой выйдет на бумагу.

  Лист в колонке — масштабом по её ширине. Стоял один масштаб 0,62: на узком
  окне колонка предпросмотра уже 470 px, и правый край накладной («Кол-во»,
  «Цена», «Сумма») уходил под обрез — владелец прислал снимок (20.09.2026).
  Ширину меряет ResizeObserver, а стили ставятся прямо на элементы: состояние
  React здесь не нужно.

  Стоит в двух местах: в настройках — на вымышленном заказе, в окне печати —
  на тех самых заказах, которые сейчас уйдут на принтер.
*/
export function InvoicePaper({ title, html, docWidth, docHeight, zoom = 1, grow = false }: {
  title: string; html: string; docWidth: number; docHeight: number;
  /** Во сколько раз крупнее вписанного в ширину листа. */
  zoom?: number;
  /** Настоящий заказ бывает длиннее листа — рамка растёт под него, а не режет хвост. */
  grow?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const el = box.current, fr = frame.current;
    if (!el || !fr) return;
    let tall = docHeight;
    const fit = () => {
      if (!el.clientWidth) return; // раздел скрыт или ещё не разложен — мерить нечего
      const scale = Math.min(1, el.clientWidth / docWidth) * zoom;
      fr.style.transform = `scale(${scale.toFixed(4)})`;
      el.style.height = `${Math.round(tall * scale)}px`;
    };
    const measure = () => {
      tall = Math.max(docHeight, fr.contentDocument?.body?.scrollHeight ?? 0);
      fr.style.height = `${tall}px`;
      fit();
    };
    if (grow) { measure(); fr.addEventListener("load", measure); } else fit();
    /*
      Высоту ставим кадром позже и только когда сменилась ширина. Прямо в
      наблюдателе это петля: он следит за тем самым блоком, который меняет.
      Браузер сообщает о ней как об ошибке, и директор, открыв «Накладные»,
      видел «Что-то пошло не так».
    */
    let width = el.clientWidth, queued = 0;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(fit);
    }) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); cancelAnimationFrame(queued); fr.removeEventListener("load", measure); };
  }, [docWidth, docHeight, zoom, grow, html]);
  return (
    <div ref={box} style={{ overflow: zoom > 1 ? "auto" : "hidden", borderRadius: "8px", maxWidth: `${Math.round(docWidth * zoom)}px`, marginInline: "auto" }}>
      <iframe ref={frame} title={title} srcDoc={html} data-testid="invoice-preview"
        style={{ width: `${docWidth}px`, height: `${docHeight}px`, border: "none", background: "white", transformOrigin: "top left", display: "block" }} />
    </div>
  );
}
