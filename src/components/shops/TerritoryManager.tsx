import { useState } from "react";
import { Layers, Loader2, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { useConfirm } from "@/components/ConfirmDialog";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { TerritoryForm } from "./TerritoryForm";
import { TerritoryFromShops } from "./TerritoryFromShops";

/**
 * Территории: список, новая, правка, удаление, сборка из магазинов.
 *
 * Правка открывается своим окном. Раньше поля раскрывались прямо в строке
 * списка — с кнопками в 18 точек и координатами в `type="number"`, где запятая
 * стирала набранное, — а половина цветов при правке пропадала из выбора.
 *
 * Менять территории вправе директор и супервайзер (territory.create и соседи —
 * supervisorQuery). Оператор открывает то же окно, чтобы увидеть, как поделены
 * магазины: раньше он видел и все кнопки, а каждая отвечала отказом.
 */
export function TerritoryManager({ onClose, canManage }: { onClose: () => void; canManage: boolean }) {
  const t = useTranslate();
  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();
  const list = trpc.territory.list.useQuery();
  const territories = list.data ?? [];
  const [form, setForm] = useState<"new" | number | null>(null);
  const [fromShops, setFromShops] = useState(false);
  const editing = typeof form === "number" ? territories.find(x => x.id === form) : null;

  const refresh = () => {
    utils.territory.list.invalidate();
    utils.shop.territories.invalidate();
    // Магазины переезжают вместе с территорией — их список тоже устарел.
    utils.shop.list.invalidate();
  };
  const onError = (e: unknown) => { notify.error(errorText(e)); };

  const create = trpc.territory.create.useMutation({ onSuccess: () => { refresh(); setForm(null); notify.success(t("Территория создана", "Territoriya yaratildi")); }, onError });
  const update = trpc.territory.update.useMutation({ onSuccess: () => { refresh(); setForm(null); notify.success(t("Территория обновлена", "Territoriya yangilandi")); }, onError });
  const remove = trpc.territory.delete.useMutation({ onSuccess: () => { refresh(); notify.success(t("Территория удалена", "Territoriya o'chirildi")); }, onError });

  /*
    «Назначено 0 из 0» не отвечало, почему ничего не случилось: центра нет ни у
    одной территории, магазины уже разложены или просто далеко — а делать в
    каждом случае надо разное.
  */
  const autoAssign = trpc.territory.autoAssign.useMutation({
    onSuccess: (r) => {
      refresh();
      if (r.assigned > 0) notify.success(t(`Разложено магазинов: ${r.assigned} из ${r.total}`, `Do'konlar taqsimlandi: ${r.total} tadan ${r.assigned} ta`));
      else if (!territories.some(x => x.centerLat && x.centerLng)) notify.error(t("Ни у одной территории нет центра на карте — укажите его в правке", "Hech bir territoriyaning xaritada markazi yo'q — tahrirlashda kiriting"));
      else if (r.total === 0) notify.success(t("Все магазины с точкой на карте уже в территориях", "Xaritada nuqtasi bor barcha do'konlar territoriyalarda"));
      else notify.error(t(`Магазинов без территории: ${r.total}, но ни один не попал в радиус`, `Territoriyasiz do'konlar: ${r.total}, lekin hech biri radiusga tushmadi`));
    },
    onError,
  });

  const askRemove = async (x: { id: number; name: string; shopCount: number }) => {
    const ok = await confirm({
      title: t("Удалить территорию?", "Territoriya o'chirilsinmi?"),
      message: Number(x.shopCount) > 0
        ? t(`«${x.name}». Магазины останутся, но без территории: ${x.shopCount}.`, `«${x.name}». Do'konlar qoladi, lekin territoriyasiz: ${x.shopCount} ta.`)
        : `«${x.name}»`,
      confirmText: t("Удалить", "O'chirish"), danger: true,
    });
    if (ok) remove.mutate({ id: x.id });
  };

  return (
    <AppModal open onClose={onClose} maxWidth={600} title={t("Территории", "Territoriyalar")}
      subtitle={t("Кто за какой район отвечает: по ним делят магазины и планы", "Kim qaysi hududga javobgar: do'konlar va rejalar shu bo'yicha bo'linadi")}
    >
      {canManage && <div className="terr-acts">
        <button type="button" className="neo-btn-primary" onClick={() => setForm("new")} data-testid="territory-new"><Plus size={17} />{t("Новая территория", "Yangi territoriya")}</button>
        <button type="button" className="neo-btn" onClick={() => setFromShops(true)} data-testid="territory-collect"><Layers size={16} />{t("Из магазинов", "Do'konlardan")}</button>
        <button type="button" className="neo-btn" onClick={() => autoAssign.mutate()} disabled={autoAssign.isPending || territories.length === 0} data-testid="territory-auto">
          {autoAssign.isPending ? <Loader2 size={16} className="animate-spin" /> : <MapPin size={16} />}{t("Разложить по карте", "Xarita bo'yicha")}
        </button>
      </div>}

      {list.isError ? <SectionNotice kind="error" message={errorText(list.error)} onRetry={() => list.refetch()} />
        : list.isLoading ? <p className="pick-empty">{t("Загружаю…", "Yuklanmoqda…")}</p>
        : territories.length === 0 ? (
          <p className="pick-empty" data-tall="">
            <MapPin size={26} aria-hidden />
            <b>{t("Территорий пока нет", "Hozircha territoriyalar yo'q")}</b>
            {canManage
              ? t("Заведите первую или соберите сразу все по городам из карточек магазинов.", "Birinchisini yarating yoki do'kon kartochkalaridagi shaharlar bo'yicha hammasini yig'ing.")
              : t("Их заводит директор или супервайзер.", "Ularni direktor yoki supervayzer yaratadi.")}
          </p>
        ) : (
          <div className="count-list">
            {territories.map(x => (
              <div key={x.id} className="line-row terr-row" data-testid={`territory-${x.id}`}>
                <i className="terr-dot" style={{ background: x.color || "var(--color-primary)" }} aria-hidden />
                <span>
                  <b>{x.name}</b>
                  <small>
                    {Number(x.shopCount) > 0 ? t(`${x.shopCount} ${plural(Number(x.shopCount), "магазин", "магазина", "магазинов")}`, `${x.shopCount} ta do'kon`) : t("магазинов нет", "do'kon yo'q")}
                    {" · "}
                    {x.centerLat && x.centerLng ? t(`радиус ${formatQty(x.radiusKm ?? 10)} км`, `radius ${formatQty(x.radiusKm ?? 10)} km`) : t("без центра на карте", "xaritada markazi yo'q")}
                  </small>
                </span>
                {canManage && <><button type="button" className="sheet-remove" onClick={() => setForm(x.id)} aria-label={`${t("Изменить", "O'zgartirish")} ${x.name}`}><Pencil size={17} /></button>
                <button type="button" className="sheet-remove" onClick={() => askRemove(x)} disabled={remove.isPending} aria-label={`${t("Удалить", "O'chirish")} ${x.name}`}><Trash2 size={17} /></button></>}
              </div>
            ))}
          </div>
        )}

      {!canManage && territories.length > 0 && (
        <p className="modal-note">{t("Меняют территории директор и супервайзер.", "Territoriyalarni direktor va supervayzer o'zgartiradi.")}</p>
      )}

      {form === "new" && (
        <TerritoryForm isPending={create.isPending} onClose={() => setForm(null)}
          onSave={v => create.mutate({ name: v.name, color: v.color, centerLat: v.centerLat ?? undefined, centerLng: v.centerLng ?? undefined, radiusKm: v.radiusKm })} />
      )}
      {editing && <TerritoryForm key={editing.id} territory={editing} isPending={update.isPending} onClose={() => setForm(null)} onSave={v => update.mutate({ id: editing.id, ...v })} />}
      {fromShops && <TerritoryFromShops onClose={() => setFromShops(false)} />}
      {dialog}
    </AppModal>
  );
}
