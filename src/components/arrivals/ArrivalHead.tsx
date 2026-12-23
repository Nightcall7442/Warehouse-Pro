import { useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ChevronDown } from "lucide-react";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { PremiumSelect } from "@/components/PremiumSelect";
import type { ArrivalDraft } from "@/pages/Arrivals.draft";

type Head = ArrivalDraft["form"];

function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className="field" data-wide={wide || undefined}><span>{label}</span>{children}</label>;
}

/**
 * Шапка прихода: когда, от кого, на чём и во что обошлась доставка.
 *
 * Дата сохранённого прихода не правится, поэтому стоит под номером документа,
 * а не выключенным полем. На телефоне машина, расходы и примечание свёрнуты в
 * строку: при разгрузке нужны товары, а не анкета.
 */
export function ArrivalHead({ head, setHead, readOnly, draft, setDraft, suppliers, costSum }: {
  head: Head; setHead: (patch: Partial<Head>) => void; readOnly: boolean;
  /** Только у нового прихода: поставщик и долг. У сохранённого — блок долга под листом. */
  draft?: ArrivalDraft; setDraft: Dispatch<SetStateAction<ArrivalDraft>>;
  suppliers: { id: number; name: string }[]; costSum: number;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const [open, setOpen] = useState(false);

  // Проведённый приход — документ: пустое поле в нём ничего не сообщает, а серый пример «01 A 123 BC» читался номером машины.
  const filled = (v: string) => !readOnly || (v.trim() !== "" && v !== "0");
  const expense = Number(head.fuelCost || 0) + Number(head.tollCost || 0) + Number(head.otherCost || 0);
  const trip = [head.truckId, head.driverName, head.driverPhone, head.fuelCost, head.tollCost, head.otherCost, head.notes];
  const brief = [head.truckId, head.driverName, expense > 0 && t(`расходы ${fmt(expense)}`, `xarajat ${fmt(expense)}`), head.notes].filter(Boolean).join(" · ");
  if (!draft && !trip.some(filled)) return null;

  const money = (key: "fuelCost" | "tollCost" | "otherCost", label: string, testId?: string) => filled(head[key]) && (
    <Field label={label}><DecimalInput className="neo-input" disabled={readOnly} style={{ textAlign: "right" }} value={head[key]} onValueChange={v => setHead({ [key]: v })} data-testid={testId} /></Field>
  );
  const fromSheet = t("Взять сумму закупки из листа", "Xarid summasini olish");

  return (
    <div className="section-card">
      <div className="section-card-body doc-fields">
        {draft && <>
          <Field label={t("Дата прихода", "Kelish sanasi")}>
            <input type="date" className="neo-input" value={head.arrivalDate} onChange={e => setHead({ arrivalDate: e.target.value })} data-testid="arrival-date" />
          </Field>
          <Field label={t("Поставщик", "Yetkazib beruvchi")} wide={phone}>
            <PremiumSelect
              value={draft.supplierMode === "none" ? "0" : draft.supplierMode === "new" ? "new" : String(draft.supplierId)}
              onChange={v => setDraft(x => v === "0" ? { ...x, supplierMode: "none", supplierId: 0 } : v === "new" ? { ...x, supplierMode: "new", supplierId: 0 } : { ...x, supplierMode: "existing", supplierId: Number(v) })}
              options={[
                { value: "0", label: t("Без поставщика", "Yetkazib beruvchisiz") },
                ...suppliers.map(sp => ({ value: String(sp.id), label: sp.name })),
                { value: "new", label: t("+ Новый поставщик…", "+ Yangi yetkazib beruvchi…") },
              ]}
              width="100%"
            />
          </Field>
        </>}
        {/* Поставщик и долг — там, где рождается обязательство перед заводом. */}
        {draft && draft.supplierMode !== "none" && <>
          {draft.supplierMode === "new" && (
            <Field label={t("Название поставщика", "Yetkazib beruvchi nomi")} wide={phone}>
              <input className="neo-input" value={draft.newSupplierName} onChange={e => setDraft(x => ({ ...x, newSupplierName: e.target.value }))} />
            </Field>
          )}
          <Field label={t("Долг поставщику", "Yetkazib beruvchiga qarz")} wide={phone}>
            <div style={{ display: "flex", gap: 6 }}>
              <DecimalInput className="neo-input" style={{ textAlign: "right" }} value={draft.supplyAmount} placeholder={costSum > 0 ? String(costSum) : "0"}
                onValueChange={v => setDraft(x => ({ ...x, supplyAmount: v }))} data-testid="arrival-supply-amount" />
              {costSum > 0 && draft.supplyCurrency === "UZS" && (
                <button className="tool-btn" type="button" title={fromSheet} aria-label={fromSheet}
                  onClick={() => setDraft(x => ({ ...x, supplyAmount: String(costSum) }))} data-testid="arrival-supply-from-sheet">=</button>
              )}
            </div>
          </Field>
          <Field label={t("Валюта", "Valyuta")}>
            <PremiumSelect value={draft.supplyCurrency} onChange={v => setDraft(x => ({ ...x, supplyCurrency: v as "UZS" | "USD" }))} options={[{ value: "UZS", label: "UZS" }, { value: "USD", label: "USD" }]} width="100%" />
          </Field>
          {draft.supplyCurrency === "USD" && (
            <Field label={t("Курс, сум за $1", "Kurs, 1$ uchun so'm")}>
              <DecimalInput className="neo-input" style={{ textAlign: "right" }} value={draft.supplyRate} onValueChange={v => setDraft(x => ({ ...x, supplyRate: v }))} />
            </Field>
          )}
          <Field label={t("Срок оплаты", "To'lov muddati")}>
            <input type="date" className="neo-input" value={draft.supplyDueDate} onChange={e => setDraft(x => ({ ...x, supplyDueDate: e.target.value }))} />
          </Field>
          {!phone && <hr />}
        </>}

        {phone && trip.some(filled) && (
          <button type="button" className="doc-more" aria-expanded={open} onClick={() => setOpen(v => !v)} data-testid="arrival-trip">
            <span>{t("Машина, расходы, примечание", "Mashina, xarajatlar, izoh")}{brief && !open && <small>{brief}</small>}</span>
            <ChevronDown size={18} style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : undefined, transition: "transform .15s ease" }} />
          </button>
        )}
        {(!phone || open) && <>
          {filled(head.truckId) && <Field label={t("Машина", "Mashina")}><input className="neo-input" disabled={readOnly} value={head.truckId} onChange={e => setHead({ truckId: e.target.value })} placeholder="01 A 123 BC" /></Field>}
          {filled(head.driverName) && <Field label={t("Водитель", "Haydovchi")}><input className="neo-input" disabled={readOnly} value={head.driverName} onChange={e => setHead({ driverName: e.target.value })} /></Field>}
          {filled(head.driverPhone) && <Field label={t("Телефон водителя", "Haydovchi telefoni")}><input className="neo-input" type="tel" disabled={readOnly} value={head.driverPhone} onChange={e => setHead({ driverPhone: e.target.value })} /></Field>}
          {money("fuelCost", t("Топливо", "Yoqilg'i"), "arrival-fuel")}
          {money("tollCost", t("Дорога", "Yo'l"))}
          {money("otherCost", t("Прочие расходы", "Boshqa xarajatlar"))}
          {filled(head.notes) && <Field label={t("Примечание", "Izoh")} wide>
            <input className="neo-input" disabled={readOnly} value={head.notes} onChange={e => setHead({ notes: e.target.value })} placeholder={t("Номер накладной поставщика, замечания", "Yetkazib beruvchi hujjati raqami, izohlar")} />
          </Field>}
        </>}
      </div>
    </div>
  );
}
