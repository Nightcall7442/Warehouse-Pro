import { PremiumSelect } from "@/components/PremiumSelect";
import { PACKAGE_CODE_MAX, VAT_RATES, VAT_RATE_LABEL, isBadIkpu } from "@contracts/tax-requisites";

/*
  ИКПУ, код упаковки и ставка НДС — в форме нового товара и в правке карточки.

  Нужны для ЭСФ в 1С и для фискализации (Payme, Click): без ИКПУ чек не
  пробить, без ставки — не выделить налог в накладной. Все три необязательны:
  пусто — «не задано», и документы печатаются как раньше. ИКПУ не того
  формата форма не отправляет — то же правило проверяет сервер
  (contracts/tax-requisites.ts).
*/

export type ProductTaxDraft = { ikpu: string; packageCode: string; vatRate: string };

export function ProductTaxFields({ lang, value, onChange }: {
  lang: string; value: ProductTaxDraft; onChange: (patch: Partial<ProductTaxDraft>) => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const bad = isBadIkpu(value.ikpu);
  const ikpuLabel = t("ИКПУ (МХИК), 17 цифр", "MXIK (IKPU), 17 raqam");
  return (
    <>
      <label className="field">
        <span>{t("ИКПУ (МХИК)", "MXIK (IKPU)")}</span>
        <input className="neo-input font-data" inputMode="numeric" autoComplete="off" data-testid="product-ikpu"
          placeholder={t("17 цифр", "17 raqam")} aria-label={ikpuLabel} aria-invalid={bad}
          value={value.ikpu} onChange={e => onChange({ ikpu: e.target.value })} />
        {bad && (
          <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--color-danger-text)" }}>
            {t("ИКПУ — 17 цифр", "MXIK — 17 raqam")}
          </p>
        )}
      </label>
      <label className="field">
        <span>{t("Код упаковки", "Qadoq kodi")}</span>
        <input className="neo-input font-data" maxLength={PACKAGE_CODE_MAX} autoComplete="off" data-testid="product-package-code"
          value={value.packageCode} onChange={e => onChange({ packageCode: e.target.value })} />
      </label>
      <label className="field" data-row="">
        <span>{t("Ставка НДС", "QQS stavkasi")}</span>
        <PremiumSelect aria-label={t("Ставка НДС", "QQS stavkasi")} value={value.vatRate} onChange={v => onChange({ vatRate: v })}
          options={[
            { value: "", label: t("Не задана", "Belgilanmagan") },
            ...VAT_RATES.map(r => ({ value: r, label: lang === "uz" ? VAT_RATE_LABEL[r].uz : VAT_RATE_LABEL[r].ru })),
          ]}
          width="100%" />
      </label>
    </>
  );
}
