import { useRef, useState } from "react";
import { Package, Camera, X, Loader2 } from "lucide-react";
import { notify } from "@/lib/toast";
import { UNITS, type Unit } from "./constants";
import { ProductFields, type ProductFieldKey } from "./ProductFields";
import { VAT_RATES, isBadIkpu, type VatRate } from "@contracts/tax-requisites";

/**
 * То, что форма отдаёт наружу.
 *
 * Раньше здесь стоял Record<string, unknown>: страница товаров передавала это
 * прямо в product.create, и проверка типов там падала — из мешка неизвестного
 * не видно ни обязательных полей, ни того, что unit это перечисление.
 */
export type ProductDraft = {
  code:         string;
  barcode:      string;
  name:         string;
  category:     string;
  costPrice:    string;
  unitPrice:    string;
  unit:         Unit;
  unitWeight:   string;
  packSize:     string;
  packLabel:    string;
  reorderPoint: string;
  description:  string;
  photoUrl?:    string;
  /** Для ЭСФ и фискализации; пусто — не задано. */
  ikpu?:        string;
  packageCode?: string;
  vatRate?:     VatRate;
};

export interface ProductFormProps {
  onSave: (d: ProductDraft) => void;
  onCancel: () => void;
  isPending: boolean;
  lang: string;
  categories?: string[];
}

function isUnit(v: string): v is Unit {
  return UNITS.some(u => u.value === v);
}

export function ProductForm({ onSave, onCancel, isPending, lang, categories = [] }: ProductFormProps) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [d, setD] = useState<Omit<ProductDraft, "photoUrl">>({ code: "", barcode: "", name: "", category: "", costPrice: "", unitPrice: "", unit: "pcs", unitWeight: "", packSize: "", packLabel: "", reorderPoint: "10", description: "" });
  const [tax, setTax] = useState({ ikpu: "", packageCode: "", vatRate: "" });
  const taxBad = isBadIkpu(tax.ikpu);
  const [photo, setPhoto] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 2 * 1024 * 1024) { notify.error(t("Макс. 2 МБ", "Maks. 2 MB")); return; }
    const r = new FileReader(); r.onload = () => setPhoto(r.result as string); r.readAsDataURL(file);
  };
  const patch = (p: Partial<Record<ProductFieldKey, string>>) => {
    const { unit, ikpu, packageCode, vatRate, ...rest } = p;
    setD(prev => ({ ...prev, ...rest, unit: unit && isUnit(unit) ? unit : prev.unit }));
    if (ikpu !== undefined || packageCode !== undefined || vatRate !== undefined) {
      setTax(x => ({ ikpu: ikpu ?? x.ikpu, packageCode: packageCode ?? x.packageCode, vatRate: vatRate ?? x.vatRate }));
    }
  };
  const photoLabel = t("Фото товара", "Mahsulot rasmi");

  return (
    <section className="section-card">
      <div className="section-card-head">
        <div className="card-title"><h2>{t("Новый товар", "Yangi mahsulot")}</h2></div>
        <button type="button" onClick={onCancel} className="sheet-remove" aria-label={t("Закрыть", "Yopish")}><X size={18} /></button>
      </div>
      <div className="section-card-body photo-form">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
        <button type="button" className="shop-hero-photo" data-edit="" aria-label={photoLabel} title={photoLabel} onClick={() => fileRef.current?.click()}>
          <span>{photo ? <img src={photo} alt="" className="w-full h-full object-cover" /> : <Package size={34} style={{ color: "var(--color-primary-text)" }} />}</span>
          <i><Camera size={14} /></i>
        </button>
        <div className="doc-fields">
          <ProductFields lang={lang} categories={categories} isNew value={key => ({ ...d, ...tax })[key]} onChange={patch} />
          <div className="form-actions">
            <button type="button" data-testid="product-save" className="neo-btn-primary" disabled={isPending || taxBad}
              onClick={() => d.code && d.name && d.unitPrice && !taxBad && onSave({
                ...d, photoUrl: photo ?? undefined,
                ikpu: tax.ikpu.trim() || undefined, packageCode: tax.packageCode.trim() || undefined,
                vatRate: VAT_RATES.find(r => r === tax.vatRate),
              })}>
              {isPending && <Loader2 size={14} className="animate-spin" />}{t("Сохранить", "Saqlash")}
            </button>
            <button type="button" onClick={onCancel} className="neo-btn">{t("Отмена", "Bekor qilish")}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
