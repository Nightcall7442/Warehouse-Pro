import { useState, useMemo } from "react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useTranslate } from "@/i18n";
import { Package, Search, X, Plus, Minus, ShoppingCart, ArrowRight, WifiOff } from "lucide-react";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { formatQty } from "@/lib/format";
import { unitLabel } from "@/components/orders/types";
import { ProductTile, QtyCorner } from "@/components/orders/ProductTile";
import { PageHead } from "@/components/PageHead";
import { useConfirm } from "@/components/ConfirmDialog";
import { useLang } from "@/i18n";
import { createPortal } from "react-dom";
import { useOfflineCopy } from "@/hooks/useOfflineCopy";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { ShowMore } from "@/components/ShowMore";
import { useOverlay } from "@/lib/overlay";
import { useNavigate } from "react-router";
import { useAuth } from "@/hooks/useAuth";
import { notify } from "@/lib/toast";
import { plural } from "@/lib/plural";
import { addToCart, asLine, clearCart, useCatalogCart } from "@/lib/catalog-cart";
import { bizDateTimeText } from "@/lib/business-time";

/* ═══════════════════════════════════════════════════════════════════════════
   КАТАЛОГ АГЕНТА — то, чем он пользуется у прилавка.

   Пункт «Каталог» в нижней панели вёл на /products — админскую страницу
   товаров. Она начинается с четырёх плиток статистики («всего товаров»,
   «с категориями», «низкий остаток» и «сессия: р.1»), которые агенту не
   говорят ничего, а занимают два экрана прокрутки до первого товара.
   Дальше идёт список строк, где название сжато ценой до «Банан Э…», а
   вместо фотографии — серый значок коробки, хотя снимки есть у девяти
   товаров из десяти.

   Здесь — как в приложении: сетка карточек с фотографией во всю ширину,
   поиск, категории. Нажатие открывает карточку с крупным снимком, ценой,
   остатком и счётчиком.

   Корзина — как в мобилке v8 (25.09.2026, «PWA точно как мобайл»): кнопка
   на карточке кладёт единицу, в корзине она становится степпером, внизу
   плашка «В заказе · сумма · Оформить». «Оформить» открывает мастер заказа
   с этими товарами (lib/catalog-cart.ts). Своего создания заказа здесь нет
   намеренно: одна дорога, один набор проверок — мастер.
   ═══════════════════════════════════════════════════════════════════════════ */

type CatalogProduct = {
  id: number;
  name: string;
  code: string;
  category: string | null;
  unitPrice: string;
  available: string | null;
  unit: string | null;
  photoUrl: string | null;
  /** Цена карточки — до уценки. */
  basePrice?: string;
  /** Уценка по сроку: партию надо продать первой (services/markdown.ts). */
  markdown?: { price: string; endsOn: string } | null;
};

/** «12.10» — последний день уценки. */
const dayMonth = (day: string) => day.slice(8, 10) + "." + day.slice(5, 7);
/** Цена до уценки — только если она и правда выше нынешней. */
const priceBefore = (p: CatalogProduct) => p.markdown && p.basePrice && Number(p.basePrice) > Number(p.unitPrice) ? p.basePrice : null;

