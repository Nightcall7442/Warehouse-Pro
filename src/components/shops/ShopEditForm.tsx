import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { isBadTaxId } from "@contracts/tax-requisites";
import { parseLocationFromUrl } from "@contracts/parse-location";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SumInput } from "@/components/ui/SumInput";
import { TaxRequisitesFields } from "./TaxRequisitesFields";

type Shop = { id: number; gpsLat?: string | null; gpsLng?: string | null; taxId?: string | null; vatPayer?: boolean | null };

/*
  Подпись стоит над полем, а не внутри него: в заполненном поле подсказка
  исчезает, и «15» рядом с «0» — это то ли отсрочка, то ли лимит.
*/
const FIELDS: { key: string; ru: string; uz: string; hintRu?: string; hintUz?: string; wide?: boolean; numeric?: boolean }[] = [
  { key: "name",      ru: "Название",  uz: "Nomi", wide: true },
  { key: "ownerName", ru: "Владелец",  uz: "Egasi" },
  { key: "phone",     ru: "Телефон",   uz: "Telefon" },
  { key: "city",      ru: "Город",     uz: "Shahar" },
  { key: "district",  ru: "Район",     uz: "Tuman" },
  { key: "address",   ru: "Адрес",     uz: "Manzil", wide: true },
  // Пусто — без лимита: заказ «в долг» сверх лимита отказывается у прилавка.
  { key: "creditLimit", ru: "Кредитный лимит", uz: "Kredit limiti", hintRu: "Пусто — без лимита", hintUz: "Bo'sh — limitsiz", numeric: true },
  // Своя отсрочка: крупной сети — 30 дней, ларьку — 7. Пусто — как в
  // настройках организации; по ней долг становится просрочкой.
  { key: "paymentGraceDays", ru: "Отсрочка оплаты, дней", uz: "To'lov muddati, kun", hintRu: "Пусто — как у организации", hintUz: "Bo'sh — tashkilotdagidek", numeric: true },
];

/** Правка карточки магазина. Отправляется только изменённое. */
export function ShopEditForm({ shop, agents, focusGps, onDone }: {
  shop: Shop; agents: { id: number; name: string }[];
  /** «Указать координаты» с карты продаж: сразу в поле координат. */
  focusGps?: boolean;
  onDone: () => void;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const [editData, setEditData] = useState<Record<string, unknown>>({});
  const [gpsText, setGpsText] = useState<string | null>(null);
  const updateShop = trpc.shop.update.useMutation({
    // Весь раздел: новое имя и лимит нужны и списку, к которому сейчас вернутся.
    onSuccess: () => { void utils.shop.invalidate(); onDone(); notify.success(t("Магазин обновлён", "Do'kon yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });
  const known = shop as Record<string, unknown>;
  const put = (patch: Record<string, unknown>) => setEditData(d => ({ ...d, ...patch }));
  const gpsBad = gpsText != null && gpsText.trim() !== "" && !editData.gpsLat;

  return (
    <section className="section-card">
      <div className="section-card-head"><div className="card-title"><h2>{t("Данные магазина", "Do'kon ma'lumotlari")}</h2></div></div>
      <div className="section-card-body doc-fields">
        {FIELDS.map(f => (
          <label key={f.key} className="field" data-half={f.wide || undefined}>
            <span>{lang === "uz" ? f.uz : f.ru}</span>
            {f.key === "creditLimit"
              ? <SumInput className="neo-input" value={String(editData.creditLimit ?? known.creditLimit ?? "")} onValueChange={v => put({ creditLimit: v })} />
              : <input className="neo-input" inputMode={f.numeric ? "numeric" : f.key === "phone" ? "tel" : undefined}
                  defaultValue={known[f.key] as string ?? ""} onChange={e => put({ [f.key]: e.target.value })} />}
            {f.hintRu && <small>{lang === "uz" ? f.hintUz : f.hintRu}</small>}
          </label>
        ))}
        {/*
          Координаты — точкой «41.55, 60.63» или ссылкой на карту (Яндекс,
          Google, Telegram). Без них магазина нет на карте продаж, и
          поставить их, кроме как при создании, было негде.
        */}
        <label className="field" data-half="">
          <span>{t("Координаты", "Koordinatalar")}</span>
          <input className="neo-input" data-testid="shop-gps-input"
            placeholder={t("41.5530, 60.6318 или ссылка на карту", "41.5530, 60.6318 yoki xarita havolasi")}
            defaultValue={shop.gpsLat && shop.gpsLng ? `${Number(shop.gpsLat)}, ${Number(shop.gpsLng)}` : ""}
            autoFocus={focusGps}
            onChange={e => {
              const raw = e.target.value;
              setGpsText(raw);
              const at = parseLocationFromUrl(raw);
              setEditData(d => {
                const rest = { ...d };
                delete rest.gpsLat;
                delete rest.gpsLng;
                return at ? { ...rest, gpsLat: at.lat.toFixed(8), gpsLng: at.lng.toFixed(8) } : rest;
              });
            }} />
          {gpsText != null && gpsText.trim() !== "" && (
            <small style={{ color: editData.gpsLat ? "var(--color-success-text)" : "var(--color-danger-text)" }}>
              {editData.gpsLat
                ? t(`Точка: ${Number(editData.gpsLat).toFixed(5)}, ${Number(editData.gpsLng).toFixed(5)}`, `Nuqta: ${Number(editData.gpsLat).toFixed(5)}, ${Number(editData.gpsLng).toFixed(5)}`)
                : t("Не похоже на координаты — нужна точка «широта, долгота» или ссылка на карту", "Koordinataga o'xshamaydi — «kenglik, uzunlik» yoki xarita havolasi kerak")}
            </small>
          )}
        </label>
        <TaxRequisitesFields lang={lang}
          taxId={String(editData.taxId ?? shop.taxId ?? "")}
          vatPayer={Boolean(editData.vatPayer ?? shop.vatPayer)}
          onTaxId={v => put({ taxId: v })}
          onVatPayer={v => put({ vatPayer: v })} />
        {agents.length > 0 && (
          <label className="field" data-row="">
            <span>{t("Агент", "Agent")}</span>
            <PremiumSelect
              value={String(editData.agentId !== undefined ? editData.agentId ?? "" : known.agentId ?? "")}
              onChange={v => put({ agentId: v ? Number(v) : null })}
              options={[{ value: "", label: t("Без агента", "Agentsiz") }, ...agents.map(a => ({ value: String(a.id), label: a.name }))]}
              width="100%"
            />
          </label>
        )}
        <div className="form-actions">
          <button type="button" onClick={() => updateShop.mutate({ id: shop.id, ...editData })}
            disabled={updateShop.isPending || isBadTaxId(String(editData.taxId ?? "")) || gpsBad} className="neo-btn-primary">
            {updateShop.isPending && <Loader2 size={14} className="animate-spin" />}{t("Сохранить", "Saqlash")}
          </button>
          <button type="button" onClick={onDone} className="neo-btn">{t("Отмена", "Bekor")}</button>
        </div>
      </div>
    </section>
  );
}
