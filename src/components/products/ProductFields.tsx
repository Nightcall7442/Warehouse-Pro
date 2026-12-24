import type { ReactNode } from "react";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { PremiumSelect } from "@/components/PremiumSelect";
import { UNITS } from "@/lib/units";
import { CategoryAutocomplete } from "./CategoryAutocomplete";
import { ProductTaxFields } from "./ProductTaxFields";
import { PRODUCT_TEXT_MAX } from "@contracts/product-text";

export type ProductFieldKey =
  | "code" | "barcode" | "name" | "category" | "unit" | "costPrice" | "unitPrice" | "unitWeight" | "reorderPoint"
  | "packSize" | "packLabel" | "ikpu" | "packageCode" | "vatRate" | "description";

/**
 * Поля товара — одни и те же у «Нового товара» и у правки карточки.
 *
 * Подпись стоит над полем, а не внутри него: в заполненном поле подсказка
 * исчезает, и «10» рядом с «12» — то ли порог дозаказа, то ли упаковка.
 */
export function ProductFields({ lang, value, onChange, categories, isNew, missing }: {
  lang: string;
  value: (key: ProductFieldKey) => string;
  onChange: (patch: Partial<Record<ProductFieldKey, string>>) => void;
  categories: string[];
  /** Новый товар: обязательные поля со звёздочкой и штрих-код — правка карточки его не меняет. */
  isNew?: boolean;
  /** Обязательные поля, которые забыли, — подсвечиваются после «Сохранить». */
  missing?: ReadonlySet<ProductFieldKey>;
}) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const star = isNew ? " *" : "";
  const field = (label: string, input: ReactNode, half?: boolean) => (
    <label className="field" data-half={half || undefined}><span>{label}</span>{input}</label>
  );
  // Предел — столбца таблицы: лишнее не набирается, а не отвергается после «Сохранить».
  const text = (key: keyof typeof PRODUCT_TEXT_MAX, testId?: string, placeholder?: string) => (
    <input className="neo-input" data-testid={testId} placeholder={placeholder} maxLength={PRODUCT_TEXT_MAX[key]} value={value(key)} aria-invalid={missing?.has(key) || undefined}
      onChange={e => onChange({ [key]: e.target.value })} />
  );
  const number = (key: ProductFieldKey, testId?: string, placeholder?: string) => (
    <DecimalInput className="neo-input font-data" data-testid={testId} placeholder={placeholder} value={value(key)} onValueChange={v => onChange({ [key]: v })} />
  );
  const money = (key: ProductFieldKey, testId?: string) => (
    <SumInput className="neo-input font-data" data-testid={testId} value={value(key)} aria-invalid={missing?.has(key) || undefined} onValueChange={v => onChange({ [key]: v })} />
  );
  const code = field(t("Код", "Kod") + star, text("code", "product-code"));
  const name = field(t("Название", "Nomi") + star, text("name", "product-name"), true);
  return (
    <>
      {isNew
        ? <>{code}{field(t("Штрих-код", "Shtrix-kod"), text("barcode", undefined, t("необязательно", "ixtiyoriy")))}{name}</>
        : <>{name}{code}</>}
      {field(t("Категория", "Kategoriya"),
        <CategoryAutocomplete value={value("category")} onChange={v => onChange({ category: v })} categories={categories} placeholder={t("Выбрать", "Tanlash")} />)}
      {field(t("Ед. измерения", "O'lchov birligi"),
        <PremiumSelect value={value("unit")} onChange={v => onChange({ unit: v })} options={UNITS.map(u => ({ value: u.value, label: lang === "uz" ? u.uz : u.ru }))} width="100%" />)}
      {field(t("Себестоимость", "Tannarx"), money("costPrice"))}
      {field(t("Цена продажи", "Sotish narxi") + star, money("unitPrice", "product-price"))}
      {field(t("Масса 1 ед. в кг", "1 dona vazni, kg"), number("unitWeight", undefined, t("ящик = 8", "quti = 8")))}
      {field(t("Порог дозаказа", "Qayta buyurtma chegarasi"), number("reorderPoint"))}
      {/* Упаковка: «12» и «коробка». Пусто — тары нет. */}
      {field(t("В упаковке, ед.", "Qadoqda, dona"), number("packSize", "product-pack-size", "12"))}
      {field(t("Название упаковки", "Qadoq nomi"), text("packLabel", undefined, t("коробка", "quti")))}
      <hr />
      <ProductTaxFields lang={lang} value={{ ikpu: value("ikpu"), packageCode: value("packageCode"), vatRate: value("vatRate") }} onChange={onChange} />
      <label className="field" data-wide=""><span>{t("Описание", "Tavsif")}</span>{text("description")}</label>
    </>
  );
}
