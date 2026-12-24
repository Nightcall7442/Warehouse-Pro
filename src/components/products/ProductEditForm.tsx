import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { isBadIkpu } from "@contracts/tax-requisites";
import { ProductFields, type ProductFieldKey } from "./ProductFields";

/**
 * Правка карточки товара. Отправляется только изменённое.
 *
 * Набранное живёт здесь, а не на странице: форма закрылась — «Отмена» или
 * сохранение — и вместе с ней ушло и набранное. Пока оно лежало на странице,
 * отменённая правка названия отправлялась со следующим «Сохранить».
 */
/** Числа из базы приходят с хвостом «28000.00», «1.350» — в поле он только мешает. */
const DECIMALS = new Set<ProductFieldKey>(["costPrice", "unitPrice", "unitWeight", "reorderPoint", "packSize"]);
const plain = (v: string) => (/^\d+\.\d+$/.test(v) ? v.replace(/\.?0+$/, "") : v);

export function ProductEditForm({ product, categories, onDone }: {
  product: { id: number } & Partial<Record<ProductFieldKey, string | null>>;
  categories: string[];
  onDone: () => void;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const update = trpc.product.update.useMutation({
    // Весь раздел и склад: в списке ещё полминуты стояли прежние имя и цена.
    onSuccess: () => { void utils.product.invalidate(); void utils.warehouse.invalidate(); onDone(); notify.success(t("Товар обновлён", "Mahsulot yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });
  return (
    <section className="section-card">
      <div className="section-card-head"><div className="card-title"><h2>{t("Данные товара", "Mahsulot ma'lumotlari")}</h2></div></div>
      <div className="section-card-body doc-fields">
        <ProductFields lang={lang} categories={categories}
          value={key => {
            const saved = String(product[key] ?? (key === "unit" ? "pcs" : ""));
            return String(draft[key] ?? (DECIMALS.has(key) ? plain(saved) : saved));
          }}
          onChange={patch => setDraft(d => ({ ...d, ...patch }))} />
        <div className="form-actions">
          <button type="button" className="neo-btn-primary" onClick={() => update.mutate({ id: product.id, ...draft })} disabled={update.isPending || isBadIkpu(String(draft.ikpu ?? ""))}>
            {update.isPending && <Loader2 size={14} className="animate-spin" />}{t("Сохранить", "Saqlash")}
          </button>
          <button type="button" className="neo-btn" onClick={onDone}>{t("Отмена", "Bekor qilish")}</button>
        </div>
      </div>
    </section>
  );
}
