import { Loader2, Pencil } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { PremiumSelect } from "@/components/PremiumSelect";
import { PAYMENT } from "@/components/orders/theme-tokens";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { useLang } from "@/i18n";

/**
 * Скидка, способ оплаты и примечание — одной формой, со своими «Сохранить» и
 * «Отмена». Раньше первые два поля открывались над товарами, примечание — под
 * итогом, а кнопки сохранения стояли в шапке страницы.
 */
export function OrderEditForm({ discount, onDiscount, method, onMethod, notes, onNotes, saving, onSave, onCancel }: {
  discount: string; onDiscount: (v: string) => void;
  method: string; onMethod: (v: string) => void;
  notes: string; onNotes: (v: string) => void;
  saving: boolean; onSave: () => void; onCancel: () => void;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  return (
    <section className="section-card" data-testid="order-edit-form">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={Pencil} color="amber" size={38} />
          <div><h2>{t("Изменить заказ", "Buyurtmani tahrirlash")}</h2><p>{t("Товары и количество — кнопкой «Изменить состав»", "Tovar va miqdor — «Tarkibni o'zgartirish» tugmasi bilan")}</p></div>
        </div>
      </div>
      <div className="section-card-body doc-fields">
        <label className="field">
          <span>{t("Скидка, %", "Chegirma, %")}</span>
          <input className="neo-input" inputMode="decimal" value={discount} onChange={e => onDiscount(normalizeDecimalInput(e.target.value))} />
        </label>
        <label className="field">
          <span>{t("Способ оплаты", "To'lov usuli")}</span>
          <PremiumSelect value={method} onChange={onMethod} width="100%" aria-label={t("Способ оплаты", "To'lov usuli")}
            options={Object.entries(PAYMENT).map(([value, p]) => ({ value, label: lang === "uz" ? p.uz : p.ru }))} />
        </label>
        <label className="field" data-wide="">
          <span>{t("Примечание", "Izoh")}</span>
          <textarea className="neo-input" rows={3} value={notes} onChange={e => onNotes(e.target.value)} placeholder={t("Комментарий к заказу", "Buyurtmaga izoh")} />
        </label>
        <div className="form-actions">
          <button type="button" className="neo-btn-primary" onClick={onSave} disabled={saving}>{saving && <Loader2 size={15} className="animate-spin" />}{t("Сохранить", "Saqlash")}</button>
          <button type="button" className="neo-btn" onClick={onCancel} disabled={saving}>{t("Отмена", "Bekor qilish")}</button>
        </div>
      </div>
    </section>
  );
}
