import { useRef, useState } from "react";
import { Package, Camera, X, Loader2 } from "lucide-react";
import { notify } from "@/lib/toast";
import { compressImage } from "@/lib/compress-image";
import { useLang, useTranslate } from "@/i18n";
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
  categories?: string[];
}

function isUnit(v: string): v is Unit {
  return UNITS.some(u => u.value === v);
}

export function ProductForm({ onSave, onCancel, isPending, categories = [] }: ProductFormProps) {
  const { lang } = useLang();
  const t = useTranslate();
  const [d, setD] = useState<Omit<ProductDraft, "photoUrl">>({ code: "", barcode: "", name: "", category: "", costPrice: "", unitPrice: "", unit: "pcs", unitWeight: "", packSize: "", packLabel: "", reorderPoint: "10", description: "" });
  const [tax, setTax] = useState({ ikpu: "", packageCode: "", vatRate: "" });
  const taxBad = isBadIkpu(tax.ikpu);
  const [photo, setPhoto] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /*
    Снимок ужимается здесь же, как в карточке товара. Стояло «Макс. 2 МБ» без
    сжатия: фотография с телефона весит четыре-шесть, и у нового товара фото
    добавить было нельзя — только потом, из карточки.
  */
  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target, file = input.files?.[0]; if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) notify.error(t("Фото больше 20 МБ — выберите другое", "Rasm 20 MB dan katta — boshqasini tanlang"));
      else setPhoto(await compressImage(file));
    } catch { notify.error(t("Это фото не открылось — выберите другое", "Bu rasm ochilmadi — boshqasini tanlang")); }
    input.value = "";
  };
  /*
    Забытое обязательное поле. «Сохранить» с пустым кодом или ценой не делало
    ничего: ни отказа, ни подсказки — кнопка выглядела сломанной.
  */
  const [tried, setTried] = useState(false);
  const missing = new Set<ProductFieldKey>(([["code", d.code], ["name", d.name], ["unitPrice", d.unitPrice]] as const).filter(([, v]) => !v.trim()).map(([key]) => key));
  const save = () => {
    setTried(true);
    if (missing.size > 0) {
      const names: Partial<Record<ProductFieldKey, string>> = { code: t("код", "kod"), name: t("название", "nomi"), unitPrice: t("цена продажи", "sotish narxi") };
      notify.error(t(`Не заполнено: ${[...missing].map(k => names[k]).join(", ")}`, `To'ldirilmagan: ${[...missing].map(k => names[k]).join(", ")}`));
      return;
    }
    if (taxBad) return;
    onSave({
      ...d, code: d.code.trim(), name: d.name.trim(), photoUrl: photo ?? undefined,
      ikpu: tax.ikpu.trim() || undefined, packageCode: tax.packageCode.trim() || undefined,
      vatRate: VAT_RATES.find(r => r === tax.vatRate),
    });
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
          <ProductFields lang={lang} categories={categories} isNew missing={tried ? missing : undefined} value={key => ({ ...d, ...tax })[key]} onChange={patch} />
          <div className="form-actions">
            <button type="button" data-testid="product-save" className="neo-btn-primary" disabled={isPending || taxBad} onClick={save}>
              {isPending && <Loader2 size={14} className="animate-spin" />}{t("Сохранить", "Saqlash")}
            </button>
            <button type="button" onClick={onCancel} className="neo-btn">{t("Отмена", "Bekor qilish")}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
