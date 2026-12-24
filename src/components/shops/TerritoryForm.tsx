import { useState } from "react";
import { Check } from "lucide-react";
import { useTranslate } from "@/i18n";
import { AppModal } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { parseLocationFromUrl } from "@contracts/parse-location";

export interface TerritoryValues {
  name: string;
  color: string;
  /** null — центр убрали: территория остаётся, но сама магазины не собирает. */
  centerLat: number | null;
  centerLng: number | null;
  radiusKm?: number;
}
type Known = { name: string; color?: string | null; centerLat?: string | null; centerLng?: string | null; radiusKm?: string | null };

/*
  Цвет территории — ДАННЫЕ, а не оформление.

  Он уходит на сервер и ложится в territories.color — varchar(7), с проверкой
  z.string().max(7). Здесь первым цветом стояло «var(--color-primary)»:
  двадцать символов вместо семи. Его же брало и поле по умолчанию, поэтому
  создать территорию было НЕЛЬЗЯ ВООБЩЕ — ни с цветом по умолчанию, ни выбрав
  первый образец: сервер отклонял обе попытки. У арендатора Serena Trade из-за
  этого не заводилось ни одной территории.

  Подмена хекса на переменную темы верна везде, где цвет — оформление, и
  неверна там, где он значение. Отличать просто: если цвет уезжает в мутацию
  или в базу, он должен быть цветом, а не ссылкой на цвет.

  Оттенки приглушённые и из нашей палитры: территория — метка на карте, её
  работа отличаться от соседней, а не кричать.
*/
const PRESET_COLORS = [
  "#5b6d8a", // сланец, фирменный
  "#3a7ca5", // синий
  "#3a9a8a", // бирюзовый
  "#7a9a3a", // оливковый
  "#c49530", // охра
  "#c0703a", // терракота
  "#c06080", // пыльная роза
  "#7a6db5", // сливовый
];
const HEX = /^#[0-9a-f]{6}$/i;

/** Территория: новая или правка. Координаты — одной строкой, как их отдаёт карта, или ссылкой на точку. */
export function TerritoryForm({ territory, isPending, onSave, onClose }: {
  territory?: Known | null; isPending: boolean; onSave: (values: TerritoryValues) => void; onClose: () => void;
}) {
  const t = useTranslate();
  const start = territory?.centerLat && territory.centerLng ? `${Number(territory.centerLat)}, ${Number(territory.centerLng)}` : "";
  const [name, setName] = useState(territory?.name ?? "");
  // Чужой цвет (заведён до проверки) не цвет — берём первый образец, а не отдаём серверу негодное.
  const [color, setColor] = useState(territory?.color && HEX.test(territory.color) ? territory.color : PRESET_COLORS[0]);
  const [place, setPlace] = useState(start);
  const [radius, setRadius] = useState(territory?.radiusKm ? String(Number(territory.radiusKm)) : "10");

  const at = place.trim() ? parseLocationFromUrl(place) : null;
  const badPlace = place.trim() !== "" && !at;
  const km = Number(radius);
  const badRadius = !!at && !(km >= 0.1 && km <= 1000);
  const valid = name.trim() !== "" && HEX.test(color) && !badPlace && !badRadius;

  return (
    <AppModal open onClose={onClose} maxWidth={480}
      dirty={name !== (territory?.name ?? "") || place !== start}
      title={territory ? t("Правка территории", "Territoriyani tahrirlash") : t("Новая территория", "Yangi territoriya")}
      subtitle={territory?.name ?? t("Район, за который отвечает агент", "Agent javob beradigan hudud")}
      footer={<ModalFoot onCancel={onClose} label={territory ? t("Сохранить", "Saqlash") : t("Создать", "Yaratish")} busy={isPending} disabled={!valid} testId="territory-save"
        onSubmit={() => valid && onSave({ name: name.trim(), color, centerLat: at?.lat ?? null, centerLng: at?.lng ?? null, radiusKm: at ? km : undefined })} />}
    >
      <label className="field">
        <span>{t("Название *", "Nomi *")}</span>
        <input className="neo-input" value={name} onChange={e => setName(e.target.value)} maxLength={255} autoFocus={!territory} placeholder={t("Например: Ургенч, центр", "Masalan: Urganch, markaz")} data-testid="territory-name" />
      </label>

      <div className="field">
        <span>{t("Цвет на карте", "Xaritadagi rangi")}</span>
        <div className="swatches" role="group" aria-label={t("Цвет территории", "Territoriya rangi")}>
          {PRESET_COLORS.map((c, i) => (
            <button key={c} type="button" aria-pressed={color === c} aria-label={`${t("Цвет", "Rang")} ${i + 1}`} style={{ background: c }} onClick={() => setColor(c)}>
              {color === c && <Check size={18} strokeWidth={3} aria-hidden />}
            </button>
          ))}
        </div>
      </div>

      <div className="doc-fields" data-place="">
        <label className="field">
          <span>{t("Центр на карте", "Xaritadagi markazi")}</span>
          <input className="neo-input" value={place} onChange={e => setPlace(e.target.value)} placeholder="41.5534, 60.6207" data-testid="territory-place" />
        </label>
        <label className="field">
          <span>{t("Радиус, км", "Radius, km")}</span>
          <DecimalInput className="neo-input" value={radius} onValueChange={setRadius} disabled={!at} data-testid="territory-radius" />
        </label>
      </div>
      {badPlace || badRadius ? (
        <p className="modal-note" data-tone="danger" style={{ marginTop: 9 }}>
          {badPlace
            ? t("Не похоже на координаты — нужна точка «широта, долгота» или ссылка из карты", "Koordinataga o'xshamaydi — «kenglik, uzunlik» yoki xaritadan havola kerak")
            : t("Радиус — от 0,1 до 1000 км", "Radius — 0,1 dan 1000 km gacha")}
        </p>
      ) : (
        <p className="modal-note" style={{ marginTop: 9 }}>
          {t("Можно не заполнять. С центром магазины без территории, попавшие в радиус, встанут сюда сами. Точку вставьте из Яндекс Карт — числами или ссылкой.",
             "To'ldirish shart emas. Markaz bo'lsa, radiusga tushgan territoriyasiz do'konlar o'zi shu yerga o'tadi. Nuqtani Yandex Xaritadan raqam yoki havola qilib qo'ying.")}
        </p>
      )}
    </AppModal>
  );
}
