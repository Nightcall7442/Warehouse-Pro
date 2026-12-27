import { Check, Plus, Search, Store } from "lucide-react";
import { useTranslate } from "@/i18n";
import { SHOP_PICK_LIMIT, type PickedShop } from "@/hooks/useShopSearch";
import { SectionNotice } from "@/components/SectionNotice";

/** Поиск над списком: значок внутри поля, поле — на всю ширину. */
export function PickSearch({ value, onChange, placeholder, onEnter, testId, hotkey }: {
  value: string; onChange: (value: string) => void; placeholder: string; onEnter?: () => void; testId?: string;
  /** Главный поиск страницы: сюда ведёт клавиша «/». */
  hotkey?: boolean;
}) {
  return (
    <label className="pick-search">
      <Search size={17} aria-hidden />
      <input
        className="neo-input" placeholder={placeholder} value={value} data-testid={testId} data-hotkey-search={hotkey ? "" : undefined}
        onChange={e => onChange(e.target.value)}
        onKeyDown={onEnter && (e => { if (e.key === "Enter" && value.trim()) { e.preventDefault(); onEnter(); } })}
      />
    </label>
  );
}

/** Ответа ещё нет, его не будет или в нём пусто — это три разные новости. */
type Answer = { waiting?: boolean; onRetry?: () => void };
const Nothing = ({ waiting, onRetry }: Answer) => {
  const t = useTranslate();
  if (onRetry) return <SectionNotice kind="error" message={t("Не загрузилось — нет связи с сервером", "Yuklanmadi — server bilan aloqa yo'q")} onRetry={onRetry} />;
  return <p className="pick-empty">{waiting ? t("Загружаем…", "Yuklanmoqda…") : t("Ничего не найдено", "Hech narsa topilmadi")}</p>;
};

/** Магазин заказа: список с сервера, выбранный закреплён и отмечен. */
export function QuickShopPick({ shops, more, picked, onPick, ...answer }: Answer & {
  shops: PickedShop[]; more: boolean; picked: number | undefined; onPick: (shop: PickedShop) => void;
}) {
  const t = useTranslate();
  return (
    <div className="pick-box" data-h="short">
      {shops.map(s => (
        <button type="button" key={s.id} className="pick-row" aria-pressed={picked === s.id} onClick={() => onPick(s)}>
          <Store size={17} aria-hidden />
          <span>
            <b>{s.name}</b>
            <small>{[s.ownerName, s.district, s.city].filter(Boolean).join(" · ") || "—"}</small>
          </span>
          {/* Долг виден до выбора: с должником разговор другой, и узнавать это
              после оформления — поздно. */}
          {Number(s.debt) > 0 && <strong>{t("долг", "qarz")} {Number(s.debt).toLocaleString("ru")}</strong>}
          {picked === s.id && <i data-on><Check size={16} /></i>}
        </button>
      ))}
      {(shops.length === 0 || answer.onRetry) && <Nothing {...answer} />}
      {more && (
        <p className="pick-empty" data-more>
          {t(`Показаны первые ${SHOP_PICK_LIMIT} — уточните поиск`, `Dastlabki ${SHOP_PICK_LIMIT} tasi ko'rsatildi — qidiruvni aniqlashtiring`)}
        </p>
      )}
    </div>
  );
}

/**
 * Товары: нажатие кладёт одну штуку в корзину.
 *
 * Свободный остаток — в строке, и при нуле она глухая. Каталог давно отдаёт
 * available, а окно его не показывало: оператор клал в корзину то, чего нет, и
 * узнавал об этом отказом сервера уже после разговора с магазином.
 */
export function QuickProductPick<P extends { id: number; name: string; code: string; unitPrice: string; available?: string | number | null }>({ products, inCart, priceOf, currency, onAdd, ...answer }: Answer & {
  products: P[];
  /** Сколько уже в корзине: на телефоне она ниже списка, и без числа нажатие выглядит пустым. */
  inCart: (productId: number) => number;
  /** В корзине — цена строки (по ступени), как справа; иначе — цена одной штуки. */
  priceOf: (product: P) => number;
  currency: string;
  onAdd: (product: P) => void;
}) {
  const t = useTranslate();
  return (
    <div className="pick-box">
      {products.map(p => {
        const free = Number(p.available ?? 0);
        const taken = inCart(p.id);
        return (
          <button type="button" key={p.id} className="pick-row" disabled={free <= 0} onClick={() => onAdd(p)}>
            <span>
              <b>{p.name}</b>
              <small>
                {p.code} · {priceOf(p).toLocaleString("ru")} {currency} · <em data-tone={free <= 0 ? "danger" : undefined}>{t("свободно", "bo'sh")} {free}</em>
              </small>
            </span>
            {taken > 0 ? <i data-on data-count>{taken}</i> : <i><Plus size={16} /></i>}
          </button>
        );
      })}
      {products.length === 0 && <Nothing {...answer} />}
    </div>
  );
}
