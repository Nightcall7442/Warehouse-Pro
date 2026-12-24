import { useState } from "react";
import type { CSSProperties } from "react";
import { AlertTriangle, Pencil, Printer } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { AppModal } from "@/components/ui/AppModal";
import { DateRangePicker } from "@/components/DateRangePicker";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { useIsMobile } from "@/hooks/use-mobile";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { bizToday, format } from "@/lib/business-time";
import { errorText } from "@/lib/error-text";
import { money, PAYMENT_METHODS } from "./constants";
import { operationOf, printReconciliation } from "./reconciliation-paper";
import type { ActBlock } from "./reconciliation-paper";
import type { CounterpartyRow } from "./CounterpartyList";
import type { PayableSupply } from "./PaymentForm";

type Tab = "debts" | "payments" | "reconciliation";
const day = (v: string | Date) => format(new Date(v), "dd.MM.yyyy");

/**
 * Карточка контрагента: долги, платежи и акт сверки.
 *
 * Три вкладки, а не один длинный свиток: у них разные вопросы. «Сколько
 * должны и по каким партиям» — вкладка долгов, «когда и чем платили» —
 * платежей, «сойдёмся ли мы с заводом» — акт сверки. На телефоне строки —
 * карточками: таблица на семь столбцов уезжала вбок вместе с кнопкой «Оплатить».
 */
