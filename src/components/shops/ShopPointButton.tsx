import { useState } from "react";
import { Loader2, MapPin } from "lucide-react";
import { useTranslate } from "@/i18n";

/**
 * Хуже ста метров место магазина не берём: по нему проверяют визиты, и честный
 * выглядел бы отметкой не у магазина — у каждого агента и навсегда. Тот же порог
 * в мобильном приложении (hooks/useShopPoint).
 */
export const SHOP_POINT_GOOD_M = 100;
const FIX: PositionOptions = { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 };

export interface ShopPoint { lat: string; lng: string; accuracy: number }

/**
 * Место магазина: снимают, стоя у него. Слова — те же, что в мобильном
 * приложении (components/shop/ShopPointField).
 *
 * Браузер спрашивали без уточнения, и он отвечал по вышкам: в кишлаке магазин
 * ложился на карту за километр от себя, а точность экран не показывал.
 */
export function ShopPointButton({ point, onTake }: { point: ShopPoint | null; onTake: (point: ShopPoint) => void }) {
  const t = useTranslate();
  const [looking, setLooking] = useState(false);
  const [trouble, setTrouble] = useState("");

  const take = () => {
    if (!navigator.geolocation) { setTrouble(t("Этот браузер не умеет определять место.", "Bu brauzer joylashuvni aniqlay olmaydi.")); return; }
    setLooking(true);
    setTrouble("");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLooking(false);
        const m = Math.round(coords.accuracy);
        // Прежнее место остаётся: вторая попытка хуже первой его не портит.
        if (m > SHOP_POINT_GOOD_M) setTrouble(t(`Точность ±${m} м — по такому месту магазин не найти. Выйдите на улицу и попробуйте ещё раз.`, `Aniqlik ±${m} m — bunday joydan do'konni topib bo'lmaydi. Ko'chaga chiqib, qayta urinib ko'ring.`));
        else onTake({ lat: coords.latitude.toFixed(8), lng: coords.longitude.toFixed(8), accuracy: m });
      },
      e => {
        setLooking(false);
        setTrouble(e.code === e.PERMISSION_DENIED
          ? t("Браузеру не разрешено знать, где вы. Разрешите в его настройках.", "Brauzerga qayerdaligingizni bilish ruxsat etilmagan. Uning sozlamalarida ruxsat bering.")
          : t("Место не нашлось: под крышей телефон не видит спутники. Выйдите наружу и попробуйте ещё раз.", "Joy topilmadi: tom ostida telefon sun'iy yo'ldoshlarni ko'rmaydi. Tashqariga chiqib, qayta urinib ko'ring."));
      },
      FIX,
    );
  };

  return (
    <div className="field" data-wide="">
      <span>{t("Место на карте", "Xaritadagi joyi")}</span>
      <button type="button" onClick={take} disabled={looking} className="row-btn row-btn-tall w-full">
        {looking ? <Loader2 size={16} className="animate-spin" /> : <MapPin size={16} className={point ? "text-success" : ""} />}
        {looking ? t("Ищем место — до двадцати секунд", "Joy qidirilmoqda — yigirma soniyagacha")
          : point ? t(`Место найдено, точность ±${point.accuracy} м`, `Joy topildi, aniqlik ±${point.accuracy} m`)
          : t("Определить местоположение", "Joylashuvni aniqlash")}
      </button>
      {trouble ? <small role="alert" data-tone="danger">{trouble}</small>
        : <small>{point ? t("Сохранится вместе с карточкой", "Kartochka bilan birga saqlanadi")
          : t("Нажмите, стоя у магазина: по этому месту прокладывают путь и проверяют визиты", "Do'kon oldida turib bosing: shu joy bo'yicha yo'l topiladi va tashriflar tekshiriladi")}</small>}
    </div>
  );
}
