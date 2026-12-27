import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { Warehouse, Plus, Star, Pencil } from "lucide-react";
import { errorText } from "@/lib/error-text";
import { KpiIcon } from "@/components/KpiIcon";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SectionNotice } from "@/components/SectionNotice";
import { FieldGroup, Field, FieldRow, SaveBar, SetRow, SetWait } from "./ui";

export function WarehouseSettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();

  const { data: warehouses, isLoadingError, refetch } = trpc.warehouseMulti.list.useQuery();
  // Себестоимость при приходе — правило на организацию (api/services/cost-method.ts).
  const cfg = trpc.settings.get.useQuery();
  const saveCost = trpc.settings.update.useMutation({
    onSuccess: () => { utils.settings.get.invalidate(); notify.success(t("Правило себестоимости сохранено", "Tannarx qoidasi saqlandi")); },
    onError: (e) => notify.error(errorText(e)),
  });
  const costMethod = cfg.data && (cfg.data.costMethod ?? "last");
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({ name: "", address: "", city: "" });

  const createWarehouse = trpc.warehouseMulti.create.useMutation({
    onSuccess: () => {
      utils.warehouseMulti.list.invalidate();
      setShowForm(false);
      setForm({ name: "", address: "", city: "" });
      notify.success(t("Склад добавлен", "Omborxona qo'shildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const updateWarehouse = trpc.warehouseMulti.update.useMutation({
    onSuccess: () => {
      utils.warehouseMulti.list.invalidate();
      setEditId(null);
      setForm({ name: "", address: "", city: "" });
      notify.success(t("Склад обновлён", "Omborxona yangilandi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const setDefault = trpc.warehouseMulti.setDefault.useMutation({
    onSuccess: () => {
      utils.warehouseMulti.list.invalidate();
      notify.success(t("Склад по умолчанию установлен", "Standart omborxona o'rnatildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const handleSubmit = () => {
    if (editId) {
      updateWarehouse.mutate({ id: editId, ...form });
    } else {
      createWarehouse.mutate(form);
    }
  };

  const handleEdit = (wh: { id: number; name: string; address: string | null; city: string | null }) => {
    setEditId(wh.id);
    // Both columns are nullable; the form inputs and the update mutation both want a string.
    setForm({ name: wh.name, address: wh.address ?? "", city: wh.city ?? "" });
    setShowForm(true);
  };

  const handleCancel = () => {
    setShowForm(false);
    setEditId(null);
    setForm({ name: "", address: "", city: "" });
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={() => void refetch()} />;
  if (!warehouses) return <SetWait rows={4} />;

  return (
    <div>
      {/* Себестоимость при приходе: последняя закупка или средняя по остатку */}
      <FieldGroup first title={t("Себестоимость при приходе", "Kirimda tannarx")}
        note={t("Что писать в карточку товара, когда товар пришёл по другой цене.", "Kirim boshqa narxda kelganda tovar kartochkasiga nima yozish.")}>
        {/* Правило не пришло — не отмечено ни одно: «последняя закупка» при сбое выдавала бы себя за выбор организации. */}
        {cfg.isLoadingError && <SectionNotice kind="error" message={errorText(cfg.error)} onRetry={() => void cfg.refetch()} />}
        <div className="set-choice" data-testid="cost-method">
          {([
            ["last", t("Последняя закупка", "Oxirgi xarid"), t("Пришло по 60 000 — в карточке 60 000. Как было всегда.", "60 000 dan keldi — kartochkada 60 000. Avvalgidek.")],
            ["average", t("Средняя по остатку", "Qoldiq bo'yicha o'rtacha"), t("100 шт. по 55 000 на складе и 10 шт. по 60 000 в приходе → 55 455. Считается по количеству, а не «пополам».", "Omborda 100 dona 55 000 dan va kirimda 10 dona 60 000 dan → 55 455. Miqdor bo'yicha, «yarmiga» emas.")],
          ] as const).map(([value, label, hint]) => (
            <label key={value} data-on={costMethod === value || undefined}>
              <input type="radio" name="costMethod" value={value} checked={costMethod === value} disabled={!cfg.data || saveCost.isPending} data-testid={`cost-method-${value}`}
                onChange={() => saveCost.mutate({ costMethod: value })} />
              <span><b>{label}</b><small>{hint}</small></span>
            </label>
          ))}
        </div>
      </FieldGroup>

      <FieldGroup title={t("Склады организации", "Tashkilot omborxonalari")}
        aside={!showForm && (
          <button type="button" onClick={() => setShowForm(true)} className="neo-btn">
            <Plus size={16} />{t("Добавить склад", "Omborxona qo'shish")}
          </button>
        )}>
        {warehouses.map(wh => (
          <SetRow key={wh.id} lead={<KpiIcon icon={Warehouse} color={wh.isDefault ? "teal" : "gray"} size={42} iconSize={19} />}
            title={wh.name} badge={wh.isDefault && <span className="state-pill" data-ok="">{t("Основной", "Asosiy")}</span>}
            note={[wh.address, wh.city].filter(Boolean).join(", ")}>
            {!wh.isDefault && (
              <button type="button" onClick={() => setDefault.mutate({ id: wh.id })} disabled={setDefault.isPending} className="row-btn"
                aria-label={t("Сделать основным складом", "Asosiy ombor qilish")} title={t("Сделать основным", "Asosiy qilish")}>
                <Star size={17} />
              </button>
            )}
            <button type="button" onClick={() => handleEdit(wh)} className="row-btn"
              aria-label={t("Редактировать склад", "Omborxonani tahrirlash")} title={t("Редактировать", "Tahrirlash")}>
              <Pencil size={17} />
            </button>
          </SetRow>
        ))}
        {warehouses.length === 0 && !showForm && <SectionNotice kind="empty" message={t("Склады не добавлены", "Omborxonalar qo'shilmagan")} />}
      </FieldGroup>

      {showForm && (
        <FieldGroup title={editId ? t("Редактировать склад", "Omborxonani tahrirlash") : t("Новый склад", "Yangi omborxona")}>
          <FieldRow>
            <Field label={t("Название", "Nomi")}>
              <input className="neo-input" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={t("Например: Основной склад", "Masalan: Asosiy omborxona")} />
            </Field>
            <Field label={t("Город", "Shahar")}>
              <input className="neo-input" value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} placeholder={t("Ташкент", "Toshkent")} />
            </Field>
            <Field label={t("Адрес", "Manzil")}>
              <input className="neo-input" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} placeholder={t("Улица, дом", "Ko'cha, uy")} />
            </Field>
          </FieldRow>
          <SaveBar onSave={handleSubmit} isPending={createWarehouse.isPending || updateWarehouse.isPending} disabled={!form.name}
            label={editId ? t("Сохранить", "Saqlash") : t("Добавить", "Qo'shish")} onCancel={handleCancel} cancelLabel={t("Отмена", "Bekor qilish")} />
        </FieldGroup>
      )}
    </div>
  );
}
