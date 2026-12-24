import { useCallback, useState, type CSSProperties } from "react";
import { format } from "@/lib/business-time";
import { Banknote, Loader2, Plus } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { SumInput } from "@/components/ui/SumInput";
import { PremiumSelect } from "@/components/PremiumSelect";
import { labelled, PAYMENT_METHOD_LABEL } from "@/lib/entity-labels";
import { errorText } from "@/lib/error-text";
import { money } from "@/components/counterparties/constants";
import { KpiIcon } from "@/components/KpiIcon";

// ── Supplier Debt Section ────────────────────────────────────────────────────
//
// Показывается внутри карточки прихода, если к нему привязана поставка
// (arrival.create принимал поле supplier). Для приходов без поставщика —
// подавляющее большинство существующих — не рендерит ничего: возврат null
// ниже по компоненту.
export function SupplierDebtSection({ arrivalId }: { arrivalId: number }) {
  // useCurrency() не используется: у долга поставщику своя валюта (может
  // быть долларовой), а не валюта организации, которую отдаёт fmt().
  const { lang } = useLang();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);
  const utils = trpc.useUtils();
  const { data: supply, isLoading } = trpc.supplier.getSupplyByArrival.useQuery({ arrivalId });

  const [showPayForm, setShowPayForm] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "card" | "transfer">("transfer");
  const [payNotes, setPayNotes] = useState("");
  // Пересоздаётся после каждого платежа: тот же ключ на втором платеже подряд
  // отвечал бы «уже записан» вместо того, чтобы записать новый.
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const payMutation = trpc.supplier.pay.useMutation({
    onSuccess: () => {
      // Долг меняется и в карточке поставщика, и в столбце списка приходов.
      void utils.supplier.invalidate();
      void utils.arrival.list.invalidate();
      setShowPayForm(false);
      setPayAmount("");
      setPayNotes("");
      setIdempotencyKey(crypto.randomUUID());
      notify.success(t("Платёж записан", "To'lov yozildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  if (isLoading) return null;
  if (!supply) return null;

  const sum = (n: number) => money(n, supply.currency);
  const hasDebt = supply.debt > 0.005;
  const paidPart = supply.amount > 0 ? Math.min(100, supply.paid / supply.amount * 100) : 0;
  const ready = Number(payAmount) > 0;

  return (
    <section className="section-card">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={Banknote} color={hasDebt ? "red" : "green"} size={40} iconSize={19} />
          <div className="min-w-0">
            <h2>{t("Долг поставщику", "Yetkazib beruvchiga qarz")}</h2>
            <p>{supply.supplierName} · {supply.supplyNumber}</p>
          </div>
        </div>
        {supply.overdue && <span className="state-pill" style={{ "--pill": "var(--color-danger-text)" } as CSSProperties}>{t("Просрочено", "Muddati o'tgan")}</span>}
      </div>
      <div className="section-card-body">
        <div className="debt-line">
          <b data-tone={hasDebt ? "danger" : "success"}>{hasDebt ? sum(supply.debt) : t("Оплачено полностью", "To'liq to'langan")}</b>
          <span>{t(`из ${sum(supply.amount)}`, `${sum(supply.amount)} dan`)}{supply.paid > 0 && hasDebt && <> · {t("оплачено", "to'landi")} {sum(supply.paid)}</>}</span>
        </div>
        <div className="debt-bar" aria-hidden><i style={{ width: `${paidPart}%` }} /></div>

        {supply.payments.length > 0 && (
          <ul className="debt-pays">
            {supply.payments.map(p => (
              <li key={p.id}><span>{format(new Date(p.paidAt), "dd.MM.yyyy")} · {labelled(PAYMENT_METHOD_LABEL, p.paymentMethod, lang)}</span><b>{sum(Number(p.amount))}</b></li>
            ))}
          </ul>
        )}

        {hasDebt && !showPayForm && (
          <button type="button" onClick={() => { setPayAmount(supply.debt.toFixed(2)); setShowPayForm(true); }} className="tool-btn tool-btn-wide" data-tone="primary" style={{ marginTop: 14 }}>
            <Plus size={17} />{t("Записать платёж", "To'lov yozish")}
          </button>
        )}

        {hasDebt && showPayForm && (
          <div className="doc-fields" style={{ marginTop: 14 }}>
            <label className="field"><span>{t("Сумма", "Summa")}, {supply.currency === "UZS" ? t("сум", "so'm") : supply.currency}</span>
              <SumInput className="neo-input" style={{ textAlign: "right" }} value={payAmount} onValueChange={setPayAmount} />
            </label>
            <label className="field"><span>{t("Способ", "Usul")}</span>
              <PremiumSelect value={payMethod} onChange={v => setPayMethod(v as "cash" | "card" | "transfer")}
                options={[
                  { value: "cash", label: PAYMENT_METHOD_LABEL.cash[lang] },
                  { value: "card", label: PAYMENT_METHOD_LABEL.card[lang] },
                  { value: "transfer", label: PAYMENT_METHOD_LABEL.transfer[lang] },
                ]} width="100%" />
            </label>
            <label className="field" data-wide=""><span>{t("Примечание", "Izoh")}</span>
              <input className="neo-input" placeholder={t("Необязательно", "Ixtiyoriy")} value={payNotes} onChange={e => setPayNotes(e.target.value)} />
            </label>
            <div className="flex gap-2" style={{ gridColumn: "1 / -1" }}>
              <button type="button" className="neo-btn-primary flex-1" style={{ minHeight: 44, justifyContent: "center" }} disabled={payMutation.isPending || !ready}
                onClick={() => ready && payMutation.mutate({
                  supplyId: supply.id, amount: payAmount, paymentMethod: payMethod,
                  notes: payNotes || undefined, idempotencyKey,
                })}>
                {payMutation.isPending ? <Loader2 size={15} className="animate-spin" /> : t("Сохранить", "Saqlash")}
              </button>
              <button type="button" onClick={() => setShowPayForm(false)} className="neo-btn flex-1" style={{ minHeight: 44, justifyContent: "center" }}>{t("Отмена", "Bekor qilish")}</button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
