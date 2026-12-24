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

/** `inline` — одной фразой под именем в ведомости: колонка узкая, и сумма отрывалась от своего слова. */
export function ShortageLine({ salary, fmt, testId, inline }: { salary: WithShortage; fmt: (v: number) => string; testId?: string; inline?: boolean }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { held, left } = shortageOf(salary);
  if (held <= 0 && left <= 0) return null;
  const more = left > 0 ? t(`ещё ${fmt(left)} не удержано`, `yana ${fmt(left)} ushlanmadi`) : "";
  if (inline) {
    return (
      <div className="wage-fraud" data-tone="danger" data-testid={testId}>
        <span>{held > 0 ? `${t("за недостачу удержано", "kamomad uchun ushlandi")} −${fmt(held)}` : t("недостача", "kamomad")}{more && ` · ${more}`}</span>
      </div>
    );
  }
  return (
    <div className="flex justify-between gap-3 flex-wrap" style={{ fontSize: "12px", color: "var(--color-danger-text)" }} data-testid={testId}>
      <span>
        {t("недостача, удержано", "kamomad, ushlab qolindi")}
        {more && ` · ${more}`}
      </span>
      <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>−{fmt(held)}</span>
    </div>
  );
}
