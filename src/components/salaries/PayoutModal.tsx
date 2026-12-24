import { useState } from "react";
import { HandCoins, Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";
import { SumInput } from "@/components/ui/SumInput";
import type { SalaryRow } from "./salary-model";

/** Выдача денег одному человеку: выплата или аванс. */
export function PayoutModal({ row, due, period, offset, periodName, onClose, onDone }: {
  row: SalaryRow; due: number; period: "week" | "month"; offset: number; periodName: string; onClose: () => void; onDone: () => void;
}) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);

  const [kind, setKind] = useState<"payout" | "advance">("payout");
  const [amount, setAmount] = useState(due > 0 ? String(Math.round(due)) : "");
  const [note, setNote] = useState("");

  const record = trpc.kpi.recordPayout.useMutation({
    onSuccess: () => {
      notify.success(t("Выплата записана", "To'lov yozildi"));
      onDone();
    },
    onError: e => notify.error(errorText(e)),
  });

  const value = Number(amount);
  /*
    Ноль отклоняем, отрицательное — нет. Ошибочную выдачу нельзя удалить, и
    единственный способ её исправить — встречная запись с минусом; запретить
    минус значило бы оставить ошибку в журнале навсегда.
  */
  const valid = amount.trim() !== "" && Number.isFinite(value) && value !== 0;

  return (
    <AppModal open onClose={onClose} title={t("Выплата", "To'lov")} subtitle={row.agentName} maxWidth={440}>
      <div className="wage-form">
        <div className="field">
          <span>{t("Вид", "Turi")}</span>
          <div role="group" aria-label={t("Вид", "Turi")} className="range-pills">
            {(["payout", "advance"] as const).map(k => (
              <button type="button" key={k} onClick={() => setKind(k)} aria-pressed={kind === k}
                className={"range-pill tap" + (kind === k ? " active" : "")} data-testid={`payout-kind-${k}`}>
                {k === "payout" ? t("Выплата", "To'lov") : t("Аванс", "Avans")}
              </button>
            ))}
          </div>
          <small>
            {kind === "advance"
              ? t("Аванс — деньги до конца периода. Остаток он уменьшает так же.",
                  "Avans — davr tugashidan oldingi pul. Qoldiqni xuddi shunday kamaytiradi.")
              : t(`Обычная выдача за ${periodName}.`, `${periodName} uchun oddiy to'lov.`)}
          </small>
        </div>

        <label className="field">
          <span>{t("Сумма", "Summa")}</span>
          <SumInput className="neo-input" signed value={amount} onValueChange={setAmount} data-testid="payout-amount" />
        </label>
        <div className="wage-form-quick">
          {due > 0 && (
            <>
              <button type="button" onClick={() => setAmount(String(Math.round(due)))} className="row-btn tap">{t("Весь остаток", "Butun qoldiq")}</button>
              <button type="button" onClick={() => setAmount(String(Math.round(due / 2)))} className="row-btn tap">50%</button>
            </>
          )}
          {/* На цифровой клавиатуре iPhone минуса нет, а ошибочную выдачу перекрывают только им. */}
          <button type="button" className="row-btn tap" aria-pressed={amount.startsWith("-")} data-testid="payout-minus"
            onClick={() => setAmount(a => (a.startsWith("-") ? a.slice(1) : `-${a}`))}>{t("С минусом", "Minus bilan")}</button>
          <small>
            {due > 0
              ? `${t("Остаток", "Qoldiq")}: ${fmt(due)}`
              : t("Начисленное за период уже выдано", "Davr uchun hisoblangan pul berilgan")}
          </small>
        </div>

        <label className="field">
          <span>{t("Примечание", "Izoh")}</span>
          <input className="neo-input" maxLength={255} value={note} onChange={e => setNote(e.target.value)}
            placeholder={t("необязательно", "ixtiyoriy")} data-testid="payout-note" />
        </label>

        {/* Запись останется навсегда — сказать это до нажатия честнее, чем объяснять потом, почему её нельзя стереть. */}
        <p className="wage-form-hint"><HandCoins size={15} />
          {t("Запись остаётся в журнале: дата, сумма и кто выдал.", "Yozuv jurnalda qoladi: sana, summa va kim bergani.")}
        </p>

        <button type="button" disabled={!valid || record.isPending} className="neo-btn-primary tap" data-testid="payout-submit"
          onClick={() => record.mutate({ userId: row.agentId, amount: String(value), kind, note: note.trim() || undefined, period, offset })}>
          {record.isPending ? <Loader2 size={16} className="animate-spin" /> : t("Записать выдачу", "To'lovni yozish")}
        </button>
      </div>
    </AppModal>
  );
}
