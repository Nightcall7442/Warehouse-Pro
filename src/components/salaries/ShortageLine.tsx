/**
 * Строка «Недостача, удержано» в расчёте зарплаты.
 *
 * Недостача вычиталась из итога и не называлась нигде: «Оклад 3 000 000,
 * доставки 1 000 000, итого 3 600 000» — куда делись 400 000, человек не мог ни
 * увидеть, ни оспорить. Удержание — решение владельца; здесь оно только видно.
 */
import { useLang } from "@/i18n";

/** То, что нужно от расчёта. Полей нет — сервер их ещё не присылает. */
export interface WithShortage {
  cashShortageLeft?: number;
  breakdown?: { cashShortage?: number };
}

/** Удержано и осталось за человеком, обе суммы — положительные. */
function shortageOf(salary: WithShortage): { held: number; left: number } {
  return {
    held: Math.max(0, -Number(salary.breakdown?.cashShortage ?? 0)),
    left: Math.max(0, Number(salary.cashShortageLeft ?? 0)),
  };
}

export function ShortageLine({ salary, fmt, testId }: { salary: WithShortage; fmt: (v: number) => string; testId?: string }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { held, left } = shortageOf(salary);
  if (held <= 0 && left <= 0) return null;
  return (
    <div className="flex justify-between gap-3 flex-wrap" style={{ fontSize: "12px", color: "var(--color-danger-text)" }} data-testid={testId}>
      <span>
        {t("недостача, удержано", "kamomad, ushlab qolindi")}
        {left > 0 && ` · ${t(`ещё ${fmt(left)} не удержано`, `yana ${fmt(left)} ushlanmadi`)}`}
      </span>
      <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>−{fmt(held)}</span>
    </div>
  );
}
