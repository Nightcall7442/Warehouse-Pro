import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { SectionNotice } from "@/components/SectionNotice";
import { RowCard } from "@/components/RowCard";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { SumInput } from "@/components/ui/SumInput";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { format } from "@/lib/business-time";
import { Check } from "lucide-react";

/** Долги курьеров за недостачу товара и прошлые вечерние расчёты. */
export function VanHistory({ canRepay }: { canRepay: boolean }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const utils = trpc.useUtils();
  const debts = trpc.van.debts.useQuery();
  const past = trpc.van.settlements.useQuery();
  const [pay, setPay] = useState<{ userId: number; name: string; balance: number } | null>(null);
  const [amount, setAmount] = useState("");
  const repay = trpc.van.repay.useMutation({
    onSuccess: r => { utils.van.debts.invalidate(); setPay(null); notify.success(r.balance > 0 ? t(`Принято. Осталось ${fmt(r.balance)}`, `Qabul qilindi. Qoldi ${fmt(r.balance)}`) : t("Долг погашен", "Qarz to'landi")); },
    onError: e => { notify.error(errorText(e)); utils.van.debts.invalidate(); },
  });
  const owing = (debts.data?.people ?? []).filter(p => p.balance > 0);
  type Past = NonNullable<typeof past.data>[number];
  const missing = (r: Past) => r.lines.filter(l => l.shortage > 0).map(l => `${l.name} −${formatQty(l.shortage)}`).join(", ");
  const cashOf = (r: Past) => <>{fmt(r.cashReceived)}{short(r) && ` ${t("из", "/")} ${fmt(r.cashClaimed)}`}</>;
  const short = (r: Past) => r.cashReceived < r.cashClaimed;
  const took = (r: Past) => r.createdByName ? t(`Принял: ${r.createdByName}`, `Qabul qildi: ${r.createdByName}`) : undefined;

  return (
    <>
      {debts.isError && <SectionNotice kind="error" message={errorText(debts.error)} onRetry={() => debts.refetch()} />}
      {owing.length > 0 && (
        <section className="section-card">
          <div className="section-card-head"><h2 className="van-title">{t("Долги за недостачу товара", "Tovar kamomadi qarzlari")}</h2></div>
          <div className="line-list van-owing">
            {owing.map(p => (
              <div key={p.userId} className="line-row" data-testid={`van-debt-${p.userId}`}>
                <span><b>{p.name}</b></span>
                <strong data-tone="danger">{fmt(p.balance)}</strong>
                {canRepay && <button type="button" className="row-btn row-btn-main tap" onClick={() => { setPay(p); setAmount(String(p.balance)); }}>{t("Отметить погашение", "To'lovni belgilash")}</button>}
              </div>
            ))}
          </div>
        </section>
      )}
      {past.isError && <SectionNotice kind="error" message={errorText(past.error)} onRetry={() => past.refetch()} />}
      {past.data && past.data.length > 0 && (
        <div className="van-past">
          <h2 className="van-title">{t("Прошлые расчёты", "O'tgan hisob-kitoblar")}</h2>
          {phone ? (
            <div className="list-stack">
              {past.data.map(r => (
                <RowCard key={r.id} title={r.vanName} value={fmt(r.salesTotal)}
                  strip={r.goodsShortage > 0 || short(r) ? "var(--color-danger)" : "var(--color-success)"}
                  note={<>
                    {format(r.createdAt, "dd.MM HH:mm")} · {r.driverName ?? "—"} · {t("продаж", "sotuv")}: {r.salesCount}<br />
                    {t("Сдано наличными", "Naqd topshirildi")}: <em data-tone={short(r) ? "danger" : undefined}>{cashOf(r)}</em>
                    {missing(r) && <><br /><em data-tone="danger">{t("Недостача", "Kamomad")} {fmt(r.goodsShortage)}: {missing(r)}</em></>}
                  </>} />
              ))}
            </div>
          ) : (
            <div className="table-card">
              <table className="orders-table">
                <thead><tr>
                  <th>{t("Когда", "Qachon")}</th><th>{t("Машина", "Mashina")}</th><th className="cell-num">{t("Продажи", "Sotuvlar")}</th>
                  <th className="cell-num">{t("Сдано наличными", "Naqd topshirildi")}</th><th>{t("Недостача товара", "Tovar kamomadi")}</th>
                </tr></thead>
                <tbody>{past.data.map(r => (
                  <tr key={r.id}>
                    <td className="cell-day" title={took(r)}>{format(r.createdAt, "dd.MM HH:mm")}</td>
                    <td><b>{r.vanName}</b><span className="cell-sub">{r.driverName ?? "—"}</span></td>
                    <td className="cell-num"><b>{fmt(r.salesTotal)}</b><span className="cell-sub">{t("продаж", "sotuv")}: {r.salesCount}</span></td>
                    <td className="cell-num"><b data-tone={short(r) ? "danger" : undefined}>{fmt(r.cashReceived)}</b>{short(r) && <span className="cell-sub">{t("к сдаче", "kerak edi")} {fmt(r.cashClaimed)}</span>}</td>
                    <td>{missing(r) ? <><b data-tone="danger">{fmt(r.goodsShortage)}</b><span className="cell-sub">{missing(r)}</span></> : <span className="van-none">{t("нет", "yo'q")}</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {pay && (
        <AppModal open onClose={() => setPay(null)} maxWidth={420} title={t("Погашение долга", "Qarzni to'lash")} subtitle={pay.name}
          footer={<ModalFoot onCancel={() => setPay(null)} icon={Check} label={t("Принять", "Qabul qilish")} testId="van-repay-submit" busy={repay.isPending}
            disabled={!(Number(amount) > 0) || Number(amount) > pay.balance} onSubmit={() => repay.mutate({ userId: pay.userId, amount: Number(amount) })} />}>
          <div className="sums"><p data-total=""><span>{t("Долг", "Qarz")}</span><b data-tone="danger">{fmt(pay.balance)}</b></p></div>
          <label className="field">
            <span>{t("Сколько принесли", "Qancha olib kelindi")}</span>
            <SumInput className="neo-input done-paid" value={amount} onValueChange={setAmount} data-testid="van-repay-amount" />
            {Number(amount) > pay.balance && <small data-tone="danger">{t("Больше, чем долг", "Qarzdan ko'p")}</small>}
          </label>
        </AppModal>
      )}
    </>
  );
}
