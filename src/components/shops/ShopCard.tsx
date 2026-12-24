import { memo, useRef } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { compressImage } from "@/lib/compress-image";
import { MapPin, Phone, Camera, Loader2, AlertCircle, CheckSquare, Square, User } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { canOperate } from "@/lib/permissions";
import { useTranslate } from "@/i18n";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { ShopAvatar } from "./ShopAvatar";
import { ShopLightDot } from "./ShopLight";
import type { ShopLight } from "@contracts/shop-light";
import { errorText } from "@/lib/error-text";

export interface ShopCardData { id: number; name: string; ownerName: string | null; phone: string | null; city: string | null; district: string | null; status: string; debt: string | null; photoUrl: string | null; agentName: string | null; }

/**
 * Фото точки. Меняет его тот, кто ведёт магазины.
 *
 * shop.uploadPhoto — operatorQuery, а карточка встречается в общем списке:
 * супервайзер нажимал на фото, выбирал файл и получал отказ уже после
 * загрузки. Роль спрашиваем прямо здесь: компонент один, а мест, откуда его
 * рисуют, будет больше.
 */
export function ShopPhoto({ shopId, shopName = "", photoUrl, size = "md" }: { shopId: number; shopName?: string; photoUrl?: string | null; size?: "sm" | "md" | "lg" }) {
  const t = useTranslate();
  const { user } = useAuth();
  const canEdit = canOperate(user?.role);
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const upload = trpc.shop.uploadPhoto.useMutation({
    onSuccess: () => { utils.shop.list.invalidate(); utils.shop.getById.invalidate({ id: shopId }); notify.success(t("Фото обновлено", "Rasm yangilandi")); },
    onError: (e) => notify.error(errorText(e)),
  });
  /*
    Плашка крупнее прежней: в списке она была 80 точек и терялась рядом с
    названием в шестнадцать пунктов. Фотография точки — то, по чему её узнают
    в поле, и разглядывать её должно быть можно.
  */
  const px = size === "sm" ? 52 : size === "lg" ? 96 : 72;
  const iconSize = Math.round(px * 0.34);
  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 10 * 1024 * 1024) { notify.error(t("Макс. 10 МБ", "Maks. 10 MB")); return; }
    try {
      const compressed = await compressImage(file);
      upload.mutate({ shopId, dataUrl: compressed });
    } catch { notify.error(t("Ошибка обработки изображения", "Rasmni qayta ishlashda xatolik")); }
    e.target.value = "";
  };
  return (
    <div className="relative group" onClick={e => e.stopPropagation()}>
      <div
        className={`overflow-hidden flex items-center justify-center flex-shrink-0 ${canEdit ? "cursor-pointer" : ""}`}
        style={{
          width: `${px}px`, height: `${px}px`,
          borderRadius: `${Math.round(px * 0.28)}px`,
          // Приподнята тенью, а не обведена рамкой: обводка в один пиксель —
          // приём из другого языка, и на тёмной теме она светлая полоса.
          boxShadow: "var(--shadow-sm)",
          background: "var(--color-surface-light)",
        }}
        onClick={canEdit ? () => fileRef.current?.click() : undefined}
      >
        {upload.isPending
          ? <Loader2 size={iconSize} className="animate-spin" style={{ color: "var(--color-primary-text)" }} />
          : <PhotoOrIcon
              src={photoUrl}
              className="w-full h-full object-cover"
              fallback={<ShopAvatar id={shopId} name={shopName} size={px} />}
            />}
        {canEdit && (
          <div
            className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
            style={{ borderRadius: `${Math.round(px * 0.28)}px`, background: "rgba(0,0,0,0.34)" }}
          >
            <Camera size={iconSize} color="#fff" />
          </div>
        )}
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
    </div>
  );
}

/**
 * Строка магазина — та же, что строка товара (products/ProductCard): фото, КТО,
 * ИТОГ. Справа стоит только то, что РАЗЛИЧАЕТСЯ между строками: «Актив» у всех
 * одинаков и молчит, «Неактив» говорит. Стрелки нет: нажимается вся строка, и
 * она уже отзывается подъёмом.
 */
export const ShopCard = memo(function ShopCard({ s, onClick, selected, onToggleSelect, lang, fmt, light }: {
  s: ShopCardData; onClick: () => void; selected?: boolean; onToggleSelect?: () => void;
  lang: string; fmt: (v: number | string | null | undefined, opts?: { decimals?: number }) => string;
  /** Светофор магазина (shop.lights) — значок перед названием; нет — нет значка. */
  light?: ShopLight;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const place = [s.city, s.district].filter(Boolean).join(", ");
  return (
    <div className="neo-card wide-row" data-testid="shop-row" data-selected={selected || undefined} role="link" tabIndex={0} onClick={onClick}
      onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) onClick(); }}>
      {onToggleSelect && (
        <button type="button" className="wide-row-check" role="checkbox" aria-checked={!!selected} aria-label={`${t("Выбрать", "Tanlash")}: ${s.name}`} onClick={e => { e.stopPropagation(); onToggleSelect(); }}>
          {selected ? <CheckSquare size={20} color="var(--color-primary-text)" /> : <Square size={20} />}
        </button>
      )}
      <ShopPhoto shopId={s.id} shopName={s.name} photoUrl={s.photoUrl} size="lg" />
      <div className="wide-row-main">
        <b><ShopLightDot light={light} />{s.name}</b>
        {s.ownerName && <small>{s.ownerName}</small>}
        <div className="wide-row-facts">
          {place && <span><MapPin size={12} />{place}</span>}
          {s.phone && <span><Phone size={12} />{s.phone}</span>}
        </div>
      </div>
      <div className="wide-row-sum">
        {Number(s.debt ?? 0) > 0 && <span className="wide-row-alert"><AlertCircle size={13} />{fmt(s.debt, { decimals: 0 })}</span>}
        {s.status !== "active" && <span className="state-pill">{t("Неактив", "Noaktiv")}</span>}
        {/* Значок, а не смайлик: набор смайликов у каждой системы свой, и на
            части устройств «👤» приезжает квадратом. */}
        {s.agentName && <span className="wide-row-who"><User size={12} />{s.agentName}</span>}
      </div>
    </div>
  );
});
