import { useRef, useState, useCallback } from "react";
import { notify } from "@/lib/toast";
import { Store, Camera, Loader2, X } from "lucide-react";
import { PremiumSelect } from "@/components/PremiumSelect";
import { TaxRequisitesFields } from "./TaxRequisitesFields";
import { isBadTaxId } from "@contracts/tax-requisites";

export interface ShopFormData { name: string; ownerName: string; phone: string; address: string; city: string; district: string; agentId: number | undefined; territoryId: number | undefined; notes: string; photoUrl?: string; telegramLink?: string; gpsLat?: string; gpsLng?: string; taxId?: string; vatPayer?: boolean; }
export interface AgentOption { id: number; name: string; }
export interface TerritoryOption { id: number; name: string; color?: string | null; }

export function ShopForm({ onSave, onCancel, isPending, lang, agents, territories = [] }: {
  onSave: (d: ShopFormData) => void; onCancel: () => void; isPending: boolean; lang: string; agents: AgentOption[]; territories?: TerritoryOption[];
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [d, setD] = useState({ name: "", ownerName: "", phone: "", address: "", city: "", district: "", agentId: "", territoryId: "", notes: "" });
  const [taxId, setTaxId] = useState("");
  const [vatPayer, setVatPayer] = useState(false);
  const taxError = isBadTaxId(taxId);
  const [telegramLink, setTelegramLink] = useState("");
  const [parsedGps, setParsedGps] = useState<{ lat: number; lng: number } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const parseGpsFromLink = useCallback(function parseLink(link: string): void {
    if (!link.trim()) { setParsedGps(null); return; }
    // Try to parse GPS from various URL formats
    try {
      const url = new URL(link.trim());
      // Google Maps: ?q=lat,lng
      const q = url.searchParams.get("q") || url.searchParams.get("query");
      if (q) {
        const parts = q.split(",").map(Number);
        if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1]) && Math.abs(parts[0]) <= 90 && Math.abs(parts[1]) <= 180) {
          setParsedGps({ lat: parts[0], lng: parts[1] });
          return;
        }
      }
      // Yandex Maps: ?pt=lng,lat
      const pt = url.searchParams.get("pt");
      if (pt) {
        const parts = pt.split(",").map(Number);
        if (parts.length >= 2 && !isNaN(parts[0]) && !isNaN(parts[1]) && Math.abs(parts[1]) <= 90 && Math.abs(parts[0]) <= 180) {
          setParsedGps({ lat: parts[1], lng: parts[0] });
          return;
        }
      }
      // Telegram share: ?url=<encoded>
      const innerUrl = url.searchParams.get("url");
      if (innerUrl) {
        parseLink(decodeURIComponent(innerUrl));
        return;
      }
      // Google Maps @lat,lng in path
      const atMatch = link.match(/@(-?\d+\.?\d*),(-?\d+\.?\d*)/);
      if (atMatch) {
        const lat = parseFloat(atMatch[1]);
        const lng = parseFloat(atMatch[2]);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          setParsedGps({ lat, lng });
          return;
        }
      }
    } catch {
      // Not a valid URL — try regex
      const fallback = link.match(/(-?\d+\.\d{4,})\s*[,;]\s*(-?\d+\.\d{4,})/);
      if (fallback) {
        const lat = parseFloat(fallback[1]);
        const lng = parseFloat(fallback[2]);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          setParsedGps({ lat, lng });
          return;
        }
      }
    }
    setParsedGps(null);
  }, []);
  const handlePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 2 * 1024 * 1024) { notify.error(t("Макс. 2 МБ", "Maks. 2 MB")); return; }
    const r = new FileReader(); r.onload = () => setPhoto(r.result as string); r.readAsDataURL(file);
  };
  const field = (key: "name" | "ownerName" | "phone" | "city" | "district" | "address", label: string, wide?: boolean) => (
    <label className="field" data-half={wide || undefined}>
      <span>{label}</span>
      <input className="neo-input" inputMode={key === "phone" ? "tel" : undefined} value={d[key]} onChange={e => setD({ ...d, [key]: e.target.value })} />
    </label>
  );
  const photoLabel = t("Фото магазина", "Do'kon rasmi");

  return (
    <section className="section-card">
      <div className="section-card-head">
        <div className="card-title"><h2>{t("Новый магазин", "Yangi do'kon")}</h2></div>
        <button type="button" onClick={onCancel} className="sheet-remove" aria-label={t("Закрыть", "Yopish")}><X size={18} /></button>
      </div>
      <div className="section-card-body photo-form">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handlePhoto} />
        <button type="button" className="shop-hero-photo" data-edit="" aria-label={photoLabel} title={photoLabel} onClick={() => fileRef.current?.click()}>
          <span>{photo ? <img src={photo} alt="" className="w-full h-full object-cover" /> : <Store size={34} style={{ color: "var(--color-primary-text)" }} />}</span>
          <i><Camera size={14} /></i>
        </button>
        <div className="doc-fields">
          {field("name", t("Название *", "Nomi *"), true)}
          {field("ownerName", t("Владелец", "Egasi"))}
          {field("phone", t("Телефон", "Telefon"))}
          {field("city", t("Город", "Shahar"))}
          {field("district", t("Район", "Tuman"))}
          {field("address", t("Адрес", "Manzil"), true)}
          <label className="field" data-half="">
            <span>{t("Telegram ссылка (для GPS)", "Telegram havolasi (GPS uchun)")}</span>
            <input className="neo-input" value={telegramLink} onChange={e => { setTelegramLink(e.target.value); parseGpsFromLink(e.target.value); }} />
            {parsedGps && <small style={{ color: "var(--color-success-text)" }}>{t("Точка", "Nuqta")}: {parsedGps.lat.toFixed(4)}, {parsedGps.lng.toFixed(4)}</small>}
          </label>
          {agents.length > 0 && (
            <label className="field"><span>{t("Агент", "Agent")}</span>
              <PremiumSelect value={d.agentId} onChange={v => setD({ ...d, agentId: v })}
                options={[{ value: "", label: t("— Агент —", "— Agent —") }, ...(agents ?? []).map((a: AgentOption) => ({ value: String(a.id), label: String(a.name) }))]}
                width="100%" />
            </label>
          )}
          {territories.length > 0 && (
            <label className="field"><span>{t("Территория", "Territoriya")}</span>
              <PremiumSelect value={d.territoryId} onChange={v => setD({ ...d, territoryId: v })}
                options={[{ value: "", label: t("— Территория —", "— Territoriya —") }, ...territories.map((ter: TerritoryOption) => ({ value: String(ter.id), label: ter.name }))]}
                width="100%" />
            </label>
          )}
          <TaxRequisitesFields lang={lang} taxId={taxId} vatPayer={vatPayer} onTaxId={setTaxId} onVatPayer={setVatPayer} />
          <label className="field" data-wide=""><span>{t("Заметки", "Izoh")}</span>
            <textarea className="neo-input resize-none" rows={2} value={d.notes} onChange={e => setD({ ...d, notes: e.target.value })} />
          </label>
          <div className="form-actions">
            <button type="button" onClick={() => d.name && !taxError && onSave({ ...d, agentId: d.agentId ? Number(d.agentId) : undefined, territoryId: d.territoryId ? Number(d.territoryId) : undefined, photoUrl: photo ?? undefined, telegramLink: telegramLink || undefined, gpsLat: parsedGps ? String(parsedGps.lat) : undefined, gpsLng: parsedGps ? String(parsedGps.lng) : undefined, taxId: taxId.trim() || undefined, vatPayer: vatPayer || undefined } as ShopFormData)}
              disabled={isPending || !d.name.trim() || Boolean(taxError)} className="neo-btn-primary">
              {isPending && <Loader2 size={14} className="animate-spin" />}{t("Сохранить", "Saqlash")}
            </button>
            <button type="button" onClick={onCancel} className="neo-btn">{t("Отмена", "Bekor qilish")}</button>
          </div>
        </div>
      </div>
    </section>
  );
}
