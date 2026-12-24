import { useState } from "react";
import { AlertTriangle, Banknote, ChevronDown, CreditCard, Repeat } from "lucide-react";
import { QuantityInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { useTranslate, useLang } from "@/i18n";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { plural } from "@/lib/plural";

/**
 * Массовое завершение заказов: у каждого своя оплата и свой возврат.
 *
 * ── Зачем ───────────────────────────────────────────────────────────────────
 *
 * Массовые действия умели только крайности: «оплачено полностью» или «не
 * оплачено вовсе». Середины — магазин отдал часть денег, часть товара вернул —
 * не было, хотя именно так чаще всего и происходит. Пачку приходилось
 * разбирать по одному заказу, а когда их два десятка, это полдня.
 *
 * ── Почему таблица, а не череда окон ────────────────────────────────────────
 *
 * Деньги правятся там, где их видно рядом с суммой заказа, а итог по всей
 * пачке — на экране до нажатия, а не после. Массовую запись денег нельзя
 * отменить: одно нажатие пишет оплаты по полусотне заказов. Поэтому итог
 * внизу — не украшение, а главная часть окна.
 */

export interface BulkOrderLine {
  id: number;
  productName: string | null;
  quantity: string;
  unitPrice: string;
  unit?: string | null;
}

export interface BulkOrder {
  id: number;
  orderNumber: string;
  shopName: string | null;
  total: string;
  subtotal: string;
  discount: string;
  alreadyPaid: string;
  paymentMethod: string | null;
  items: BulkOrderLine[];
}

export interface BulkEntry {
  orderId: number;
  deliveredItems: Array<{ itemId: number; deliveredQuantity: number }>;
  paidAmount: string;
  paymentMethod: "cash" | "card" | "transfer";
}

interface Props {
  open: boolean;
  onClose: () => void;
  orders: BulkOrder[];
  currency: string;
  saving: boolean;
  onSave: (entries: BulkEntry[]) => void;
}

/** Сколько осталось по строке после возврата и сколько это стоит. */
function lineValue(line: BulkOrderLine, returnedQty: number): number {
  const kept = Math.max(0, Number(line.quantity) - returnedQty);
  return kept * Number(line.unitPrice);
}

/**
 * Сумма заказа после возврата.
 *
 * Скидка пересчитывается долей от первоначальной суммы — так же, как это
 * делает сервер в applyPartialDelivery. Вычесть прежнюю скидку целиком из
 * уменьшенной суммы значило бы увести итог в минус.
 */
function orderTotalAfterReturns(order: BulkOrder, returns: Record<number, number>): number {
  const newSubtotal = order.items.reduce((s, l) => s + lineValue(l, returns[l.id] ?? 0), 0);
  const originalSubtotal = Number(order.subtotal);
  const discountPct = originalSubtotal > 0 ? (Number(order.discount) / originalSubtotal) * 100 : 0;
  return Math.max(0, newSubtotal - newSubtotal * (discountPct / 100));
}

const PM_OPTIONS = [
  { value: "cash" as const, icon: Banknote, ru: "Наличные", uz: "Naqd" },
  { value: "card" as const, icon: CreditCard, ru: "Карта", uz: "Karta" },
  { value: "transfer" as const, icon: Repeat, ru: "Перечисление", uz: "O'tkazma" },
];

export function BulkCompletionModal({ open, onClose, orders, currency, saving, onSave }: Props) {
  const t = useTranslate();
  const { lang } = useLang();

  const [paid, setPaid] = useState<Record<number, string>>({});
  const [returns, setReturns] = useState<Record<number, Record<number, number>>>({});
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");

  /**
   * Сброс при открытии и при смене набора заказов.
   *
   * Начальное значение — null, а НЕ текущий ключ. useState(ключ) запоминает
   * его при первой отрисовке, и окно, появившееся сразу открытым, пропускало
   * бы заполнение: ровно так ломалось окно завершения одного заказа, и в
   * запрос уходил пустой список позиций.
   */
  const key = open ? orders.map(o => o.id).join(",") : null;
  const [lastKey, setLastKey] = useState<string | null>(null);
  if (lastKey !== key) {
    setLastKey(key);
    if (open) {
      const next: Record<number, string> = {};
      for (const o of orders) {
        // По умолчанию — остаток к оплате, а не полная сумма: часть денег по
        // заказу могла быть принята раньше, и предлагать взять её повторно
        // нельзя. С тийинами: округлённый до сума остаток записывался долгом в 40 тийинов.
        next[o.id] = String(Math.max(0, Math.round((Number(o.total) - Number(o.alreadyPaid)) * 100) / 100));
      }
      setPaid(next);
      setReturns({});
      setExpanded({});
      setMethod("cash");
    }
  }

  const money = (n: number) => n.toLocaleString("ru") + " " + currency;

  const rows = orders.map((o) => {
    const ret = returns[o.id] ?? {};
    const total = orderTotalAfterReturns(o, ret);
    const already = Number(o.alreadyPaid);
    const maxPay = Math.max(0, total - already);
    const pay = Math.min(Math.max(0, Number(paid[o.id] ?? 0) || 0), maxPay);
    const returnedValue = Number(o.total) - total;
    return { order: o, total, already, maxPay, pay, debt: Math.max(0, maxPay - pay), returnedValue };
  });

  const sum = {
    total: rows.reduce((s, r) => s + r.total, 0),
    pay: rows.reduce((s, r) => s + r.pay, 0),
    debt: rows.reduce((s, r) => s + r.debt, 0),
    returned: rows.reduce((s, r) => s + r.returnedValue, 0),
  };

  function setReturnedQty(orderId: number, itemId: number, qty: number, ordered: number) {
    setReturns(prev => ({
      ...prev,
      [orderId]: { ...(prev[orderId] ?? {}), [itemId]: Math.max(0, Math.min(qty, ordered)) },
    }));
  }

  function handleSave() {
    const entries: BulkEntry[] = rows.map(({ order, pay }) => {
      const ret = returns[order.id] ?? {};
      return {
        orderId: order.id,
        // Сервер требует ВСЕ строки заказа: «не указана» одинаково читается и
        // как «доставлена полностью», и как «возвращена целиком».
        deliveredItems: order.items.map(l => ({
          itemId: l.id,
          deliveredQuantity: Math.max(0, Number(l.quantity) - (ret[l.id] ?? 0)),
        })),
        paidAmount: pay.toFixed(2),
        paymentMethod: method,
      };
    });
    onSave(entries);
  }

  const footer = (
    <div className="batch-foot">
      <div>
        <p><span>{t("Принято", "Olindi")}</span><b data-tone="success">{money(sum.pay)}</b></p>
        <p><span>{t("В долг", "Qarzga")}</span><b data-tone="warning">{money(sum.debt)}</b></p>
        <p><span>{t("Возвращено", "Qaytarildi")}</span><b>{money(sum.returned)}</b></p>
      </div>
      <button type="button" className="neo-btn-primary" onClick={handleSave} disabled={saving || rows.length === 0}>
        {saving ? t("Записываю…", "Yozilmoqda…") : t(`Записать ${rows.length}`, `${rows.length} tasini yozish`)}
      </button>
      <button type="button" className="neo-btn" onClick={onClose} disabled={saving}>
        {t("Отмена", "Bekor qilish")}
      </button>
    </div>
  );

  return (
    <AppModal
      open={open}
      onClose={onClose}
      title={t("Завершение заказов", "Buyurtmalarni yakunlash")}
      subtitle={t(`${orders.length} ${plural(orders.length, "заказ", "заказа", "заказов")} на ${money(sum.total)}`, `${orders.length} ta buyurtma, ${money(sum.total)}`)}
      maxWidth={860}
      footer={footer}
    >
      <div className="notice" data-tone="warning">
        <AlertTriangle size={17} aria-hidden />
        <p>
          {t(
            "Заказы получат статус «Доставлен», товар спишется со склада. Отменить массовую запись нельзя — проверьте суммы внизу.",
            "Buyurtmalar «Yetkazildi» holatini oladi, tovar omboridan yechiladi. Ommaviy yozuvni bekor qilib bo'lmaydi — pastdagi summalarni tekshiring.",
          )}
        </p>
      </div>

      <div>
        <p className={modalSectionLabel}>{t("Способ оплаты", "To'lov usuli")}</p>
        <div className="pay-ways">
          {PM_OPTIONS.map(pm => {
            const Icon = pm.icon;
            return (
              <button key={pm.value} type="button" aria-pressed={method === pm.value} onClick={() => setMethod(pm.value)}>
                <Icon size={18} /> {lang === "uz" ? pm.uz : pm.ru}
              </button>
            );
          })}
        </div>
      </div>

      <div className="batch-list">
        {rows.map(({ order, total, already, debt }) => {
          const isOpen = !!expanded[order.id];
          const ret = returns[order.id] ?? {};
          const returnedCount = Object.values(ret).reduce((s, q) => s + q, 0);
          return (
            <section key={order.id}>
              <button type="button" className="batch-who" aria-expanded={isOpen} onClick={() => setExpanded(p => ({ ...p, [order.id]: !isOpen }))}>
                <ChevronDown size={17} aria-hidden />
                <span>
                  <b>{order.shopName ?? "—"}</b>
                  <small>{order.orderNumber}{returnedCount > 0 && ` · ${t("возврат", "qaytarish")} ${returnedCount}`}</small>
                </span>
                <strong>{money(total)}</strong>
              </button>

              <label className="field">
                <span>{t("Оплачено", "To'landi")}<i className="sr-only"> {order.orderNumber}</i></span>
                <SumInput className="neo-input" value={paid[order.id] ?? ""} onValueChange={v => setPaid(p => ({ ...p, [order.id]: v }))} />
              </label>
              <p>
                <span>{t("В долг", "Qarzga")}</span>
                <b data-tone={debt > 0 ? "warning" : undefined}>{debt > 0 ? money(debt) : "—"}</b>
              </p>

              {already > 0 && <small>{t("Ранее принято", "Avval olingan")}: {money(already)}</small>}

              {isOpen && (
                <div className="batch-lines">
                  {order.items.map(line => {
                    const ordered = Number(line.quantity);
                    return (
                      <label key={line.id}>
                        <span>
                          <b><i className="sr-only">{t("Вернули", "Qaytarildi")} </i>{line.productName ?? "—"}</b>
                          <small>{ordered} {line.unit ?? ""} × {Number(line.unitPrice).toLocaleString("ru")}</small>
                        </span>
                        <QuantityInput
                          className="neo-input"
                          placeholder={t("вернули", "qaytarildi")}
                          value={ret[line.id] ?? 0}
                          onValueChange={n => setReturnedQty(order.id, line.id, n, ordered)}
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </AppModal>
  );
}
