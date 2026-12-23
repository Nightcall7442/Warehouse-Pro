import type { CSSProperties } from "react";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { AlertTriangle, ClipboardList, Store } from "lucide-react";
import { calcDiscount, calcSubtotal } from "@/lib/order-calculations";
import { formatQty } from "@/lib/format";
import { PAYMENT_METHODS, unitLabel } from "./types";
import type { OrderItem, PaymentMethod } from "./types";
import { plural } from "@/lib/plural";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";

interface OrderReviewProps {
  shopName: string;
  /*
    Кому засчитать продажу.

    Показывается только тем, кто оформляет заказы за других: директору,
    оператору, супервайзеру. Агент оформляет на себя, и выбор ему не нужен —
    лишнее поле в форме, которую он заполняет по двадцать раз в день.
  */
  agents?: { id: number; name: string }[];
  agentId?: number;
  onAgentChange?: (id: number) => void;
  items: OrderItem[];
  notes: string;
  onNotesChange: (v: string) => void;
  /*
    Когда обещали привезти. Значение из <input type="datetime-local">, то есть
    местное время без пояса; в момент отправки оно превращается в мгновение.

    Пусто — законно и означает «срок не называли». Подставлять сюда что-либо
    по умолчанию нельзя: это обещание магазину от лица агента, и придумать его
    за него значило бы придумать и срыв, когда срок не выдержат.
  */
  promisedAt: string;
  onPromisedAtChange: (v: string) => void;
  discount: string;
  onDiscountChange: (v: string) => void;
  paymentMethod: PaymentMethod;
  onPaymentMethodChange: (v: PaymentMethod) => void;
}

export function OrderReview({
  shopName, items, notes, onNotesChange,
  promisedAt, onPromisedAtChange,
  discount, onDiscountChange,
  paymentMethod, onPaymentMethodChange,
  agents, agentId, onAgentChange,
}: OrderReviewProps) {
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const validItems = items.filter(i => i.productId > 0 && Number(i.quantity) > 0);
  const subtotal = calcSubtotal(validItems);
  const disc = calcDiscount(discount, subtotal);
  const total = subtotal - disc;
  const totalWeightKg = validItems.reduce((s, i) => s + Number(i.quantity) * (i.unitWeight || 1), 0);

  return (
    <div className="order-review animate-fade-up">
      <SectionCard
        icon={Store} title={shopName || t("Магазин", "Do'kon")}
        note={t(`${validItems.length} ${plural(validItems.length, "товар", "товара", "товаров")}`, `${validItems.length} ta mahsulot`)}
      >
        <div className="order-review-lines">
          {validItems.map(item => (
            <div key={item.productId} className="line-row">
              <span>
                <b>{item.productName}</b>
                <small>{formatQty(item.quantity)} {unitLabel(item.unit, lang)} × {fmt(item.unitPrice)}</small>
              </span>
              <strong>{fmt((Number(item.unitPrice) * Number(item.quantity)).toFixed(2))}</strong>
            </div>
          ))}
        </div>

        <div className="sums">
          <p><span>{t("Сумма товаров", "Mahsulotlar summasi")}</span><b>{fmt(subtotal.toFixed(2))}</b></p>
          <label className="order-discount">
            <span>{t("Скидка, %", "Chegirma, %")}</span>
            <input
              className="neo-input" type="number" inputMode="decimal" min="0" max={100} step="0.01" placeholder="0"
              value={discount} onFocus={e => e.currentTarget.select()} onChange={e => onDiscountChange(e.target.value)}
            />
          </label>
          {disc > 0 && <p><span>{t("Сумма скидки", "Chegirma summasi")}</span><b>−{fmt(disc.toFixed(2))}</b></p>}
          {totalWeightKg > 0 && <p><span>{t("Общий вес", "Umumiy og'irlik")}</span><b>{formatQty(totalWeightKg)} {t("кг", "kg")}</b></p>}
          <p data-total=""><span>{t("Итого", "Jami")}</span><b>{fmt(total.toFixed(2))}</b></p>
        </div>
      </SectionCard>

      <SectionCard icon={ClipboardList} color="blue" title={t("Оплата и доставка", "To'lov va yetkazish")}>
        <div className="order-review-form">
          <div className="field" role="group" aria-label={t("Способ оплаты", "To'lov usuli")}>
            <span>{t("Способ оплаты", "To'lov usuli")}</span>
            <div className="pay-tiles">
              {(Object.entries(PAYMENT_METHODS) as [PaymentMethod, typeof PAYMENT_METHODS[PaymentMethod]][]).map(([key, method]) => {
                const Icon = method.icon;
                return (
                  <button key={key} type="button" className="pay-tile" style={{ "--pay": method.color } as CSSProperties} aria-pressed={paymentMethod === key} onClick={() => onPaymentMethodChange(key)}>
                    <i><Icon size={17} /></i>{lang === "uz" ? method.uz : method.ru}
                  </button>
                );
              })}
            </div>
            {paymentMethod === "debt" && (
              <p className="notice" data-tone="warning">
                <AlertTriangle size={16} />
                <span>{t("Сумма заказа будет добавлена к долгу магазина", "Buyurtma summasi do'kon qarziga qo'shiladi")}</span>
              </p>
            )}
          </div>

          {/*
            За кем числится продажа.

            Заказ всегда приписывался ТОМУ, КТО ЕГО СОЗДАЛ. У арендатора, где
            заказы оформляет директор, весь KPI агентов оказывался пуст: продажи
            есть, а числятся за тем, кто нажал кнопку. Комиссия считается
            процентом от оформленного — значит и зарплата агентов выходила нулём.
          */}
          {agents && agents.length > 0 && onAgentChange && (
            <div className="field">
              <span>{t("Продажа засчитывается", "Sotuv hisobga olinadi")}</span>
              <PremiumSelect
                value={String(agentId ?? "")}
                onChange={v => onAgentChange(Number(v))}
                width="100%"
                aria-label={t("Кому засчитать продажу", "Sotuvni kimga hisoblash")}
                options={agents.map(a => ({ value: String(a.id), label: a.name }))}
              />
              <small>
                {t("По этому выбору считаются KPI и комиссия. По умолчанию — вы.",
                   "Shu tanlov bo'yicha KPI va komissiya hisoblanadi. Odatda — siz.")}
              </small>
            </div>
          )}

          <label className="field">
            <span>{t("Когда обещали привезти", "Qachonga va'da qilindi")}</span>
            <input type="datetime-local" className="neo-input" value={promisedAt} onChange={e => onPromisedAtChange(e.target.value)} />
            <small>
              {t(
                "Не называли срок — оставьте пустым. Пустое поле честнее выдуманной даты.",
                "Muddat aytilmagan bo'lsa — bo'sh qoldiring. Bo'sh maydon o'ylab topilgan sanadan halolroq.",
              )}
            </small>
          </label>

          <label className="field">
            <span>{t("Примечание, если нужно", "Izoh, kerak bo'lsa")}</span>
            <textarea className="neo-input" rows={3} placeholder={t("Особые инструкции…", "Maxsus ko'rsatmalar…")} value={notes} onChange={e => onNotesChange(e.target.value)} />
          </label>
        </div>
      </SectionCard>
    </div>
  );
}
