import { useMemo, useState } from "react";
import { ChevronDown, Layers, Plus, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { KpiIcon } from "@/components/KpiIcon";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { unitShort } from "@/lib/units";
import { errorText } from "@/lib/error-text";

type Tier = { id: number; productId: number; productName: string | null; price: string; minQuantity: string; unitPrice: string | null };
type Product = { id: number; name: string; code?: string | null; unit?: string | null; unitPrice?: string | null };

/**
 * Цена от количества: «от 10 штук — по 11 000».
 *
 * Сетка правит цену от одной штуки; ступени — отдельно и по одной: их
 * мало, а у каждой два числа. Резолвер берёт ступень с наибольшим «от»,
 * до которой дотянул заказ (pickTier).
 */
export function PriceTiers({ listId, tiers, products }: { listId: number; tiers: Tier[]; products: Product[] }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const utils = trpc.useUtils();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Product | null>(null);
  const [minQty, setMinQty] = useState("10");
  const [price, setPrice] = useState("");

  const refresh = () => utils.priceList.invalidate();
  const upsert = trpc.priceList.upsertItem.useMutation({
    onSuccess: async () => { await refresh(); setPicked(null); setQ(""); setPrice(""); notify.success(t("Ступень сохранена", "Pog'ona saqlandi")); },
    onError: e => notify.error(errorText(e)),
  });
  const removeItem = trpc.priceList.removeItem.useMutation({ onSuccess: () => void refresh(), onError: e => notify.error(errorText(e)) });

  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2 || picked) return [];
    return products.filter(p => p.name.toLowerCase().includes(s) || (p.code ?? "").toLowerCase().includes(s)).slice(0, 8);
  }, [q, picked, products]);
  const units = useMemo(() => new Map(products.map(p => [p.id, unitShort(p.unit)])), [products]);

  const add = () => {
    if (!picked) return notify.error(t("Выберите товар", "Mahsulotni tanlang"));
    const n = Number(minQty), p = Number(price);
    if (!(n > 1)) return notify.error(t("Ступень — больше одной единицы", "Pog'ona — bittadan ko'p"));
    if (!(p >= 0) || price.trim() === "") return notify.error(t("Укажите цену", "Narxni kiriting"));
    upsert.mutate({ priceListId: listId, productId: picked.id, price: p, minQuantity: n });
  };

  return (
    <details className="section-card price-tiers" data-testid="price-tiers">
      <summary className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={Layers} color="blue" size={36} iconSize={17} />
          <div className="min-w-0">
            <h2>{t("Цена от количества", "Miqdordan narx")}{tiers.length > 0 && ` · ${tiers.length}`}</h2>
            <p>{t("Берут много — платят меньше: от 10 штук по 11 000", "Ko'p olsa — arzonroq: 10 donadan 11 000 dan")}</p>
          </div>
        </div>
        <ChevronDown size={18} aria-hidden="true" />
      </summary>
      <div className="section-card-body">
        <div className="price-tier-form">
          <label className="field">
            <span>{t("Товар", "Mahsulot")}</span>
            <input className="neo-input" placeholder={t("Название или код", "Nomi yoki kodi")} value={picked ? picked.name : q}
              onChange={e => { setQ(e.target.value); setPicked(null); }} data-testid="price-tier-product" />
          </label>
          <label className="field">
            <span>{t("От", "Dan")}{picked && `, ${unitShort(picked.unit)}`}</span>
            <DecimalInput className="neo-input" value={minQty} onValueChange={setMinQty} placeholder="10" data-testid="price-tier-min" />
          </label>
          <label className="field">
            <span>{t("Цена за единицу", "Birlik narxi")}</span>
            <SumInput className="neo-input" value={price} onValueChange={setPrice} placeholder="0" data-testid="price-tier-price" />
          </label>
          <button type="button" className="neo-btn-primary" onClick={add} disabled={upsert.isPending} data-testid="price-tier-add"><Plus size={17} />{t("Добавить", "Qo'shish")}</button>
        </div>
        {found.length > 0 && (
          <div className="pick-box" data-h="short">
            {found.map(p => (
              <button type="button" key={p.id} className="pick-row" onClick={() => { setPicked(p); setPrice(String(Number(p.unitPrice ?? 0) || "")); }}>
                <span><b>{p.name}</b><small>{[p.code, fmt(Number(p.unitPrice ?? 0))].filter(Boolean).join(" · ")}</small></span>
              </button>
            ))}
          </div>
        )}
        {tiers.length > 0 && (
          <ul className="price-tier-list">
            {tiers.map(tr => (
              <li key={tr.id}>
                <span><b>{tr.productName ?? "—"}</b><small>{t("от", "dan")} {Number(tr.minQuantity)} {units.get(tr.productId)}</small></span>
                <span><s>{fmt(Number(tr.unitPrice ?? 0))}</s><b>{fmt(Number(tr.price))}</b></span>
                <button type="button" className="sheet-remove" disabled={removeItem.isPending} onClick={() => removeItem.mutate({ id: tr.id })}
                  aria-label={t(`Убрать ступень: ${tr.productName ?? ""}`, `Pog'onani olib tashlash: ${tr.productName ?? ""}`)}><X size={16} /></button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
