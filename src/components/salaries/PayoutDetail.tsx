import { Printer } from "lucide-react";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { printElement } from "@/lib/print";
import { AppModal } from "@/components/ui/AppModal";
import { asDate, payoutNo, type Payout } from "./salary-model";

/** Одна выдача: кому, когда, от кого — и расходный ордер на печать. */
export function PayoutDetail({ payout, onClose }: { payout: Payout; onClose: () => void }) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);
  const id = `payout-receipt-${payout.id}`;
  const { company: seller } = useSellerCompany();

  const rows: [string, string][] = [
    [t("Номер", "Raqam"), payoutNo(payout)],
    [t("Дата выдачи", "Berilgan sana"), format(asDate(payout.paidAt), "d MMMM yyyy, HH:mm", { locale: dateLocale(lang) })],
    [t("Кому", "Kimga"), payout.userName],
    [t("Вид", "Turi"), payout.kind === "advance" ? t("Аванс", "Avans") : t("Выплата", "To'lov")],
    [t("Сумма", "Summa"), fmt(Number(payout.amount))],
    [t("Выдал", "Berdi"), payout.paidByName ?? "—"],
    [t("Примечание", "Izoh"), payout.note || "—"],
  ];

  return (
    <AppModal open onClose={onClose} title={payoutNo(payout)} subtitle={payout.userName} maxWidth={460}>
      <div className="wage-form">
        {/* Тот же блок печатается расходным ордером — печать берёт его по id. */}
        <div id={id}>
          {/*
            Шапка и подписи нужны только на бумаге.

            Скрыты классом, а не инлайновым display:none: печать копирует
            innerHTML в отдельное окно со своей таблицей стилей, где класса
            .hidden нет — значит там эти строки появятся. Инлайновый стиль
            уехал бы вместе с разметкой и спрятал бы их и в ордере.
          */}
          {/* Имя организации — на бумаге, которую подписывают обе стороны.
              Ордер без шапки не говорит, чья это касса. */}
          {seller.name && <div className="hidden" style={{ fontWeight: 600 }}>{seller.name}</div>}
          <h1 className="hidden">{t("Расходный ордер", "Xarajat orderi")} {payoutNo(payout)}</h1>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k}>
                  <td style={{ padding: "8px 0", fontSize: "13px", color: "var(--color-text-secondary)", whiteSpace: "nowrap", verticalAlign: "top" }}>{k}</td>
                  <td style={{ padding: "8px 0 8px 16px", fontSize: "14px", color: "var(--color-text-primary)", fontWeight: 600, textAlign: "right" }}>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="signature-block hidden">
            <div className="signature-line">{t("Выдал", "Berdi")}</div>
            <div className="signature-line">{t("Получил", "Oldi")}</div>
          </div>
        </div>

        <button type="button" onClick={() => printElement(id, `${t("Расходный ордер", "Xarajat orderi")} ${payoutNo(payout)}`)}
          className="neo-btn tap" data-testid="payout-print">
          <Printer size={16} />{t("Печать ордера", "Orderni chop etish")}
        </button>

        {/* Изменить запись нечем — и это не недоделка, а правило. */}
        <p className="wage-form-hint">
          {t("Запись выплаты не изменяется и не удаляется. Ошибочную выдачу гасят встречной записью с минусом.",
             "To'lov yozuvi o'zgarmaydi va o'chirilmaydi. Xato to'lov minusli yozuv bilan qoplanadi.")}
        </p>
      </div>
    </AppModal>
  );
}
