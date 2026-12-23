import { HandCoins } from "lucide-react";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { RowCard } from "@/components/RowCard";
import { KindBadge } from "./SalaryBits";
import { asDate, payoutNo, type Fmt, type Payout, type T } from "./salary-model";

/** Журнал выдач за период: номер, когда, кому, кто выдал и подтвердил ли получатель. */
export function PayoutsJournal({ payouts, phone, tight, onView, fmt, lang, t }: {
  payouts: Payout[]; phone: boolean; tight: boolean; onView: (p: Payout) => void; fmt: Fmt; lang: string; t: T;
}) {
  if (payouts.length === 0) return (
    <div className="report-panel wage-empty">
      <HandCoins size={30} />
      <p>{t("За этот период выплат не было", "Bu davrda to'lovlar bo'lmagan")}</p>
    </div>
  );
  const total = fmt(payouts.reduce((s, p) => s + Number(p.amount ?? 0), 0));
  const when = (p: Payout) => format(asDate(p.paidAt), "d MMMM, HH:mm", { locale: dateLocale(lang) });
  /*
    Подтвердил ли получатель. Раньше выплата была событием в одну сторону:
    записали, что выдали, — а другой стороны у записи не было, и спор «мне не
    платили» упирался в слово против слова.
  */
  const got = (p: Payout) => p.confirmedAt
    ? <span style={{ color: "var(--color-success-text)" }}>{t("получено", "olindi")} {format(asDate(p.confirmedAt), "d MMM", { locale: dateLocale(lang) })}</span>
    : <span>{t("ждём подтверждения", "tasdiq kutilmoqda")}</span>;

  if (phone) return (
    <div className="list-stack">
      <div className="list-line"><span>{t("Итого за период", "Davr uchun jami")}</span><b>{total}</b></div>
      {payouts.map(p => (
        <RowCard key={p.id} testId={`payout-row-${p.id}`} onClick={() => onView(p)} title={p.userName} value={fmt(Number(p.amount))}
          note={<>{payoutNo(p)} · {when(p)}<br />{t("выдал", "berdi")} {p.paidByName ?? "—"} · {got(p)}</>}>
          <KindBadge kind={p.kind} t={t} />
        </RowCard>
      ))}
    </div>
  );

  return (
    <div className="table-card">
      <table className="orders-table">
        <thead>
          <tr>
            <th>{t("Номер", "Raqam")}</th>
            {!tight && <th>{t("Дата", "Sana")}</th>}
            <th>{t("Кому", "Kimga")}</th>
            <th>{t("Вид", "Turi")}</th>
            {!tight && <th>{t("Выдал", "Berdi")}</th>}
            <th>{t("Получено", "Olindi")}</th>
            <th className="cell-num">{t("Сумма", "Summa")}</th>
          </tr>
        </thead>
        <tbody>
          {payouts.map(p => (
            // Строка открывает ордер — значит, до неё доходят и с клавиатуры.
            <tr key={p.id} tabIndex={0} data-testid={`payout-row-${p.id}`} onClick={() => onView(p)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onView(p); } }}>
              <td className="cell-day"><b className="wage-no">{payoutNo(p)}</b>{tight && <span className="cell-sub">{when(p)}</span>}</td>
              {!tight && <td className="cell-day">{when(p)}</td>}
              <td><b>{p.userName}</b>{tight && <span className="cell-sub">{t("выдал", "berdi")} {p.paidByName ?? "—"}</span>}</td>
              <td><KindBadge kind={p.kind} t={t} /></td>
              {!tight && <td>{p.paidByName ?? "—"}</td>}
              <td className="cell-day">{got(p)}</td>
              <td className="cell-num"><b>{fmt(Number(p.amount))}</b></td>
            </tr>
          ))}
        </tbody>
        {/* Итог — в tfoot, а не последней строкой: иначе он ловит нажатие, как обычная выплата. */}
        <tfoot>
          <tr data-sum=""><td colSpan={tight ? 4 : 6}>{t("Итого за период", "Davr uchun jami")}</td><td className="cell-num">{total}</td></tr>
        </tfoot>
      </table>
    </div>
  );
}
