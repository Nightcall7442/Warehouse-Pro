import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import type { SalaryRow } from "./salary-model";

/** Оклад и ставка комиссии одного человека. */
export function SalaryModal({ row, onClose, onDone }: { row: SalaryRow; onClose: () => void; onDone: () => void }) {
  const { lang } = useLang();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);

  const [base, setBase] = useState(String(Math.round(Number(row.baseSalary ?? 0))));
  const [rate, setRate] = useState(String(Number(row.commissionRate ?? 0)));

  const save = trpc.kpi.setSalary.useMutation({
    onSuccess: () => {
      notify.success(t("Оклад сохранён", "Maosh saqlandi"));
      onDone();
    },
    onError: e => notify.error(errorText(e)),
  });

  const baseNum = Number(base);
  const rateNum = Number(rate);
  const valid = Number.isFinite(baseNum) && baseNum >= 0 && Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 100;

  return (
    <AppModal open onClose={onClose} title={t("Оклад и комиссия", "Maosh va komissiya")} subtitle={row.agentName} maxWidth={440}>
      <div className="wage-form">
        <label className="field">
          <span>{t("Оклад за месяц", "Oylik maosh")}</span>
          <SumInput className="neo-input" value={base} onValueChange={setBase} data-testid="salary-base" />
        </label>
        <label className="field">
          <span>{t("Комиссия, % от продаж", "Komissiya, sotuvdan %")}</span>
          <DecimalInput className="neo-input" value={rate} onValueChange={setRate} data-testid="salary-rate" />
          <small>
            {t("Считается от заказов, которые человек оформил сам. У оператора и курьера выйдет ноль.",
               "Xodim o'zi rasmiylashtirgan buyurtmalardan hisoblanadi. Operator va kuryerda nol chiqadi.")}
          </small>
        </label>
        {/* Задним числом менять закрытый месяц нельзя — сказать сразу. */}
        <p className="wage-form-hint">
          {t("Применяется с текущего месяца. Прошлые периоды остаются такими, какими их закрыли.",
             "Joriy oydan qo'llanadi. O'tgan davrlar o'zgarmaydi.")}
        </p>
        <button type="button" onClick={() => save.mutate({ userId: row.agentId, baseSalary: baseNum, commissionRate: rateNum })}
          disabled={!valid || save.isPending} className="neo-btn-primary tap" data-testid="salary-submit">
          {save.isPending ? <Loader2 size={16} className="animate-spin" /> : t("Сохранить", "Saqlash")}
        </button>
      </div>
    </AppModal>
  );
}
