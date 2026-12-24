import { ChevronRight, HandCoins } from "lucide-react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { debtTone } from "@/lib/debtors-export";
import { DebtAge } from "@/components/debts/DebtAge";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";

/**
 * Вторая сторона расчётов: сколько должны НАМ и как давно.
 *
 * Раздел назывался «Контрагенты и долги», а показывал только одну сторону —
 * наш долг перед заводом. Сколько должны нам, лежало в другом разделе
 * («Магазины») одним числом, и свести обе стороны человек мог только в уме.
 *
 * Здесь — итог и пятеро, кому звонить первыми. Весь список — в «Магазинах».
 */
export function ReceivablesPanel() {
  const t = useTranslate();
  const { fmt } = useCurrency();
  const { data, isLoadingError, refetch } = trpc.shop.receivablesAging.useQuery();

  if (isLoadingError) {
    return <SectionNotice kind="error" message={t("Не удалось загрузить долги магазинов", "Do'konlar qarzini yuklab bo'lmadi")} onRetry={() => void refetch()} />;
  }
  // Самые СТАРЫЕ: сервер отдаёт по сумме, и под этим заголовком стояли самые большие.
  const oldest = (data?.shops ?? []).filter(s => s.debt > 0 && (s.oldestDays ?? 0) > 30)
    .sort((a, b) => (b.oldestDays ?? 0) - (a.oldestDays ?? 0)).slice(0, 5);

  return (
    <SectionCard icon={HandCoins} color="green" title={t("Магазины должны нам", "Do'konlar bizga qarzdor")} testId="receivables">
      {!data ? <div className="rows-wait" aria-busy><i /><i /><i /></div>
        : data.debtorCount === 0 ? (
          <p className="quiet-line">{t("Магазины ничего не должны. Долг появляется, когда заказ отгружен в долг или доставлен без полной оплаты.",
            "Do'konlar qarzdor emas. Qarz buyurtma qarzga jo'natilganda yoki to'liq to'lovsiz yetkazilganda paydo bo'ladi.")}</p>
        ) : (
          <div className="report-debts">
            <div className="report-total">
              <strong>{fmt(data.totalDebt)}</strong>
              <small>{t(`Должников: ${data.debtorCount}`, `Qarzdorlar: ${data.debtorCount}`)}</small>
            </div>
            <DebtAge buckets={data.buckets} unattributed={data.unattributed} />
            <div>
              {oldest.length > 0 && <h3 className="modal-section">{t("Самые старые долги", "Eng eski qarzlar")}</h3>}
              <div className="pick-box" data-h="free">
                {oldest.map(s => (
                  <Link key={s.shopId} to={`/shops/${s.shopId}`} className="line-row" data-testid="oldest-debt">
                    <span>
                      <b>{s.shopName}</b>
                      <small><i data-tone={debtTone(s.oldestDays)}>{t(`${s.oldestDays} дн.`, `${s.oldestDays} kun`)}</i>{s.agentName && ` · ${s.agentName}`}</small>
                    </span>
                    <strong>{fmt(s.debt)}</strong>
                    <ChevronRight size={16} aria-hidden />
                  </Link>
                ))}
                <Link to="/shops?debtors=1" className="line-row"><span><b>{t("Все должники", "Barcha qarzdorlar")}</b></span><ChevronRight size={16} aria-hidden /></Link>
              </div>
            </div>
          </div>
        )}
    </SectionCard>
  );
}
