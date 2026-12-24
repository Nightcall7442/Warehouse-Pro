import { useState } from "react";
import { Loader2, Plus, RefreshCw, Search, Store } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { FieldGroup, SetRow } from "./ui";

/** Магазины ↔ контрагенты 1С: сначала автоматически, руками — что осталось. */
export function OneCShops() {
  const t = useTranslate();
  const utils = trpc.useUtils();
  const refresh = () => utils.onec.counterparties.unmapped.invalidate();
  const onError = (e: { message: string }) => notify.error(errorText(e));

  const unmappedQ = trpc.onec.counterparties.unmapped.useQuery(undefined, { retry: false });
  const syncCp = trpc.onec.counterparties.sync.useMutation({
    onSuccess: (r) => {
      notify.success(t(`Контрагентов в 1С: ${r.total}. Сопоставлено: ${r.matched}, осталось: ${r.unmatched}`, `1C da kontragentlar: ${r.total}. Moslandi: ${r.matched}, qoldi: ${r.unmatched}`));
      refresh();
    },
    onError,
  });
  const [pickFor, setPickFor] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const searchQ = trpc.onec.counterparties.search.useQuery({ q }, { enabled: pickFor !== null && q.trim().length > 0, retry: false });
  const mapShop = trpc.onec.counterparties.map.useMutation({ onSuccess: () => { setPickFor(null); setQ(""); refresh(); }, onError });
  const createCp = trpc.onec.counterparties.create.useMutation({
    onSuccess: () => { notify.success(t("Контрагент создан в 1С", "Kontragent 1C da yaratildi")); refresh(); },
    onError,
  });
  const data = unmappedQ.data;

  return (
    <FieldGroup title={t("Магазины ↔ контрагенты 1С", "Do'konlar ↔ 1C kontragentlari")}
      note={data
        ? t(`Связано ${data.mappedCount} из ${data.total}; без контрагента — ${data.unmapped.length}`, `Bog'langan ${data.mappedCount} / ${data.total}; kontragentsiz — ${data.unmapped.length}`)
        : unmappedQ.isError ? errorText(unmappedQ.error) : "…"}
      aside={(
        <button type="button" className="row-btn" onClick={() => syncCp.mutate()} disabled={syncCp.isPending}>
          {syncCp.isPending ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}
          {t("Сопоставить по названию и телефону", "Nom va telefon bo'yicha moslash")}
        </button>
      )}>
      {data?.unmapped.slice(0, 50).map(shop => (
        <div key={shop.id} className="set-person">
          <SetRow wide lead={<KpiIcon icon={Store} color="gray" size={42} iconSize={19} />} title={shop.name} note={[shop.phone, shop.address].filter(Boolean).join(" · ")}>
            <button type="button" className="row-btn" aria-expanded={pickFor === shop.id} onClick={() => { setPickFor(pickFor === shop.id ? null : shop.id); setQ(shop.name); }}>
              <Search size={15} />{t("Найти в 1С", "1C dan topish")}
            </button>
            <button type="button" className="row-btn" disabled={createCp.isPending} onClick={() => createCp.mutate({ shopId: shop.id })}>
              <Plus size={15} />{t("Создать в 1С", "1C da yaratish")}
            </button>
          </SetRow>
          {pickFor === shop.id && (
            <div className="set-sub">
              <input className="neo-input" value={q} onChange={e => setQ(e.target.value)} placeholder={t("Название контрагента в 1С", "1C dagi kontragent nomi")} aria-label={t("Поиск контрагента", "Kontragent qidiruvi")} />
              {searchQ.isLoading && <p className="set-hint">…</p>}
              {searchQ.data?.length === 0 && <p className="set-hint">{t("В 1С ничего не найдено", "1C da topilmadi")}</p>}
              <div className="set-found">
                {searchQ.data?.map(c => (
                  <button key={c.key} type="button" onClick={() => mapShop.mutate({ shopId: shop.id, externalId: c.key })} disabled={mapShop.isPending}>
                    <b>{c.name}</b><small>{[c.inn && `${t("ИНН", "STIR")} ${c.inn}`, c.phone].filter(Boolean).join(" · ")}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ))}
      {data && data.unmapped.length > 50 && (
        <p className="set-hint">{t(`…и ещё ${data.unmapped.length - 50}. Сначала сопоставьте автоматически.`, `…yana ${data.unmapped.length - 50}. Avval avtomatik moslang.`)}</p>
      )}
    </FieldGroup>
  );
}