/** Карточка в сетке: снимок с кнопкой в углу, под ним — имя, цена и остаток. */
function ProductCard({ product, onOpen, inCart, onAdd, onRemove }: {
  product: CatalogProduct; onOpen: () => void; inCart: number; onAdd: () => void; onRemove: () => void;
}) {
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const tr = useTranslate();
  const stock = Number(product.available ?? 0);
  const out = stock <= 0;
  const unit = unitLabel(product.unit ?? undefined, lang);
  const left = `${formatQty(product.available)} ${unit}`;
  const was = priceBefore(product);

  return (
    <ProductTile
      testId={`catalog-card-${product.id}`} name={product.name} photoUrl={product.photoUrl} out={out} on={inCart > 0} onOpen={onOpen}
      corner={!out && (
        <QtyCorner count={inCart > 0 ? formatQty(inCart) : null} icon={ShoppingCart} addLabel={tr("В корзину", "Savatga")} onAdd={onAdd} onLess={onRemove}
          addTestId={`catalog-add-${product.id}`} stepperTestId={`catalog-stepper-${product.id}`} />
      )}
    >
      {product.code && <small>{tr("Артикул", "Artikul")}: {product.code}</small>}
      <span className="goods-price" data-sale={product.markdown ? "" : undefined}><b>{fmt(product.unitPrice)}</b>/{unit}</span>
      {was && <s data-testid={`catalog-was-${product.id}`}>{fmt(was)}</s>}
      {/* Уценка по сроку: агенту важно предложить этот товар первым. */}
      {product.markdown && !out && <span className="goods-state" data-tone="warning" data-testid={`catalog-sell-first-${product.id}`}>{tr("Продать первым", "Birinchi sotish")}</span>}
      {/* Набрали больше, чем лежит, — видно сразу: сервер отклонил бы весь заказ. */}
      {out ? <span className="goods-state" data-tone="danger">{tr("Нет в наличии", "Mavjud emas")}</span>
        : inCart > stock ? <span className="goods-state" data-tone="danger">{tr(`на складе только ${left}`, `omborda faqat ${left}`)}</span>
        : stock < 10 ? <span className="goods-state" data-tone="warning">{tr(`осталось ${left}`, `${left} qoldi`)}</span>
        : <span className="goods-state">{left}</span>}
    </ProductTile>
  );
}

