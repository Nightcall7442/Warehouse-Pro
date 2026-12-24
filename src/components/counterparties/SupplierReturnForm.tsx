import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { trpc } from "@/providers/trpc";
import { formatQty } from "@/lib/format";
import type { PayableSupply } from "./PaymentForm";

/**
 * Возврат товара поставщику.
 *
 * Брак и просрочку возвращали на завод, а в системе это выглядело как
 * «корректировка склада» плюс «платёж наличными»: в акте сверки — деньги,
 * которых не было. Здесь одно действие: строки товара с себестоимостью, итог
 * гасит долг по поставке как «возврат товара», товар уходит со склада.
 */
export interface ReturnValues {
  supplyId: number;
  items: Array<{ productId: number; quantity: string; unitCost?: string }>;
  notes?: string;
  idempotencyKey: string;
}

type Line = { productId: number; name: string; quantity: string; unitCost: string };

export function SupplierReturnForm({ open, supply, isPending, lang, onSubmit, onClose }: {
  open: boolean;
  supply: PayableSupply | null;
  isPending: boolean;
  lang: string;
  onSubmit: (values: ReturnValues) => void;
  onClose: () => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [search, setSearch] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [notes, setNotes] = useState("");
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const looking = search.trim().length > 1;
  const { data: found, isFetching } = trpc.product.list.useQuery({ page: 1, pageSize: 8, search: search || undefined }, { enabled: looking });
  const rows = found?.data ?? [];

  if (!supply) return null;

  const total = lines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.unitCost || 0), 0);
  const valid = lines.length > 0 && lines.every(l => Number(l.quantity) > 0);

  const patch = (id: number, over: Partial<Line>) => setLines(ls => ls.map(x => x.productId === id ? { ...x, ...over } : x));
  const add = (p: (typeof rows)[number]) => {
    setLines(ls => ls.some(l => l.productId === p.id) ? ls : [...ls, { productId: p.id, name: p.name, quantity: "1", unitCost: String(Number(p.costPrice ?? 0)) }]);
    setSearch("");
  };

  return (
    <AppModal
      open={open}
      dirty={lines.length > 0}
      onClose={onClose}
      maxWidth={640}
      title={t("Возврат товара поставщику", "Yetkazib beruvchiga mahsulot qaytarish")}
      subtitle={`${supply.supplierName} · ${supply.supplyNumber} · ${t("остаток долга", "qarz qoldig'i")} ${formatQty(supply.debt)} ${supply.currency}`}
      footer={
        <ModalFoot onCancel={onClose} label={t("Вернуть и списать с долга", "Qaytarish va qarzdan chiqarish")} busy={isPending} disabled={!valid} testId="supplier-return-submit"
          onSubmit={() => valid && !isPending && onSubmit({
            supplyId: supply.id,
            items: lines.map(l => ({ productId: l.productId, quantity: l.quantity, unitCost: l.unitCost || undefined })),
            notes: notes || undefined, idempotencyKey,
          })} />
      }
    >
      <div>
        <PickSearch value={search} onChange={setSearch} testId="supplier-return-search" placeholder={t("Название, код или штрих-код…", "Nomi, kodi yoki shtrix-kodi…")} />
        {looking && (
          <div className="pick-box" data-h="short">
            {rows.map(p => (
              <button key={p.id} type="button" className="pick-row" onClick={() => add(p)}>
                <span><b>{p.name}</b><small>{p.code} · {t("себест.", "tannarx")} {formatQty(p.costPrice ?? 0)} · {t("свободно", "bo'sh")} {formatQty(p.available ?? 0)}</small></span>
                <i><Plus size={16} /></i>
              </button>
            ))}
            {!rows.length && <p className="pick-empty">{isFetching ? t("Ищем…", "Qidirilmoqda…") : t("Ничего не найдено", "Hech narsa topilmadi")}</p>}
          </div>
        )}
      </div>

      {lines.length > 0 ? (
        <div>
          <div className="count-list">
            {lines.map(l => (
              <div key={l.productId} className="count-row" data-money="" data-testid={`supplier-return-line-${l.productId}`}>
                <p><b>{l.name}</b><small>{formatQty(Number(l.quantity || 0) * Number(l.unitCost || 0))} {t("сум", "so'm")}</small></p>
                <label><span>{t("Сколько", "Qancha")}</span><DecimalInput className="neo-input" value={l.quantity} onValueChange={quantity => patch(l.productId, { quantity })} /></label>
                <label data-wide=""><span>{t("Себестоимость", "Tannarx")}</span><SumInput className="neo-input" value={l.unitCost} onValueChange={unitCost => patch(l.productId, { unitCost })} /></label>
                <button type="button" className="sheet-remove" onClick={() => setLines(ls => ls.filter(x => x.productId !== l.productId))} aria-label={t("Убрать", "Olib tashlash")}><Trash2 size={17} /></button>
              </div>
            ))}
          </div>
          <div className="sums" style={{ marginTop: 14 }}>
            <p data-total=""><span>{t("Итого по себестоимости", "Tannarx bo'yicha jami")}</span><b>{formatQty(total)} {t("сум", "so'm")}</b></p>
          </div>
          {supply.currency === "USD" && <p className="modal-note">{t("Долг в долларах — сумма возврата пересчитается по курсу поставки.", "Qarz dollarda — qaytarish summasi yetkazib berish kursi bo'yicha qayta hisoblanadi.")}</p>}
        </div>
      ) : !looking && <p className="pick-empty">{t("Найдите товар, который возвращаете", "Qaytariladigan tovarni toping")}</p>}

      <label className="field">
        <span>{t("Причина / примечание", "Sabab / izoh")}</span>
        <input className="neo-input" placeholder={t("брак, просрочка, пересорт…", "brak, muddati o'tgan…")} value={notes} onChange={e => setNotes(e.target.value)} />
      </label>
      <p className="modal-note" style={{ marginTop: 0 }}>
        {t("Товар уйдёт со склада (с просроченных партий первым), долг по поставке уменьшится на сумму по себестоимости — не больше остатка.", "Mahsulot ombordan chiqadi, yetkazib berish bo'yicha qarz tannarx summasiga kamayadi — qoldiqdan ko'p emas.")}
      </p>
    </AppModal>
  );
}
