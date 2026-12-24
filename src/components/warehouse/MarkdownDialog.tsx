import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useMoney } from "./use-money";
import { notify } from "@/lib/toast";
import { SumInput } from "@/components/ui/SumInput";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { formatQty } from "@/lib/format";
import { discountMoney, discountedPrice } from "@contracts/expiry";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import type { ExpiryRowView } from "./expiry-view";
import { errorText } from "@/lib/error-text";

/*
  Уценка партии — одно окно: скидка или цена (одно считает другое), что
  будет с деньгами и для кого действует.

  Директор видит закупку: маржу после скидки или «ниже закупки на …» с
  честным сравнением — списать значит потерять закупку целиком, продать в
  минус — вернуть часть. Решает он; окно не запрещает, а показывает.
  Оператор закупки не видит; цену ниже неё сервер у него не примет
  (price-list-router setMarkdown) и скажет почему.
*/
export function MarkdownDialog({ row, seesCost, onClose }: { row: ExpiryRowView; seesCost: boolean; onClose: () => void }) {
  const { lang } = useLang();
  const fmt = useMoney();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();

  const startPct = row.advice?.pct ?? 10;
  const [pct, setPct] = useState(String(startPct));
  const [price, setPrice] = useState(String(row.advice?.price ?? discountedPrice(row.price, startPct)));

  const numPrice = Number(price) || 0;
  const valid = numPrice > 0 && numPrice < row.price;
  const money = seesCost && row.costPrice != null ? discountMoney(numPrice, row.costPrice, row.unsold) : null;

  const set = trpc.priceList.setMarkdown.useMutation({
    onSuccess: () => {
      utils.warehouseReports.expiring.invalidate();
      utils.warehouseReports.expiringSummary.invalidate();
      utils.product.listAll.invalidate();
      notify.success(t("Уценка поставлена — агенты видят «Продать первым»", "Arzonlashtirildi — agentlar «Birinchi sotish»ni ko'radi"));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const onPct = (v: string) => {
    setPct(v);
    const n = Number(v);
    if (n > 0 && n < 100) setPrice(String(discountedPrice(row.price, n)));
  };
  const onPrice = (v: string) => {
    setPrice(v);
    const n = Number(v);
    if (n > 0 && row.price > 0) setPct(String(Math.round((1 - n / row.price) * 1000) / 10));
  };

  const until = row.expiresAt.split("-").reverse().join(".");
  const unit = row.unitLabel;

  return (
    <AppModal open onClose={onClose} maxWidth={460}
      title={t("Уценить партию", "Partiyani arzonlashtirish")} subtitle={row.productName ?? ""}
      footer={<ModalFoot onCancel={onClose} label={t("Уценить", "Arzonlashtirish")} busy={set.isPending} disabled={!valid} testId="markdown-submit"
        onSubmit={() => valid && set.mutate({ batchId: row.batchId, price: numPrice })} />}
    >
      <div className="doc-fields" data-two="">
        <label className="field">
          <span>{t("Скидка, %", "Chegirma, %")}</span>
          <DecimalInput className="neo-input" value={pct} onValueChange={onPct} data-testid="markdown-pct" />
        </label>
        <label className="field">
          <span>{t("Цена за", "Narx:")} {unit}</span>
          <SumInput className="neo-input" value={price} onValueChange={onPrice} data-testid="markdown-price" />
        </label>
      </div>

      <div className="sums">
        <p><span>{t("Сейчас в карточке", "Hozir kartochkada")}</span><b data-tone="quiet"><s>{fmt(row.price)}</s></b></p>
        <p data-total=""><span>{t("Станет", "Bo'ladi")}</span><b data-tone={!valid && numPrice > 0 ? "danger" : undefined}>{fmt(numPrice)}</b></p>
        {money && money.costKnown && valid && !money.belowCost && (
          <p><span>{t(`Маржа после скидки, за ${unit}`, `Chegirmadan keyingi marja, ${unit} uchun`)}</span><b data-tone="success">{fmt(money.unitMargin)}</b></p>
        )}
      </div>
      {!valid && numPrice > 0 && (
        <div className="notice" data-tone="danger"><AlertTriangle size={18} aria-hidden /><p>{t("Уценка — это цена ниже цены карточки", "Arzonlashtirish — kartochka narxidan past narx")}</p></div>
      )}

      {money && money.costKnown && valid && money.belowCost && (
        <div className="notice" data-tone="warning" data-testid="markdown-below-cost">
          <AlertTriangle size={18} aria-hidden />
          <p>
            <b>{t("Ниже закупки", "Xariddan past")}</b>{" "}
            {t(`на ${fmt(-money.unitMargin)} за ${unit}.`, `${unit} uchun ${fmt(-money.unitMargin)} ga.`)}{" "}
            {t(`Списать остаток ${formatQty(row.unsold)} ${unit} — потерять ${fmt(money.writeOff)}. Продать по этой цене — вернуть ${fmt(money.recovered)}. Решать вам.`,
               `Qolgan ${formatQty(row.unsold)} ${unit} ni hisobdan chiqarish — ${fmt(money.writeOff)} yo'qotish. Shu narxda sotish — ${fmt(money.recovered)} qaytarish. Qaror sizda.`)}
          </p>
        </div>
      )}

      <p className="modal-note" style={{ marginTop: 0 }}>
        {t(`Цена для всех магазинов до ${until} или пока партия не продана — потом вернётся сама. Кому по прайс-листу и так дешевле, останется дешевле. Агенты увидят товар с пометкой «Продать первым».`,
           `Narx barcha do'konlar uchun ${until} gacha yoki partiya sotilguncha — keyin o'zi qaytadi. Narxlar ro'yxati bo'yicha arzonroq bo'lganlarga arzonroq qoladi. Agentlar tovarni «Birinchi sotish» belgisi bilan ko'radi.`)}
      </p>
    </AppModal>
  );
}