export function CounterpartyDetail({ supplierId, known, lang, onClose, onEdit, onPay, onReturn }: {
  supplierId: number;
  /** Строка списка: имя, телефон и долг видны сразу, а не когда придут поставки. */
  known?: CounterpartyRow;
  lang: string;
  onClose: () => void;
  /** Нет обработчика — действие этому человеку закрыто: кнопку не рисуем. */
  onEdit?: () => void;
  onPay?: (supply: PayableSupply) => void;
  /** Возврат товара поставщику по этой поставке — гасит долг по себестоимости. */
  onReturn?: (supply: PayableSupply) => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();
  const [tab, setTab] = useState<Tab>("debts");
  // Своя сторона акта сверки — оттуда же, откуда её берут накладные.
  const { company: seller } = useSellerCompany();
  // Период акта. Пусто — за всё время: документ открывается с полной картиной,
  // а сузить период — осознанное действие.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const supplies = trpc.supplier.supplies.useQuery({ supplierId, pageSize: 200 });
  const payments = trpc.supplier.payments.useQuery({ supplierId, limit: 200 }, { enabled: tab === "payments" });
  const act = trpc.supplier.reconciliation.useQuery({ supplierId, from: from || undefined, to: to || undefined }, { enabled: tab === "reconciliation" });

  const rows = supplies.data?.data ?? [];
  const unpaid = rows.filter(r => r.debt > 0);
  const late = unpaid.filter(r => r.overdue).length;
  const owed = (currency: string) => unpaid.filter(r => r.currency === currency).reduce((s, r) => s + r.debt, 0);
  const debtUzs = known?.debtUzs ?? owed("UZS");
  const debtUsd = known?.debtUsd ?? owed("USD");
  const facts = [known?.contactName, known?.phone, known?.inn && `${t("ИНН", "STIR")} ${known.inn}`].filter(Boolean).join(" · ");

  const wait = <p className="pick-empty">{t("Загружаю…", "Yuklanmoqda…")}</p>;
  const failed = (q: { error: unknown; refetch: () => unknown }) => <SectionNotice kind="error" message={errorText(q.error)} onRetry={() => q.refetch()} />;
  const method = (m: string) => PAYMENT_METHODS[m]?.[lang === "uz" ? "uz" : "ru"] ?? m;
  const dueText = (r: typeof rows[number]) => r.debt > 0 && r.dueDate
    ? r.overdue ? t(`просрочено с ${day(r.dueDate)}`, `${day(r.dueDate)} dan o'tgan`) : t(`оплатить до ${day(r.dueDate)}`, `${day(r.dueDate)} gacha to'lash`)
    : null;
  const acts = (r: typeof rows[number]) => {
    const supply: PayableSupply = { id: r.id, supplyNumber: r.supplyNumber, supplierName: r.supplierName, currency: r.currency, debt: r.debt };
    return (
      <>
        {/* Возврат не зависит от долга: оплаченную поставку тоже возвращают, сервер зачтёт не больше остатка. */}
        {onReturn && (
          <button type="button" data-testid={`cp-return-${r.id}`} className="row-btn" onClick={() => onReturn(supply)}>{t("Вернуть товар", "Mahsulot qaytarish")}</button>
        )}
        {r.debt > 0 && onPay && (
          <button type="button" data-testid={`cp-pay-${r.id}`} className="row-btn row-btn-main" onClick={() => onPay(supply)}>{t("Оплатить", "To'lash")}</button>
        )}
      </>
    );
  };

  return (
    <AppModal open onClose={onClose} maxWidth={860}
      title={known?.name ?? rows[0]?.supplierName ?? act.data?.supplier?.name ?? t("Контрагент", "Kontragent")}
      subtitle={facts || t("Расчёты и задолженность", "Hisob-kitob va qarzdorlik")}
      headerActions={onEdit && <button type="button" onClick={onEdit} className="app-modal-close" aria-label={t("Изменить", "O'zgartirish")}><Pencil size={17} /></button>}
    >
      {/* Долг — всегда наверху, на какой бы вкладке человек ни был: это главный вопрос к карточке. */}
      <div className="wells" data-bare="">
        <div><span>{t("Наш долг", "Bizning qarz")}</span><b style={debtUzs > 0 || debtUsd > 0 ? { color: "var(--color-danger-text)" } : undefined}>{debtUzs > 0 || debtUsd <= 0 ? money(debtUzs, "UZS") : money(debtUsd, "USD")}</b>{debtUzs > 0 && debtUsd > 0 && <small>+ {money(debtUsd, "USD")}</small>}</div>
        <div><span>{t("Не оплачено поставок", "To'lanmagan yetkazishlar")}</span><b>{supplies.data ? unpaid.length : "…"}</b>{late > 0 && <small style={{ color: "var(--color-danger-text)" }}>{t(`просрочено: ${late}`, `muddati o'tgan: ${late}`)}</small>}</div>
      </div>
      {known?.notes && <p className="modal-note" style={{ marginTop: 12 }}>{known.notes}</p>}

      <div className="seg" data-fill="" role="group" aria-label={t("Раздел карточки", "Kartochka bo'limi")}>
        {([["debts", t("Поставки", "Yetkazishlar")], ["payments", t("Платежи", "To'lovlar")], ["reconciliation", t("Акт сверки", "Solishtirma")]] as const).map(([key, label]) => (
          <button key={key} type="button" data-testid={`cp-tab-${key}`} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === "debts" && (supplies.isError ? failed(supplies) : supplies.isLoading ? wait
        : rows.length === 0 ? <p className="pick-empty">{t("Поставок от него ещё не было", "Undan hali yetkazib berish bo'lmagan")}</p>
        : phone ? (
          <div className="list-stack">
            {rows.map(r => (
              <RowCard key={r.id} title={r.supplyNumber} value={money(r.debt > 0 ? r.debt : r.amount, r.currency)} tone={r.debt > 0 ? "danger" : undefined}
                strip={r.overdue ? "var(--color-danger)" : r.debt > 0 ? "var(--color-warning)" : undefined}
                note={[day(r.supplyDate), r.arrivalNumber, r.debt <= 0 ? t("оплачено", "to'langan") : r.paid > 0 && t(`оплачено ${money(r.paid, r.currency)} из ${money(r.amount, r.currency)}`, `${money(r.amount, r.currency)} dan ${money(r.paid, r.currency)} to'langan`)].filter(Boolean).join(" · ")}>
                {dueText(r) && (
                  <span className="state-pill" data-plain="" style={{ "--pill": r.overdue ? "var(--color-danger-text)" : "var(--color-text-secondary)" } as CSSProperties}>
                    {r.overdue && <AlertTriangle size={13} />}{dueText(r)}
                  </span>
                )}
                <span className="row-card-actions">{acts(r)}</span>
              </RowCard>
            ))}
          </div>
        ) : (
          <div className="table-card">
            <table className="orders-table" data-plain="">
              <thead><tr><th>{t("Поставка", "Yetkazish")}</th><th>{t("Дата", "Sana")}</th><th className="cell-num">{t("Сумма", "Summa")}</th><th className="cell-num">{t("Остаток", "Qoldiq")}</th><th /></tr></thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id}>
                    <td><b>{r.supplyNumber}</b>{r.arrivalNumber && <span className="cell-sub">{r.arrivalNumber}</span>}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{day(r.supplyDate)}{dueText(r) && <span className="cell-sub" style={r.overdue ? { color: "var(--color-danger-text)" } : undefined}>{dueText(r)}</span>}</td>
                    <td className="cell-num">{money(r.amount, r.currency)}{r.paid > 0 && r.debt > 0 && <span className="cell-sub">{t("оплачено", "to'langan")} {money(r.paid, r.currency)}</span>}</td>
                    <td className="cell-num" style={r.debt > 0 ? { fontWeight: 700, color: "var(--color-danger-text)" } : undefined}>{r.debt > 0 ? money(r.debt, r.currency) : t("оплачено", "to'langan")}</td>
                    <td><span className="cell-actions">{acts(r)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {tab === "payments" && (payments.isError ? failed(payments) : payments.isLoading ? wait
        : (payments.data ?? []).length === 0 ? <p className="pick-empty">{t("Платежей не было", "To'lovlar bo'lmagan")}</p>
        : phone ? (
          <div className="list-stack">
            {(payments.data ?? []).map(p => <RowCard key={p.id} title={method(p.paymentMethod)} value={money(p.amount, p.currency)} tone="success" note={[day(p.paidAt), p.supplyNumber, p.authorName].filter(Boolean).join(" · ")} />)}
          </div>
        ) : (
          <div className="table-card">
            <table className="orders-table" data-plain="">
              <thead><tr><th>{t("Дата", "Sana")}</th><th>{t("Поставка", "Yetkazish")}</th><th>{t("Способ", "Usul")}</th><th>{t("Кто внёс", "Kim kiritdi")}</th><th className="cell-num">{t("Сумма", "Summa")}</th></tr></thead>
              <tbody>
                {(payments.data ?? []).map(p => (
                  <tr key={p.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{day(p.paidAt)}</td><td>{p.supplyNumber}</td><td>{method(p.paymentMethod)}</td><td>{p.authorName ?? "—"}</td>
                    <td className="cell-num" style={{ fontWeight: 700, color: "var(--color-success-text)" }}>{money(p.amount, p.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}

      {tab === "reconciliation" && (
        <>
          <div className="act-top">
            {/* Пустой период — акт за всё время, поэтому в календаре есть «Сбросить». */}
            <DateRangePicker from={from} to={to} max={bizToday()} onChange={(f, tt) => { setFrom(f); setTo(tt); }} onClear={() => { setFrom(""); setTo(""); }}
              placeholder={t("За всё время", "Butun davr")} active={!!(from || to)} align="start" aria-label={t("Период", "Davr")} testId="counterparty-range" />
            <button type="button" className="neo-btn" disabled={!act.data} onClick={() => act.data && printReconciliation(act.data, seller)}><Printer size={16} />{t("Печать", "Chop etish")}</button>
          </div>
          {act.isError ? failed(act) : act.isLoading ? wait
            : !act.data || act.data.byCurrency.length === 0 ? <p className="pick-empty">{t("Движений за период не было", "Davr uchun harakat bo'lmagan")}</p>
            : act.data.byCurrency.map(block => block && <ActCard key={block.currency} block={block} lang={lang} phone={phone} />)}
        </>
      )}
    </AppModal>
  );
}

/** Расчёты в одной валюте: сумы и доллары не складываются, у каждой — свой остаток. */
function ActCard({ block, lang, phone }: { block: ActBlock; lang: string; phone: boolean }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const sum = (n: number) => money(n, block.currency);
  const name = (r: ActBlock["rows"][number]) => operationOf(r)[lang === "uz" ? "uz" : "ru"];
  return (
    <section className="act-block">
      <h3 className="modal-section">{block.currency === "UZS" ? t("Расчёты в сумах", "So'mdagi hisob-kitob") : t("Расчёты в долларах", "Dollardagi hisob-kitob")}</h3>
      <div className="wells" data-bare="">
        <div><span>{t("Было на начало", "Davr boshida")}</span><b>{sum(block.opening)}</b></div>
        <div><span>{t("Поставлено", "Yetkazilgan")}</span><b>{sum(block.turnoverDebit)}</b></div>
        <div><span>{t("Погашено", "To'langan")}</span><b>{sum(block.turnoverCredit)}</b></div>
        <div><span>{t("Остаток на конец", "Davr oxirida")}</span><b style={block.closing > 0 ? { color: "var(--color-danger-text)" } : undefined}>{sum(block.closing)}</b></div>
      </div>
      {phone ? (
        <div className="list-stack">
          {block.rows.map((r, i) => <RowCard key={i} title={name(r)} value={r.debit ? `+ ${sum(r.debit)}` : `− ${sum(r.credit)}`} tone={r.debit ? undefined : "success"} note={`${day(r.date)} · ${r.docNumber} · ${t("остаток", "qoldiq")} ${sum(r.balance)}`} />)}
        </div>
      ) : (
        <div className="table-card">
          <table className="orders-table" data-plain="">
            <thead><tr><th>{t("Дата", "Sana")}</th><th>{t("Операция", "Amal")}</th><th className="cell-num">{t("Долг +", "Qarz +")}</th><th className="cell-num">{t("Погашено −", "To'langan −")}</th><th className="cell-num">{t("Остаток", "Qoldiq")}</th></tr></thead>
            <tbody>
              {block.rows.map((r, i) => (
                <tr key={i}>
                  <td style={{ whiteSpace: "nowrap" }}>{day(r.date)}</td>
                  <td>{name(r)}<span className="cell-sub">{r.docNumber}</span></td>
                  <td className="cell-num">{r.debit ? sum(r.debit) : ""}</td>
                  <td className="cell-num" style={{ color: "var(--color-success-text)" }}>{r.credit ? sum(r.credit) : ""}</td>
                  <td className="cell-num" style={{ fontWeight: 600 }}>{sum(r.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
