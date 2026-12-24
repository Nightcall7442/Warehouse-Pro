import { useState } from "react";
import { AlertTriangle, Banknote, CreditCard, Repeat } from "lucide-react";
import { useTranslate, useLang } from "@/i18n";
import { AppModal, modalSectionLabel, modalFieldLabel } from "@/components/ui/AppModal";
import { QuantityInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { cleanNum } from "@/lib/invoice-templates";
import { unitShort } from "@/lib/units";

export type CompletionMode = "partial_return" | "partial_payment" | "combined";

interface OrderItem {
  id: number;
  productName: string;
  productCode?: string;
  quantity: number;
  unitPrice: number | string;
  unit?: string;
  subtotal: number | string;
  deliveredQuantity?: number | null;
  returnReason?: string | null;
}

interface ItemReturnState {
  itemId: number;
  productName: string;
  productCode?: string;
  orderedQty: number;
  unit?: string;
  unitPrice: number;
  returnedQty: number;
  isReturned: boolean;
  reason: string;
}

export interface CompletionData {
  items: Array<{
    itemId: number;
    deliveredQuantity: number;
    returnReason?: string;
  }>;
  paidAmount?: string;
  paymentMethod?: "cash" | "card" | "transfer";
  debtAmount?: string;
  notes?: string;
}

const PM_OPTIONS = [
  { value: "cash" as const, label: { ru: "Наличные", uz: "Naqd" }, icon: Banknote },
  { value: "card" as const, label: { ru: "Карта", uz: "Plastik" }, icon: CreditCard },
  { value: "transfer" as const, label: { ru: "Перечисление", uz: "O'tkazma" }, icon: Repeat },
];

interface Props {
  open: boolean;
  onClose: () => void;
  mode: CompletionMode;
  orderNumber: string;
  orderTotal: string;
  items: OrderItem[];
  currency: string;
  saving: boolean;
  onSave: (data: CompletionData) => void;
}

export function CompletionFlowModal({
  open, onClose, mode, orderNumber, orderTotal, items, currency, saving, onSave,
}: Props) {
  const t = useTranslate();
  const { lang } = useLang();
  const [itemStates, setItemStates] = useState<ItemReturnState[]>([]);
  const [paidAmount, setPaidAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "transfer">("cash");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const showReturnItems = mode === "partial_return" || mode === "combined";
  const showPayment = mode === "partial_payment" || mode === "combined";
  const total = Number(orderTotal);
  /**
   * Какие именно позиции сейчас в окне.
   *
   * Сброс формы завязан на этот ключ, а не на сам массив. Родительский экран
   * собирает список через .map() и отдаёт НОВЫЙ массив на каждый свой рендер,
   * а рендер случается, когда любой сотрудник создаёт заказ: список заказов
   * обновляется по событию с сервера.
   *
   * В итоге оператор отмечал возвраты, вводил сумму оплаты — и всё стиралось
   * без предупреждения, потому что где-то в поле агент оформил заказ. Не
   * заметив, он нажимал «Завершить», и уходила оплата 0 с полным долгом на
   * магазин.
   *
   * Ключ из идентификаторов меняется только когда в окне действительно другой
   * набор позиций, то есть другой заказ.
   */
  const itemsKey = items.map(item => item.id).join(",");

  // Сброс полей, когда окно открывают — и когда в нём оказывается другой
  // заказ.
  //
  // Условная запись при отрисовке вместо эффекта: эффект выполняется после
  // кадра, поэтому открытое окно успевало показать поля предыдущего заказа —
  // отмеченные возвраты и введённую сумму — и только потом очищалось.
  // Условие сравнения собрано из тех же величин, от которых зависел эффект,
  // так что сброс происходит в тот же момент, что и раньше.
  const resetKey = open ? itemsKey : null;
  // Начальное значение — null, а НЕ resetKey.
  //
  // useState(resetKey) запоминал ТЕКУЩЕЕ значение при первой отрисовке.
  // Если окно появляется сразу открытым и сразу с позициями — а на странице
  // «Заказы» разметка окна стоит под условием наличия данных заказа, то есть
  // до их прихода окна в дереве нет вовсе, — то уже на первой отрисовке
  // lastResetKey равен resetKey. Условие ниже не срабатывало, позиции не
  // заполнялись, и в запрос уходил пустой список: сервер отвечал отказом
  // проверки «deliveredItems должен содержать хотя бы одну позицию».
  //
  // Ошибка была полностью молчаливой: товары в окне видны (они рисуются из
  // props, а не из состояния), сумма верная, разметка и типы в порядке. Не
  // совпадало только то, что уходило на сервер. Завершать заказы через это
  // окно перестали все роли разом.
  const [lastResetKey, setLastResetKey] = useState<string | null>(null);
  if (lastResetKey !== resetKey) {
    setLastResetKey(resetKey);
    if (open) {
      setItemStates(items.map(item => ({
        itemId: item.id,
        productName: item.productName,
        productCode: item.productCode,
        orderedQty: Number(item.quantity),
        unit: item.unit,
        unitPrice: Number(item.unitPrice) || 0,
        returnedQty: 0,
        isReturned: false,
        reason: "",
      })));
      setPaidAmount("");
      setPaymentMethod("cash");
      setNotes("");
      setError(null);
    }
  }

  const totalReturned = itemStates.reduce((s, it) => s + it.returnedQty, 0);
  const totalKept = itemStates.reduce((s, it) => s + (it.orderedQty - it.returnedQty), 0);
  /*
    Сколько магазин должен за то, что оставил: итог минус вернувшийся товар.

    Сумму оплаты набирали руками при каждом завершении, а чаще всего она одна
    из двух: всё или ничего. Кнопки ставят эти два числа; «всё» — за вычетом
    возвратов, иначе при частичном возврате в поле уходил бы итог целиком,
    и проверка ниже отказывала.

    Скидка заказа — процент: сервер снимает её с того, что осталось
    (applyPartialDelivery), поэтому из итога вычитается не цена товара по
    накладной, а его доля вместе со скидкой.
  */
  const goodsValue = itemStates.reduce((s, it) => s + it.orderedQty * it.unitPrice, 0);
  const returnedValue = itemStates.reduce((s, it) => s + it.returnedQty * it.unitPrice, 0);
  const dueAmount = returnedValue > 0 && goodsValue > 0
    ? Math.round(Math.max(0, goodsValue - returnedValue) * total / goodsValue * 100) / 100
    : total;
  const debt = Math.max(0, Math.round((dueAmount - Number(paidAmount || 0)) * 100) / 100);

  function toggleReturned(idx: number) {
    setItemStates(prev => prev.map((it, i) => {
      if (i !== idx) return it;
      const nowReturned = !it.isReturned;
      return { ...it, isReturned: nowReturned, returnedQty: nowReturned ? it.orderedQty : 0 };
    }));
  }

  function setReturnedQty(idx: number, qty: number) {
    setItemStates(prev => prev.map((it, i) => i === idx ? { ...it, returnedQty: Math.max(0, Math.min(qty, it.orderedQty)) } : it));
  }

  function setReason(idx: number, reason: string) {
    setItemStates(prev => prev.map((it, i) => i === idx ? { ...it, reason } : it));
  }

  function validate(): string | null {
    if (showReturnItems) {
      const allKept = itemStates.every(it => !it.isReturned && it.returnedQty === 0);
      if (allKept && mode === "partial_return") {
        return lang === "uz" ? "Hech bo'lmaganda bitta tovarni qaytaring" : "Отметьте хотя бы один товар для возврата";
      }
      const invalidQty = itemStates.some(it => it.isReturned && (it.returnedQty < 0 || it.returnedQty > it.orderedQty));
      if (invalidQty) {
        return lang === "uz" ? "Noto'g'ri miqdor" : "Некорректное количество возврата";
      }
    }
    if (showPayment) {
      const paid = Number(paidAmount || 0);
      if (paidAmount && (isNaN(paid) || paid < 0)) {
        return lang === "uz" ? "Noto'g'ri to'lov summasi" : "Некорректная сумма оплаты";
      }
      if (paid > dueAmount) {
        const due = `${cleanNum(dueAmount)} ${currency}`;
        return returnedValue > 0
          ? t(`Больше, чем стоит оставленный товар: ${due}`, `Qoldirilgan tovar narxidan ko'p: ${due}`)
          : t("Сумма оплаты не может превышать сумму заказа", "To'lov summasi buyurtma summasidan oshmasligi kerak");
      }
    }
    return null;
  }

  function handleSave() {
    const err = validate();
    if (err) {
      setError(err);
      return;
    }
    setError(null);

    const deliveredItems = itemStates.map(it => ({
      itemId: it.itemId,
      // Вернули часть строки — довезли остальное, а не ничего.
      deliveredQuantity: it.orderedQty - it.returnedQty,
      returnReason: it.isReturned || it.returnedQty > 0 ? (it.reason || undefined) : undefined,
    }));

    const data: CompletionData = { items: deliveredItems, notes: notes || undefined };
    if (showPayment) {
      data.paidAmount = paidAmount || "0";
      data.paymentMethod = paymentMethod;
      data.debtAmount = String(debt);
    }
    onSave(data);
  }

  const TITLE_MAP: Record<CompletionMode, { ru: string; uz: string }> = {
    partial_return: { ru: "Частичный возврат", uz: "Qisman qaytarish" },
    // «Частичная оплата» стояла над окном, которое открывает «Завершить заказ», — и пугала тех, кто принимал всю сумму.
    partial_payment: { ru: "Завершить заказ", uz: "Buyurtmani tugatish" },
    combined: { ru: "Доставка и оплата", uz: "Yetkazib berish va to'lov" },
  };

  const footer = (
    <>
      <button type="button" onClick={handleSave} disabled={saving} className="neo-btn-primary flex-1" data-testid="completion-save">
        {saving ? t("Сохранение...", "Saqlanmoqda...") : t("Завершить заказ", "Buyurtmani tugatish")}
      </button>
      <button type="button" onClick={onClose} disabled={saving} className="neo-btn flex-1">
        {t("Отмена", "Bekor qilish")}
      </button>
    </>
  );

  return (
    <AppModal
      open={open}
      onClose={onClose}
      title={TITLE_MAP[mode][lang === "uz" ? "uz" : "ru"]}
      subtitle={`${t("Заказ", "Buyurtma")} ${orderNumber}`}
      maxWidth={640}
      footer={footer}
    >
      {error && <div className="notice" data-tone="danger" role="alert"><AlertTriangle size={17} /><p>{error}</p></div>}

      {/* ── Что магазин оставил, что вернул ── */}
      {showReturnItems && (
        <div>
          <p className={modalSectionLabel}>{t("Товары", "Mahsulotlar")} ({itemStates.length})</p>
          <div className="done-items">
            {itemStates.map((it, idx) => {
              const unitLabel = unitShort(it.unit, lang);
              return (
                <div key={it.itemId} data-back={it.isReturned || undefined}>
                  <p>
                    <b>{it.productName}</b>
                    <small>{it.productCode && `${it.productCode} · `}{it.orderedQty} {unitLabel} × {cleanNum(it.unitPrice)} {currency}</small>
                  </p>
                  <button type="button" className="neo-btn" data-tone={it.isReturned ? "danger" : "success"} onClick={() => toggleReturned(idx)}
                    title={it.isReturned ? t("Магазин вернул этот товар", "Do'kon bu tovarni qaytardi") : t("Магазин оставил этот товар", "Do'kon bu tovarni oldi")}>
                    {it.isReturned ? t("Возврат", "Qaytarish") : t("Оставил", "Oldi")}
                  </button>
                  {it.isReturned && (
                    <div className="doc-fields">
                      <label className="field">
                        <span>{t("Вернулось", "Qaytdi")}, {unitLabel}</span>
                        <QuantityInput className="neo-input" value={it.returnedQty} onValueChange={n => setReturnedQty(idx, n)} />
                      </label>
                      <label className="field">
                        <span>{t("Причина", "Sabab")}</span>
                        <input className="neo-input" value={it.reason} onChange={e => setReason(idx, e.target.value)} placeholder={t("Необязательно", "Ixtiyoriy")} />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="sums" style={{ marginTop: 14 }}>
            <p><span>{t("Оставлено", "Olingan")}</span><b data-tone="success">{totalKept}</b></p>
            <p><span>{t("Возврат", "Qaytarilgan")}</span><b data-tone={totalReturned > 0 ? "danger" : "quiet"}>{totalReturned}</b></p>
          </div>
        </div>
      )}

      {/* ── Сколько отдали ── */}
      {showPayment && (
        <>
          <div className="sums">
            {returnedValue > 0 && <p><span>{t("Сумма заказа", "Buyurtma summasi")}</span><b>{cleanNum(total)} {currency}</b></p>}
            <p data-total=""><span>{returnedValue > 0 ? t("К оплате без возврата", "Qaytarishsiz to'lanadigan") : t("Сумма заказа", "Buyurtma summasi")}</span><b data-testid="completion-due">{cleanNum(dueAmount)} {currency}</b></p>
          </div>
          <div>
            <label htmlFor="paid-amount" className={modalFieldLabel}>{t("Сумма оплаты", "To'lov summasi")}</label>
            <SumInput id="paid-amount" data-testid="completion-paid" className="neo-input done-paid"
              value={paidAmount} onValueChange={v => { setPaidAmount(v); setError(null); }} placeholder="0" />
            <div className="done-quick">
              <button type="button" className="neo-btn" onClick={() => { setPaidAmount(String(dueAmount)); setError(null); }}>{t("Полностью", "To'liq")}</button>
              <button type="button" className="neo-btn" onClick={() => { setPaidAmount("0"); setError(null); }}>{t("Ничего", "Hech narsa")}</button>
            </div>
          </div>

          {paidAmount && Number(paidAmount) > 0 && debt > 0 && (
            <div className="notice" data-tone="warning"><AlertTriangle size={17} /><p>{t("В долг", "Qarzga")}: <b>{cleanNum(debt)} {currency}</b></p></div>
          )}

          <div>
            <p className={modalFieldLabel}>{t("Способ оплаты", "To'lov usuli")}</p>
            <div className="pay-ways">
              {PM_OPTIONS.map(pm => (
                <button key={pm.value} type="button" aria-pressed={paymentMethod === pm.value} onClick={() => setPaymentMethod(pm.value)}>
                  <pm.icon size={19} />{lang === "uz" ? pm.label.uz : pm.label.ru}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      <div>
        <label htmlFor="completion-notes" className={modalFieldLabel}>{t("Примечание", "Eslatma")}</label>
        <textarea id="completion-notes" className="neo-input" rows={2} value={notes} onChange={e => setNotes(e.target.value)}
          placeholder={t("Комментарий к завершению…", "Tugatish bo'yicha izoh…")} />
      </div>
    </AppModal>
  );
}
