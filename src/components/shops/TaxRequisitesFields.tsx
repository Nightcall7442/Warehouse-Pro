import { isBadTaxId } from "@contracts/tax-requisites";

/*
  ИНН/ПИНФЛ и «плательщик НДС» — в форме нового магазина и в правке карточки.

  Одно поле на оба номера: у юрлица ИНН (9 цифр), у физлица и ИП — ПИНФЛ (14).
  Номер не того формата форма не отправляет и говорит, что не так, — то же
  правило сервер проверяет у себя (contracts/tax-requisites.ts). Пусто —
  «не указан», так можно.
*/

export function TaxRequisitesFields({ lang, taxId, vatPayer, onTaxId, onVatPayer }: {
  lang: string; taxId: string; vatPayer: boolean;
  onTaxId: (v: string) => void; onVatPayer: (v: boolean) => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const bad = isBadTaxId(taxId);
  const label = t("ИНН (9 цифр) или ПИНФЛ (14 цифр)", "STIR (9 raqam) yoki JShShIR (14 raqam)");
  return (
    <>
      <label className="field">
        <span>{t("ИНН или ПИНФЛ", "STIR yoki JShShIR")}</span>
        <input className="neo-input" inputMode="numeric" autoComplete="off"
          placeholder={t("9 или 14 цифр", "9 yoki 14 raqam")} aria-label={label} aria-invalid={bad} data-testid="shop-tax-id"
          value={taxId} onChange={e => onTaxId(e.target.value)} />
        {bad && (
          <p role="alert" style={{ margin: 0, fontSize: 12, color: "var(--color-danger-text)" }}>
            {t("ИНН — 9 цифр, ПИНФЛ — 14 цифр", "STIR — 9 raqam, JShShIR — 14 raqam")}
          </p>
        )}
      </label>
      <label className="flex items-center gap-3 cursor-pointer" style={{ minHeight: 46, marginTop: 22, alignSelf: "start", fontSize: 14, lineHeight: 1.3, color: "var(--color-text-primary)" }}>
        <input type="checkbox" className="neo-toggle" data-testid="shop-vat-payer"
          checked={vatPayer} onChange={e => onVatPayer(e.target.checked)} />
        {t("Плательщик НДС", "QQS to'lovchisi")}
      </label>
    </>
  );
}
