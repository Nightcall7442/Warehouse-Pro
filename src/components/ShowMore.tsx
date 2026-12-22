import { useTranslate } from "@/i18n";
import type { useRenderWindow } from "@/hooks/useRenderWindow";

/** «Показать ещё» под длинным списком — вторая половина useRenderWindow. Нарисовано всё — кнопки нет. */
export function ShowMore({ win, testId }: {
  win: Pick<ReturnType<typeof useRenderWindow>, "hidden" | "step" | "more">;
  testId: string;
}) {
  const tr = useTranslate();
  if (win.hidden === 0) return null;
  const next = Math.min(win.step, win.hidden);
  return (
    <button type="button" className="neo-btn tap w-full" style={{ marginTop: 10 }} onClick={win.more} data-testid={testId}>
      {tr(`Показать ещё ${next} (осталось ${win.hidden})`, `Yana ${next} ko'rsatish (qoldi ${win.hidden})`)}
    </button>
  );
}
