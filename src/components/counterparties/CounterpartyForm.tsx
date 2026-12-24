import { useState } from "react";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import type { CounterpartyRow } from "./CounterpartyList";
import { useTranslate } from "@/i18n";

export interface CounterpartyFormValues {
  name: string;
  contactName: string;
  phone: string;
  inn: string;
  address: string;
  notes: string;
}

/**
 * Заведение и правка контрагента.
 *
 * Обязательное поле ровно одно — название. Остальное (ИНН, адрес, контактное
 * лицо) в жизни узнают не в момент разгрузки машины, и требовать их сразу
 * значит заставить оператора выдумывать заглушки, которые потом никто не
 * исправит.
 */
export function CounterpartyForm({ open, initial, isPending, onSave, onClose }: {
  open: boolean;
  /** Заполнено — правка существующего, пусто — заведение нового. */
  initial?: CounterpartyRow | null;
  isPending: boolean;
  onSave: (values: CounterpartyFormValues) => void;
  onClose: () => void;
}) {
  const t = useTranslate();
  const [start] = useState<CounterpartyFormValues>(() => ({
    name:        initial?.name ?? "",
    contactName: initial?.contactName ?? "",
    phone:       initial?.phone ?? "",
    inn:         initial?.inn ?? "",
    address:     initial?.address ?? "",
    notes:       initial?.notes ?? "",
  }));
  const [form, setForm] = useState(start);

  const set = (k: keyof CounterpartyFormValues) => (v: string) => setForm(p => ({ ...p, [k]: v }));
  const canSave = form.name.trim().length > 0 && !isPending;
  // Промах мимо окна не должен стирать набранное: dirty у AppModal как раз
  // для этого — закрыть можно крестиком или «Отменой», осознанно.
  const dirty = (Object.keys(form) as (keyof CounterpartyFormValues)[]).some(k => form[k] !== start[k]);

  return (
    <AppModal
      open={open}
      onClose={onClose}
      dirty={dirty}
      maxWidth={560}
      title={initial ? t("Правка контрагента", "Kontragentni tahrirlash") : t("Новый контрагент", "Yangi kontragent")}
      subtitle={initial ? initial.name : t("Поставщик, у которого закупается товар", "Mahsulot sotib olinadigan yetkazib beruvchi")}
      footer={
        <ModalFoot onCancel={onClose} label={t("Сохранить", "Saqlash")} busy={isPending} disabled={!canSave} onSubmit={() => canSave && onSave(form)} testId="counterparty-save" />
      }
    >
      <div className="doc-fields">
        <label className="field" data-wide="">
          <span>{t("Название *", "Nomi *")}</span>
          <input data-testid="counterparty-name" className="neo-input" placeholder={t("Например: Завод Ташкент", "Masalan: Toshkent zavodi")} value={form.name} onChange={e => set("name")(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("Контактное лицо", "Aloqa uchun shaxs")}</span>
          <input className="neo-input" value={form.contactName} onChange={e => set("contactName")(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("Телефон", "Telefon")}</span>
          <input className="neo-input" type="tel" placeholder="+998 90 123 45 67" value={form.phone} onChange={e => set("phone")(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("ИНН / СТИР", "INN / STIR")}</span>
          <input className="neo-input" inputMode="numeric" value={form.inn} onChange={e => set("inn")(e.target.value)} />
        </label>
        <label className="field">
          <span>{t("Адрес", "Manzil")}</span>
          <input className="neo-input" value={form.address} onChange={e => set("address")(e.target.value)} />
        </label>
        <label className="field" data-wide="">
          <span>{t("Примечания", "Izohlar")}</span>
          <textarea className="neo-input resize-none" rows={3} value={form.notes} onChange={e => set("notes")(e.target.value)} />
        </label>
      </div>
    </AppModal>
  );
}
