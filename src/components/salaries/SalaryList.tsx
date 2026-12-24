import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { RowCard } from "@/components/RowCard";
import { Avatar, DueBadge, FraudDeductionLine, RoleLine } from "./SalaryBits";
import { ShortageLine } from "./ShortageLine";
import { asDate, extraOf, payoutNo, salaryParts, type Fmt, type PaidTo, type Payout, type PeriodKind, type SalaryRow, type T } from "./salary-model";

interface ListProps {
  rows: SalaryRow[];
  /** Сколько всего людей: отобрал по роли — видно, что это не вся организация. */
  allCount: number;
  paidByUser: Map<number, PaidTo>;
  dueOf: (r: SalaryRow) => number;
  canPay: boolean; payHint?: string;
  period: PeriodKind; offset: number;
  onPay: (r: SalaryRow) => void; onEdit: (r: SalaryRow) => void; onView: (p: Payout) => void;
  fmt: Fmt; lang: string; t: T;
}

/**
 * Ведомость таблицей. На планшете слагаемые и выданное сложены под имя и
 * остаток: семь денежных колонок рвали суммы на две строки.
 */
export function SalaryTable({ rows, allCount, paidByUser, dueOf, canPay, payHint, period, offset, onPay, onEdit, fmt, lang, t, tight }: Omit<ListProps, "onView"> & { tight: boolean }) {
  const paidTo = (r: SalaryRow) => paidByUser.get(r.agentId)?.total ?? 0;
  const sum = (pick: (r: SalaryRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
  // Доставки, обед и дорожные есть в начисленном: без этой колонки строка не складывалась в итог.
  const extras = !tight && rows.some(r => extraOf(r) > 0);
  const money = (v: number, empty = "—") => <td className="cell-num">{v > 0 ? fmt(v) : <span className="wage-none">{empty}</span>}</td>;
  return (
    <div className="table-card">
      <table className="orders-table wage-table" data-static="" data-tight={tight || undefined}>
        <thead>
          <tr>
            <th>{t("Сотрудник", "Xodim")}</th>
            {!tight && <th className="cell-num">{t("Оклад", "Maosh")}</th>}
            {!tight && <th className="cell-num">{t("Комиссия", "Komissiya")}</th>}
            {extras && <th className="cell-num">{t("Доплаты", "Qo'shimcha")}</th>}
            <th className="cell-num">{t("Начислено", "Hisoblangan")}</th>
            {!tight && <th className="cell-num">{t("Выплачено", "To'langan")}</th>}
            <th className="cell-num">{t("Остаток", "Qoldiq")}</th>
            <th aria-label={t("Действия", "Amallar")} />
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const parts = salaryParts(r, t, fmt);
            return (
              <tr key={r.agentId} data-testid={`salary-row-${r.agentId}`}>
                <td>
                  <div className="wage-who">
                    <Avatar name={r.agentName} />
                    <div>
                      <b>{r.agentName}</b>
                      <RoleLine row={r} lang={lang} />
                      {tight && <span className="cell-sub">{parts.length ? parts.join(" · ") : t("оклад не задан", "maosh belgilanmagan")}</span>}
                      <FraudDeductionLine row={r} period={period} offset={offset} fmt={fmt} t={t} />
                      <ShortageLine salary={r} fmt={fmt} inline testId={`shortage-${r.agentId}`} />
                    </div>
                  </div>
                </td>
                {!tight && money(Number(r.baseSalary ?? 0), t("не задан", "belgilanmagan"))}
                {!tight && money(Number(r.commissionAmount ?? 0))}
                {extras && (
                  <td className="cell-num" title={salaryParts({ ...r, baseSalary: 0, commissionAmount: 0 }, t, fmt).join(", ") || undefined}>
                    {extraOf(r) > 0 ? fmt(extraOf(r)) : <span className="wage-none">—</span>}
                  </td>
                )}
                <td className="cell-num"><b>{fmt(Number(r.totalSalary ?? 0))}</b></td>
                {!tight && <td className="cell-num">{fmt(paidTo(r))}</td>}
                <td className="cell-num">
                  <DueBadge due={dueOf(r)} fmt={fmt} t={t} />
                  {tight && paidTo(r) > 0 && dueOf(r) !== 0 && <small>{t("выдано", "berilgan")} {fmt(paidTo(r))}</small>}
                </td>
                <td>
                  <div className="cell-actions">
                    <button type="button" onClick={() => onPay(r)} disabled={!canPay} title={payHint} className="row-btn row-btn-main tap" data-testid={`payout-open-${r.agentId}`}>
                      {t("Выплатить", "To'lash")}
                    </button>
                    <button type="button" onClick={() => onEdit(r)} className="row-btn tap" data-testid={`salary-edit-${r.agentId}`}>
                      {t("Оклад", "Maosh")}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
        {/* Итог по отобранным: карточки наверху считают всю организацию, и после отбора по роли сверить было не с чем. */}
        <tfoot>
          <tr data-sum="">
            <td>{t("Итого", "Jami")}<span className="wage-none"> · {rows.length}{rows.length !== allCount && ` ${t("из", "dan")} ${allCount}`}</span></td>
            {!tight && <td className="cell-num">{fmt(sum(r => Number(r.baseSalary ?? 0)))}</td>}
            {!tight && <td className="cell-num">{fmt(sum(r => Number(r.commissionAmount ?? 0)))}</td>}
            {extras && <td className="cell-num">{fmt(sum(extraOf))}</td>}
            <td className="cell-num">{fmt(sum(r => Number(r.totalSalary ?? 0)))}</td>
            {!tight && <td className="cell-num">{fmt(sum(paidTo))}</td>}
            <td className="cell-num">{fmt(sum(r => Math.max(0, dueOf(r))))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** Телефон: карточка на человека — сколько начислено, из чего, сколько осталось отдать. История выдач — по нажатию. */
export function SalaryCards({ rows, allCount, paidByUser, dueOf, canPay, payHint, period, offset, onPay, onEdit, onView, fmt, lang, t }: ListProps) {
  const [expanded, setExpanded] = useState<number | null>(null);
  return (
    <div className="list-stack wage-cards">
      <div className="list-line">
        <span>{rows.length === allCount ? t(`Сотрудников: ${allCount}`, `Xodimlar: ${allCount}`) : t(`Показано ${rows.length} из ${allCount}`, `${allCount} dan ${rows.length} tasi`)}</span>
        <b>{t("к выплате", "to'lanadi")} {fmt(rows.reduce((s, r) => s + Math.max(0, dueOf(r)), 0))}</b>
      </div>
      {rows.map(r => {
        const parts = salaryParts(r, t, fmt);
        const paid = paidByUser.get(r.agentId);
        const due = dueOf(r);
        const open = expanded === r.agentId;
        return (
          <RowCard key={r.agentId} testId={`salary-card-${r.agentId}`} value={fmt(Number(r.totalSalary ?? 0))}
            title={<span className="wage-who"><Avatar name={r.agentName} /><span>{r.agentName}<RoleLine row={r} lang={lang} /></span></span>}>
            <div className="wage-card">
              {/* Пусто — это не ошибка расчёта, а незаполненный оклад; сказать прямо дешевле, чем принимать вопрос «почему ноль». */}
              {parts.length ? <p>{parts.join(" · ")}</p> : <p data-tone="warning">{t("оклад не задан", "maosh belgilanmagan")}</p>}
              <FraudDeductionLine row={r} period={period} offset={offset} fmt={fmt} t={t} />
              <ShortageLine salary={r} fmt={fmt} inline />
              <div className="wage-due">
                {due > 0.01 ? <span><small>{t("к выплате", "to'lanadi")}</small><b>{fmt(due)}</b></span> : <DueBadge due={due} fmt={fmt} t={t} />}
                <button type="button" onClick={() => onEdit(r)} className="row-btn tap" data-testid={`salary-edit-m-${r.agentId}`}>{t("Оклад", "Maosh")}</button>
                <button type="button" onClick={() => onPay(r)} disabled={!canPay} title={payHint} className="row-btn row-btn-main tap" data-testid={`payout-open-m-${r.agentId}`}>{t("Выплатить", "To'lash")}</button>
              </div>
              {/* Кому и когда отдали — в этой же карточке: вопрос возникает ровно здесь. */}
              {paid && paid.entries.length > 0 && (
                <div className="wage-history">
                  <button type="button" className="tap" aria-expanded={open} onClick={() => setExpanded(open ? null : r.agentId)}>
                    <span>{t("Выдано", "Berilgan")} <b>{fmt(paid.total)}</b> · {t("записей", "yozuv")} {paid.entries.length}</span><ChevronDown size={16} />
                  </button>
                  {open && paid.entries.map(p => (
                    <button type="button" key={p.id} className="tap" onClick={() => onView(p)}>
                      <span>{payoutNo(p)} · {format(asDate(p.paidAt), "d MMM", { locale: dateLocale(lang) })} · {p.kind === "advance" ? t("аванс", "avans") : t("выплата", "to'lov")}</span>
                      <b>{fmt(Number(p.amount))}</b>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </RowCard>
        );
      })}
    </div>
  );
}
