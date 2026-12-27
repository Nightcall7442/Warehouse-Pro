import { useState, useMemo } from "react";
import { useCurrency } from "@/hooks/useCurrency";
import { useShopSearch, SHOP_PICK_LIMIT } from "@/hooks/useShopSearch";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useLang } from "@/i18n";
import { plural } from "@/lib/plural";
import { Check, Search, Store, X } from "lucide-react";

interface ShopSelectorProps {
  shopId: number;
  /** Имя выбранного магазина: он показывается, даже если поиск его не вернул. */
  shopName?: string;
  onSelect: (id: number, name: string) => void;
}

/*
  Магазины — поиском на сервере (useShopSearch), одним путём для всех ролей.

  Здесь грузились 200 самых новых магазинов (агенту — все) и фильтровались
  у себя: у организации с тысячами точек основные, давние клиенты не
  находились, телефон не искался. Кнопки городов собирались из тех же 200 и
  отбирали только среди них — теперь город ищется той же строкой.
*/
export function ShopSelector({ shopId, shopName, onSelect }: ShopSelectorProps) {
  const [search, setSearch] = useState("");
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const pinned = useMemo(() => (shopId > 0 && shopName ? { id: shopId, name: shopName } : null), [shopId, shopName]);
  const { shops, isLoading, more, fromCopy, failed, retry } = useShopSearch(search, { pinned });

  return (
    <div className="order-shops">
      <label className="tool-find">
        <Search size={17} aria-hidden />
        <input className="tool-search" placeholder={t("Поиск магазинов…", "Do'kon qidirish…")} data-hotkey-search="" value={search} onChange={e => setSearch(e.target.value)} />
        {search && <button type="button" className="goods-find-x" aria-label={t("Очистить", "Tozalash")} onClick={() => setSearch("")}><X size={17} /></button>}
      </label>

      {!failed && <p className="goods-found">
        {more
          ? t(`Показаны первые ${SHOP_PICK_LIMIT} — уточните поиск: название, владелец, телефон, район, город`, `Dastlabki ${SHOP_PICK_LIMIT} tasi ko'rsatildi — qidiruvni aniqlashtiring: nomi, egasi, telefon, tuman, shahar`)
          : t(`${shops.length} ${plural(shops.length, "магазин", "магазина", "магазинов")}`, `${shops.length} ta do'kon`)}
        {fromCopy && <span data-testid="shop-step-copy"> · {t("с устройства, связи нет", "qurilmadan, aloqa yo'q")}</span>}
      </p>}

      {failed && <QueryErrorFallback onRetry={() => void retry()} />}
      {isLoading ? (
        <div className="shop-pick-grid">{[0, 1, 2, 3].map(i => <div key={i} className="shop-pick-wait animate-pulse" />)}</div>
      ) : shops.length === 0 ? !failed && (
        <div className="empty-card">
          <Store size={30} />
          <p>{t("Магазины не найдены", "Do'kon topilmadi")}</p>
          <small>{t("Попробуйте другой поиск", "Boshqa qidiruvni sinab ko'ring")}</small>
        </div>
      ) : (
        /* Список течёт в общей прокрутке страницы: своя прокрутка высотой 420
           упиралась в невидимую границу посреди экрана, и агент решал, что
           магазины кончились. */
        <div className="shop-pick-grid">
          {shops.map(shop => {
            const picked = shopId === shop.id;
            const place = [shop.ownerName, shop.district, shop.city].filter(Boolean).join(" · ");
            return (
              <button type="button" key={shop.id} className="shop-pick" aria-pressed={picked} onClick={() => onSelect(shop.id, shop.name ?? "")}>
                <i><Store size={20} /></i>
                <span>
                  <b>{shop.name}</b>
                  {place && <small>{place}</small>}
                  {/* Долг виден до выбора: с должником разговор другой. */}
                  {Number(shop.debt ?? 0) > 0 && <small data-tone="danger">{t("Долг", "Qarz")} {fmt(shop.debt)}</small>}
                </span>
                {picked && <em aria-hidden><Check size={16} /></em>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
