import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { format } from "@/lib/business-time";
import { F, COLORS, thStyle, tdStyle } from "@/components/users/types";
import { Check, X } from "lucide-react";

/** Долги курьеров за недостачу товара и прошлые вечерние расчёты. */
export function VanHistory({ canRepay }: { canRepay: boolean }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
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
  const right = { ...thStyle, textAlign: "right" as const };
  const num = { ...tdStyle, textAlign: "right" as const };
  const title = { padding: "6px 10px", fontFamily: F.display, fontSize: "13px", fontWeight: 700, color: COLORS.textPrimary };

  return (
    <>
      {debts.isError && <SectionNotice kind="error" message={errorText(debts.error)} onRetry={() => debts.refetch()} />}
      {owing.length > 0 && (
        <div className="neo-card neo-card-static" style={{ borderRadius: "20px", padding: "8px" }}>
          <div style={title}>{t("Долги за недостачу товара", "Tovar kamomadi qarzlari")}</div>
          {owing.map(p => (
            <div key={p.userId} className="flex items-center gap-3 px-3 py-2 text-sm" data-testid={`van-debt-${p.userId}`}>
              <span style={{ flex: 1, color: COLORS.textPrimary }}>{p.name}</span>
              <span className="font-data" style={{ fontWeight: 600, color: "var(--color-danger-text)" }}>{fmt(p.balance)}</span>
              {canRepay && <button type="button" className="neo-btn neo-btn-sm" onClick={() => { setPay(p); setAmount(String(p.balance)); }}>{t("Отметить погашение", "To'lovni belgilash")}</button>}
            </div>
          ))}
        </div>
      )}
      {past.isError && <SectionNotice kind="error" message={errorText(past.error)} onRetry={() => past.refetch()} />}
      {(past.data?.length ?? 0) > 0 && (
        <div className="neo-card neo-card-static" style={{ borderRadius: "20px", padding: "8px" }}>
          <div style={title}>{t("Прошлые расчёты", "O'tgan hisob-kitoblar")}</div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: "720px" }}>
              <thead><tr><th style={thStyle}>{t("Когда", "Qachon")}</th><th style={thStyle}>{t("Машина", "Mashina")}</th><th style={thStyle}>{t("Водитель", "Haydovchi")}</th><th style={right}>{t("Продажи", "Sotuvlar")}</th><th style={right}>{t("Наличные сдал", "Naqd topshirdi")}</th><th style={thStyle}>{t("Недостача товара", "Tovar kamomadi")}</th></tr></thead>
              <tbody>{past.data?.map(r => {
                const short = r.lines.filter(l => l.shortage > 0);
                return (
                  <tr key={r.id} className="row-hover">
                    <td style={{ ...tdStyle, whiteSpace: "nowrap" }} title={r.createdByName ? t(`Принял: ${r.createdByName}`, `Qabul qildi: ${r.createdByName}`) : undefined}>{format(r.createdAt, "dd.MM HH:mm")}</td>
                    <td style={tdStyle}>{r.vanName}</td><td style={tdStyle}>{r.driverName ?? "—"}</td>
                    <td className="font-data" style={num}>{fmt(r.salesTotal)} · {r.salesCount}</td>
                    <td className="font-data" style={{ ...num, color: r.cashReceived < r.cashClaimed ? "var(--color-danger-text)" : COLORS.textPrimary }}>{fmt(r.cashReceived)}{r.cashReceived < r.cashClaimed ? ` ${t("из", "/")} ${fmt(r.cashClaimed)}` : ""}</td>
                    <td style={{ ...tdStyle, color: short.length ? "var(--color-danger-text)" : COLORS.textTertiary }}>{short.length ? `${fmt(r.goodsShortage)}: ${short.map(l => `${l.name} −${formatQty(l.shortage)}`).join(", ")}` : t("нет", "yo'q")}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      )}
      {pay && (
        <AppModal open onClose={() => setPay(null)} maxWidth={420} title={t("Погашение долга", "Qarzni to'lash")} subtitle={pay.name}
          footer={
            <div className="flex gap-2">
              <button type="button" className="neo-btn-primary flex items-center gap-2" disabled={repay.isPending || !(Number(amount) > 0) || Number(amount) > pay.balance} onClick={() => repay.mutate({ userId: pay.userId, amount: Number(amount) })} data-testid="van-repay-submit"><Check size={16} /> {t("Принять", "Qabul qilish")}</button>
              <button type="button" className="neo-btn flex items-center gap-2" onClick={() => setPay(null)}><X size={16} /> {t("Отмена", "Bekor")}</button>
            </div>
          }>
          <p className="text-sm mb-3" style={{ color: COLORS.textSecondary }}>{t("Долг", "Qarz")}: <b className="font-data">{fmt(pay.balance)}</b></p>
          <DecimalInput className="neo-input w-full font-data" value={amount} onValueChange={setAmount} aria-label={t("Сумма", "Summa")} data-testid="van-repay-amount" />
        </AppModal>
      )}
    </>
  );
}
