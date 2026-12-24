import { useMemo, useState } from "react";
import { Check } from "lucide-react";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { PremiumSelect } from "@/components/PremiumSelect";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { formatQty } from "@/lib/format";
import type { ProductLike } from "@/lib/arrival-sheet";

export type PickerProduct = ProductLike & { category?: string | null; available?: string | number | null; barcode?: string | null };

/** Сколько строк рисуем за раз: каталог бывает на тысячи позиций, выбирают поиском. */
const SHOWN = 200;

/**
 * Выбор товаров пачкой.
 *
 * Отмечаются сразу все позиции накладной — поиском, категорией, «все
 * найденные», — и одной кнопкой встают в приход строками. Уже стоящие в
 * приходе видны отмеченными и второй раз не добавляются.
 */
export function ProductMultiPicker({ onClose, products, already, onPick }: {
  onClose: () => void;
  products: PickerProduct[];
  already: Set<number>;
  onPick: (picked: PickerProduct[]) => void;
}) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("");
  const [sel, setSel] = useState<Set<number>>(new Set());

  const categories = useMemo(() => [...new Set(products.map(p => p.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b)), [products]);
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    return products.filter(p =>
      (!cat || p.category === cat) &&
      (!s || p.name.toLowerCase().includes(s) || (p.code ?? "").toLowerCase().includes(s) || (p.barcode ?? "").toLowerCase() === s));
  }, [products, q, cat]);
  const shown = found.slice(0, SHOWN);
  const selectable = found.filter(p => !already.has(p.id));

  const toggle = (id: number) => setSel(prev => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const allFound = selectable.length > 0 && selectable.every(p => sel.has(p.id));
  const toggleAll = () => setSel(prev => {
    const n = new Set(prev);
    for (const p of selectable) { if (allFound) n.delete(p.id); else n.add(p.id); }
    return n;
  });
  const submit = () => {
    const picked = products.filter(p => sel.has(p.id));
    if (picked.length === 0) return;
    onPick(picked);
  };

  return (
    <AppModal
      open
      onClose={onClose}
      dirty={sel.size > 0}
      title={t("Товары в приход", "Kelishga mahsulotlar")}
      subtitle={t("Отметьте все позиции накладной сразу", "Hujjatdagi barcha pozitsiyalarni birdaniga belgilang")}
      maxWidth={760}
      footer={<ModalFoot onCancel={onClose} label={t(`Добавить ${sel.size}`, `${sel.size} ta qo'shish`)} disabled={sel.size === 0} onSubmit={submit} testId="picker-add"
        note={<p className="modal-foot-line" data-testid="picker-count"><span>{t("Выбрано", "Tanlandi")}</span><b>{sel.size}</b></p>} />}
    >
      <div>
        <div className="pick-top">
          <PickSearch value={q} onChange={setQ} placeholder={t("Название, код или штрих-код", "Nomi, kodi yoki shtrix-kodi")} testId="picker-search"
            // Enter при единственной находке — отметить её: так набирают по накладной, не трогая мышь.
            onEnter={() => { if (selectable.length === 1) { toggle(selectable[0].id); setQ(""); } }} />
          {categories.length > 1 && (
            <PremiumSelect value={cat} onChange={setCat} options={[{ value: "", label: t("Все категории", "Barcha toifalar") }, ...categories.map(c => ({ value: c, label: c }))]} />
          )}
        </div>

        <div className="pick-bar">
          <span>{t(`Найдено: ${found.length}`, `Topildi: ${found.length}`)}{found.length > SHOWN ? t(` · показаны первые ${SHOWN}, уточните поиск`, ` · birinchi ${SHOWN} tasi, qidiruvni aniqlang`) : ""}</span>
          {selectable.length > 0 && (
            <button type="button" className="row-btn row-btn-main" onClick={toggleAll} data-testid="picker-all">
              {allFound ? t("Снять отметки", "Belgilarni olib tashlash") : t(`Отметить все: ${selectable.length}`, `Barchasini belgilash: ${selectable.length}`)}
            </button>
          )}
        </div>

        <div className="pick-box" data-h="tall">
          {shown.map(p => {
            const inSheet = already.has(p.id);
            const on = inSheet || sel.has(p.id);
            return (
              <button key={p.id} type="button" className="pick-row" aria-pressed={on} disabled={inSheet} onClick={() => toggle(p.id)} data-testid={`picker-item-${p.id}`}>
                <i className="tick-box" data-on={on ? "" : undefined}>{on && <Check size={14} strokeWidth={3} />}</i>
                <span>
                  <b>{p.name}</b>
                  <small>{[p.code, p.category, inSheet && t("уже в приходе", "kelishda bor")].filter(Boolean).join(" · ")}</small>
                </span>
                <span data-side="">
                  {Number(p.costPrice ?? 0) > 0 && <b>{fmt(Number(p.costPrice))}</b>}
                  <small>{t("остаток", "qoldiq")} {formatQty(Number(p.available ?? 0))}</small>
                </span>
              </button>
            );
          })}
          {found.length === 0 && <p className="pick-empty">{t("Ничего не нашлось", "Hech narsa topilmadi")}</p>}
        </div>
      </div>
    </AppModal>
  );
}