/** Крупная карточка товара: на телефоне — шторкой снизу, на большом экране — окном в две колонки. */
function ProductSheet({ product, inCart, onClose, onOrder }: {
  product: CatalogProduct;
  /** Сколько этого товара уже в заказе. */
  inCart: number;
  onClose: () => void;
  onOrder: (qty: number) => void;
}) {
  useOverlay({ open: true, onClose: onClose });
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const tr = useTranslate();
  // Строка, а не число: иначе из поля нельзя стереть «1», чтобы набрать «48».
  const [text, setText] = useState("1");
  const qty = Math.max(1, Number(text) || 1);
  const stock = Number(product.available ?? 0);
  const unit = unitLabel(product.unit ?? undefined, lang);
  const was = priceBefore(product);

  return createPortal(
    <div className="goods-sheet-back" data-testid="catalog-sheet-backdrop" onClick={onClose}>
      <div className="goods-sheet" role="dialog" aria-modal="true" aria-label={product.name} data-testid="catalog-sheet" onClick={e => e.stopPropagation()}>
        <div className="goods-sheet-top">
          <i aria-hidden />
          <button type="button" aria-label={tr("Закрыть", "Yopish")} onClick={onClose}><X size={19} /></button>
        </div>

        <div className="goods-photo">
          <span className="goods-shot"><PhotoOrIcon src={product.photoUrl} lazy={false} fallback={<Package size={56} />} /></span>
        </div>

        <div className="goods-sheet-text">
          <h2>{product.name}</h2>
          {product.code && <small>{tr("Артикул", "Artikul")}: {product.code}</small>}
          <dl className="goods-facts">
            <div>
              <dt>{tr("Цена", "Narx")}</dt>
              <dd data-tone={product.markdown ? "warning" : "primary"}>{fmt(product.unitPrice)}</dd>
              {was && <s>{fmt(was)}</s>}
            </div>
            <div>
              <dt>{tr("Остаток", "Qoldiq")}</dt>
              <dd data-tone={stock > 0 ? "success" : "danger"}>{formatQty(product.available)} {unit}</dd>
              {inCart > 0 && <small>{tr(`в заказе: ${formatQty(inCart)} ${unit}`, `buyurtmada: ${formatQty(inCart)} ${unit}`)}</small>}
            </div>
          </dl>
          {product.markdown && (
            <p className="goods-note" data-tone="warning" data-testid="catalog-sheet-markdown">
              <b>{tr("Продать первым.", "Birinchi sotish.")}</b>{" "}
              {tr(`Уценка до ${dayMonth(product.markdown.endsOn)}: у партии кончается срок — предложите магазину в первую очередь.`, `${dayMonth(product.markdown.endsOn)} gacha arzonlashtirilgan: partiya muddati tugayapti — do'konga birinchi taklif qiling.`)}
            </p>
          )}
        </div>

        <div className="goods-sheet-foot">
          {/*
            Товара нет — говорим об этом здесь, а не после разговора.

            Кнопка была активна при нулевом остатке, и заказ уходил на сервер.
            Сервер его отклоняет: остаток резервируется при СОЗДАНИИ заказа, и
            при нехватке приходит отказ. То есть агент договаривался с
            владельцем магазина, обещал привезти — и только потом узнавал, что
            товара нет. Стоял он при этом уже у прилавка.

            Остаток тут — со склада по умолчанию, и заказ списывается оттуда же
            (resolveOrderWarehouse в api/services/order.ts). Число, которое
            видит агент, и число, по которому решает сервер, — одно и то же.
          */}
          {stock <= 0 ? (
            <div className="goods-note" data-tone="danger" data-testid="catalog-out-of-stock">
              <b>{tr("Товар закончился", "Mahsulot tugadi")}</b>
              <span>{tr("На складе его нет — заказ не примут", "Omborda yo'q — buyurtma qabul qilinmaydi")}</span>
            </div>
          ) : (
            <>
              <span className="stepper">
                <button type="button" aria-label={tr("Меньше", "Kamroq")} disabled={qty <= 1} onClick={() => setText(String(qty - 1))}><Minus size={19} /></button>
                <input
                  data-testid="catalog-qty" type="text" inputMode="numeric" aria-label={tr("Количество", "Miqdori")}
                  value={text} onFocus={e => e.currentTarget.select()} onBlur={() => setText(String(qty))}
                  onChange={e => setText(e.target.value.replace(/\D/g, "").slice(0, 5))}
                />
                <button type="button" aria-label={tr("Больше", "Ko'proq")} onClick={() => setText(String(qty + 1))}><Plus size={19} /></button>
              </span>
              {/* Просят больше, чем есть: заказ отклонят целиком, а не урежут. */}
              {qty > stock && (
                <p className="goods-short" data-testid="catalog-not-enough">
                  {tr(`На складе только ${formatQty(product.available)}`, `Omborda faqat ${formatQty(product.available)}`)}
                </p>
              )}
              <button type="button" className="neo-btn-primary" data-testid="catalog-order" onClick={() => onOrder(qty)} disabled={qty > stock}>
                {/* Как в мобилке: сразу видно, на сколько кладём. */}
                {tr(`В заказ · ${fmt(Number(product.unitPrice) * qty)}`, `Buyurtmaga · ${fmt(Number(product.unitPrice) * qty)}`)}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function Catalog() {
  const tr = useTranslate();
  const { lang } = useLang();
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [opened, setOpened] = useState<CatalogProduct | null>(null);
  const [sellFirst, setSellFirst] = useState(false);
  const { user } = useAuth();
  const navigate = useNavigate();
  const cart = useCatalogCart(user?.id);
  const inCart = useMemo(() => new Map(cart.lines.map(l => [l.productId, l.quantity])), [cart.lines]);
  const { fmt } = useCurrency();
  const put = (p: CatalogProduct, delta: number) => { if (user) addToCart(user.id, asLine(p), delta); };

  const { data, isLoading, isLoadingError, refetch } = trpc.product.listAll.useQuery(undefined);
  // `data ?? []` прямо в зависимостях давал бы новый пустой массив на каждый
  // рендер, и оба useMemo ниже пересчитывались бы вхолостую.
  // Без связи — отложенная копия: агент в подсобке должен видеть каталог,
  // а не пустой экран. Что копия устарела, сказано ниже прямо на экране.
  const { data: catalogData, fromCopy, savedAt } = useOfflineCopy<CatalogProduct[]>(
    "catalog",
    data as unknown as CatalogProduct[] | undefined,
  );
  const products = useMemo(() => catalogData ?? [], [catalogData]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) if (p.category) set.add(p.category);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [products]);

  /*
    «Продать первым» — товары с уценкой по сроку: директор уценил партию,
    которая иначе сгорит. Они стоят в начале списка и собраны в отдельный
    фильтр — агент предлагает их магазину первыми.
  */
  const sellFirstCount = useMemo(() => products.filter(p => p.markdown).length, [products]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter(p =>
      (!q || p.name.toLowerCase().includes(q) || (p.code ?? "").toLowerCase().includes(q)) &&
      (!category || p.category === category) &&
      (!sellFirst || p.markdown)
    );
    return sellFirstCount > 0 ? [...list.filter(p => p.markdown), ...list.filter(p => !p.markdown)] : list;
  }, [products, search, category, sellFirst, sellFirstCount]);
  // Рисуется окно, а ищется по всему каталогу: на тысячах карточек экран
  // открывался секундами, а «+» и каждая буква поиска перерисовывали их все.
  const win = useRenderWindow(filtered, `${search.trim().toLowerCase()}|${category ?? ""}|${sellFirst}`);

  /*
    Экран ошибки — только когда показывать нечего.

    Проверка стояла на одном isError, без оглядки на данные. А react-query
    при неудачном ОБНОВЛЕНИИ ставит статус «error», не трогая уже полученные
    данные: товары, цены и остатки в этот момент целиком лежат в памяти
    телефона. Агент открывал каталог, уходил в заказ, возвращался внутри
    магазина со слабой связью — и вместо сетки товаров получал красный
    треугольник. Кнопка «Повторить» повторяла тот же отказ.

    Сойтись этому легко: у клиента retry: false, staleTime 30 секунд и
    обновление при возврате на вкладку — то есть любое возвращение позже
    полуминуты запускает перезапрос, и первая же неудача выносила экран.

    Теперь неудачное обновление ничего не отнимает: агент дальше работает с
    тем, что уже загружено, ровно как в магазине без связи.
  */
  // Копия спасает и здесь: запрос не удался, но каталог с прошлого раза
  // лежит на устройстве — работать можно.
  if (isLoadingError && products.length === 0) return <QueryErrorFallback onRetry={refetch} />;

  // Крестик стоит рядом с «Оформить»: одно неточное касание стирало весь набранный заказ.
  const dropCart = async () => {
    if (!user) return;
    const ok = await confirm({
      title: tr("Очистить корзину?", "Savat tozalansinmi?"),
      message: tr(`${cart.positions} ${plural(cart.positions, "товар уйдёт", "товара уйдут", "товаров уйдут")} из заказа.`, `${cart.positions} ta tovar buyurtmadan olib tashlanadi.`),
      confirmText: tr("Очистить", "Tozalash"), danger: true,
    });
    if (ok) clearCart(user.id);
  };

  return (
    <div className="page-stack goods-page" data-cart={cart.positions > 0 || undefined}>
      <PageHead quiet title={tr("Каталог", "Katalog")} subtitle={tr("Товары, цены и остатки", "Tovarlar, narxlar va qoldiqlar")} />

      {/* Копия с устройства — говорим об этом. По остаткам агент
          разговаривает с магазином, и выдавать вчерашнее за сегодняшнее
          молча нельзя. */}
      {fromCopy && (
        <div className="notice" data-tone="warning" data-testid="catalog-offline-copy">
          <WifiOff size={16} />
          <span>
            {tr("Нет связи. Каталог с устройства", "Aloqa yo'q. Katalog qurilmadan")}
            {savedAt ? " · " + bizDateTimeText(savedAt, lang === "uz" ? "uz-Latn-UZ" : "ru-RU") : ""}
          </span>
        </div>
      )}

      {/* Поиск — первым делом, без плиток статистики над ним. */}
      <div className="goods-tools">
        <label className="tool-find">
          <Search size={17} aria-hidden />
          <input className="tool-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={tr("Название или код", "Nomi yoki kodi")} data-hotkey-search="" />
          {search && <button type="button" className="goods-find-x" aria-label={tr("Очистить", "Tozalash")} onClick={() => setSearch("")}><X size={17} /></button>}
        </label>

        {(categories.length > 1 || sellFirstCount > 0) && (
          <div className="goods-chips">
            {sellFirstCount > 0 && (
              <button type="button" className="pick-chip" data-tone="warning" data-testid="catalog-chip-sell-first" aria-pressed={sellFirst} onClick={() => setSellFirst(v => !v)}>
                {tr("Продать первым", "Birinchi sotish")} · {sellFirstCount}
              </button>
            )}
            {categories.length > 1 && [null, ...categories].map(c => (
              <button type="button" className="pick-chip" key={c ?? "*"} aria-pressed={category === c} onClick={() => setCategory(c)}>
                {c ?? tr("Все", "Barchasi")}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <p className="goods-found">{tr("Найдено", "Topildi")}: {filtered.length}</p>
        {isLoading ? (
          <div className="goods-grid" data-wide>
            {[1, 2, 3, 4].map(i => <div key={i} className="goods-wait animate-pulse" />)}
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-card">
            <Package size={30} />
            <p>{tr("Ничего не нашлось", "Hech narsa topilmadi")}</p>
            {(search || category || sellFirst) && (
              <button type="button" className="row-btn row-btn-tall row-btn-main" onClick={() => { setSearch(""); setCategory(null); setSellFirst(false); }}>
                {tr("Показать все товары", "Barcha tovarlarni ko'rsatish")}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="goods-grid" data-wide>
              {win.shown.map(p => (
                <ProductCard key={p.id} product={p} onOpen={() => setOpened(p)} inCart={inCart.get(p.id) ?? 0} onAdd={() => put(p, 1)} onRemove={() => put(p, -1)} />
              ))}
            </div>
            <ShowMore win={win} testId="catalog-show-more" />
          </>
        )}
      </div>

      {opened && (
        <ProductSheet
          product={opened}
          inCart={inCart.get(opened.id) ?? 0}
          onClose={() => setOpened(null)}
          onOrder={(qty) => {
            put(opened, qty);
            notify.success(tr("Добавлено в заказ", "Buyurtmaga qo'shildi"));
            setOpened(null);
          }}
        />
      )}

      {/* Плашка корзины — над нижней панелью телефона: что набрано и одна
          дорога — оформить. На большом экране панели нет, плашка у края. */}
      {cart.positions > 0 && (
        <div className="goods-bar" data-testid="catalog-cart-bar">
          <p>
            {/* На узком телефоне остаётся число: «Buyurtmada: 12 ta tovar» рядом с кнопкой не помещается. */}
            <small><span>{tr("В заказе: ", "Buyurtmada: ")}</span>{tr(`${cart.positions} ${plural(cart.positions, "товар", "товара", "товаров")}`, `${cart.positions} ta tovar`)}</small>
            <b>{fmt(cart.total)}</b>
          </p>
          <button type="button" className="goods-bar-x" aria-label={tr("Очистить корзину", "Savatni tozalash")} onClick={() => void dropCart()}><X size={18} /></button>
          <button type="button" className="neo-btn-primary" data-testid="catalog-checkout" onClick={() => navigate("/orders/new?fromCart=1")}>
            {tr("Оформить", "Rasmiylashtirish")}<ArrowRight size={16} />
          </button>
        </div>
      )}
      {dialog}
    </div>
  );
}
