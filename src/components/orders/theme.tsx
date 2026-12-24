import { memo, type CSSProperties } from "react";
import { PAYMENT, STATUS } from "./theme-tokens";

/** Состояние заказа меткой: точка и слово. Меняет его OrderStatusPick. */
export const StatusBadge = memo(function StatusBadge({ status, lang }: { status: string; lang: "ru" | "uz" }) {
  /*
    Неизвестное состояние показывается кодом и серым, а не «Новым».

    Здесь стояло `?? STATUS.new`. Пока словарь полон, это незаметно; стоит
    появиться восьмому состоянию — и значок уверенно скажет «Новый» о заказе,
    который уже доставлен. Пропуск в данных видно, неправду — нет.
  */
  const s = STATUS[status] ?? { ru: status, uz: status, dot: "var(--color-text-tertiary)" };
  return <span className="state-pill" style={{ "--pill": s.dot } as CSSProperties}>{lang === "uz" ? s.uz : s.ru}</span>;
});

/** Способ оплаты меткой — одной на карточке, доске и в списках. Неизвестный способ не рисуется. */
export function PayTag({ method, lang }: { method?: string | null; lang: "ru" | "uz" }) {
  const pay = method ? PAYMENT[method] : undefined;
  return pay ? <span className="state-pill" data-plain="" style={{ "--pill": pay.color } as CSSProperties}>{pay[lang]}</span> : null;
}
