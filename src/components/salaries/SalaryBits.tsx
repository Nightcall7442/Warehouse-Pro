import type { CSSProperties } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { initials, type Fmt, type PeriodKind, type SalaryRow, type T } from "./salary-model";
import { formatPct } from "@/lib/format";

/** Кружок с инициалами: круг отличает человека от товара и склада, у которых плитка. */
export function Avatar({ name }: { name: string }) {
  return <span className="wage-face" aria-hidden>{initials(name)}</span>;
}

export function RoleLine({ row, lang }: { row: SalaryRow; lang: string }) {
  const rate = Number(row.commissionAmount) > 0 ? row.commissionRate : 0;
  return <span className="cell-sub">{labelled(ROLE_LABEL, row.role, lang === "uz" ? "uz" : "ru")}{rate > 0 && ` · ${formatPct(rate, { digits: 2 })}`}</span>;
}

/**
 * Плашка состояния.
 *
 * Зелёного здесь нет нарочно. «Выплачено» — не хорошая новость, а закрытая
 * строка: красить её в цвет успеха значит подсвечивать то, чем заниматься уже
 * не нужно. Внимания требует ОСТАТОК — он и берёт фирменный цвет, а
 * предупреждающий остаётся у аванса и переплаты.
 */
function Pill({ text, tone }: { text: string; tone: "ok" | "warn" | "due" }) {
  const ink = { ok: "var(--color-text-tertiary)", warn: "var(--color-warning-text)", due: "var(--color-primary-text)" }[tone];
  return <span className="state-pill" data-plain="" style={{ "--pill": ink } as CSSProperties}>{text}</span>;
}

/** Остаток словом и цветом: ноль — это «закрыто», а не просто число. */
export function DueBadge({ due, fmt, t }: { due: number; fmt: Fmt; t: T }) {
  if (Math.abs(due) < 0.01) return <Pill text={t("выплачено", "to'langan")} tone="ok" />;
  if (due < 0) return <Pill text={`${t("переплата", "ortiqcha")} ${fmt(-due)}`} tone="warn" />;
  return <Pill text={fmt(due)} tone="due" />;
}

export function KindBadge({ kind, t }: { kind: "payout" | "advance"; t: T }) {
  return kind === "advance"
    ? <Pill text={t("аванс", "avans")} tone="warn" />
    : <Pill text={t("выплата", "to'lov")} tone="ok" />;
}

/*
  Вычет за подозрительные визиты — предложение, а не автоматика.

  Формула (оклад × доля подозрительных × ½) раньше вычитала сама и нигде на
  этом экране не показывалась: «начислено» было уже уменьшено, и никто не
  видел, за что. Теперь она только предлагает; из зарплаты уходит то, что
  директор применил здесь. Вычет живёт по месяцам — на неделе и квартале
  строки нет.
*/
export function FraudDeductionLine({ row, period, offset, fmt, t }: { row: SalaryRow; period: PeriodKind; offset: number; fmt: Fmt; t: T }) {
  const utils = trpc.useUtils();
  const set = trpc.kpi.setFraudDeduction.useMutation({
    onSuccess: () => utils.kpi.salaryReport.invalidate(),
    onError: (e) => notify.error(errorText(e)),
  });
  if (period !== "month") return null;
  const applied = -Number(row.breakdown?.fraudDeduction ?? 0);
  const proposed = Number(row.fraudDeductionProposed ?? 0);
  if (applied <= 0 && proposed <= 0) return null;
  return (
    <div className="wage-fraud" data-tone={applied > 0 ? "danger" : "warning"} data-testid={`fraud-line-${row.agentId}`}>
      {applied > 0 ? (
        <>
          <span>{t("вычет за визиты", "tashriflar uchun ushlab qolish")} −{fmt(applied)}</span>
          <button type="button" className="row-btn tap" disabled={set.isPending}
            onClick={() => set.mutate({ userId: row.agentId, offset, amount: null })} data-testid={`fraud-remove-${row.agentId}`}>
            {t("Снять", "Olib tashlash")}
          </button>
        </>
      ) : (
        <>
          <span>{t("предложен вычет за подозрительные визиты", "shubhali tashriflar uchun ushlab qolish taklifi")} {fmt(proposed)}</span>
          <button type="button" className="row-btn tap" disabled={set.isPending}
            onClick={() => set.mutate({ userId: row.agentId, offset, amount: proposed })} data-testid={`fraud-apply-${row.agentId}`}>
            {t("Применить", "Qo'llash")}
          </button>
        </>
      )}
    </div>
  );
}
