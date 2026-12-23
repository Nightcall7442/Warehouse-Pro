import { useState, useCallback, useMemo } from "react";
import type { ReactNode } from "react";
import { useOverlay } from "@/lib/overlay";
import { createPortal } from "react-dom";
import { useCurrency } from "@/hooks/useCurrency";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { History, Package, Plus, ScanLine, Search, X } from "lucide-react";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { notify } from "@/lib/toast";
import { plural } from "@/lib/plural";
import { OrderCart } from "./OrderCart";
import { ProductTile, QtyCorner } from "./ProductTile";
import { unitLabel } from "./types";
import type { OrderItem } from "./types";
import { formatQty } from "@/lib/format";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { useConfirm } from "@/components/ConfirmDialog";
import { ShowMore } from "@/components/ShowMore";
import { useOfflineCopy, useShopPrices } from "@/hooks/useOfflineCopy";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";

type CatalogProduct = inferRouterOutputs<AppRouter>["product"]["listAll"][number];
/** «В прошлый раз»: среднее количество товара по последним заказам магазина (order.repeatDraft). */
export type LastTimeHint = inferRouterOutputs<AppRouter>["order"]["repeatDraft"]["lastTime"][number];

interface ProductSelectorProps {
  items: OrderItem[];
  onChange: (items: OrderItem[]) => void;
  /** Открыта ли корзина. Признак только для мобильного: там корзина —
   *  выдвижная панель снизу, а не колонка сбоку, и открывает её кнопка-итог
   *  в нижней строке экрана «Новый заказ». Состояние живёт там же, в
   *  NewOrder, потому что кнопка и панель — в разных поддеревьях. */
  cartOpen?: boolean;
  onCartOpenChange?: (open: boolean) => void;
  /** Кнопка «Продолжить» под итогом корзины: на большом экране она стоит здесь, а не под всем каталогом. */
  cartFoot?: ReactNode;
  /** Магазин заказа: цены каталога — его прайс-листа, как посчитает сервер. */
  shopId?: number;
  /** Сколько этот магазин брал в последние разы — число у товара и «Как в прошлый раз». */
  lastTime?: LastTimeHint[];
}

export function ProductSelector({ items, onChange, cartOpen = false, onCartOpenChange, cartFoot, shopId, lastTime }: ProductSelectorProps) {
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { data: products, isLoading, isLoadingError, refetch } = trpc.product.listAll.useQuery(shopId ? { shopId } : undefined);
  const [search, setSearch] = useState("");
  const [scanning, setScanning] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);

  /*
    Без связи — отложенная копия каталога: иначе офлайн-заказ не из чего
    собрать, а ради этого вкладка «Офлайн» и заведена.

    Общая копия — по ценам карточки: в неё писался ответ с ценами магазина, и
    без связи другой магазин и витрина видели цены того, у кого заказывали
    последним. Цены магазина кладутся поверх из копии ЭТОГО магазина; у кого
    её нет — карточка. Копию прежней версии, где цены ещё чужие, приводит к
    карточке само чтение (loadOfflineCopy), поэтому `: p` ниже — карточка.
  */
  const cardPriced = useMemo(
    () => shopId && products ? products.map(p => ({ ...p, unitPrice: p.basePrice, priceListId: null, tiers: null })) : products,
    [shopId, products],
  );
  const { data: copy, fromCopy } = useOfflineCopy<CatalogProduct[]>("catalog", cardPriced);
  const { data: shopPrices } = useShopPrices(shopId, products);
  const catalog = useMemo(() => {
    if (products) return products;
    const byId = new Map((shopPrices ?? []).map(p => [p.id, p]));
    return copy?.map(p => {
      const s = byId.get(p.id);
      return s ? { ...p, unitPrice: s.unitPrice, tiers: s.tiers } : p;
    });
  }, [products, copy, shopPrices]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const matched = (catalog ?? []).filter(p => !q || p.name?.toLowerCase().includes(q) || (p.code ?? "").toLowerCase().includes(q));
    // Уценённые по сроку — первыми: директор уценил партию, которая иначе сгорит
    // (services/markdown.ts), и агенту её предлагать раньше прочих.
    return matched.some(p => p.markdown)
      ? [...matched.filter(p => p.markdown), ...matched.filter(p => !p.markdown)]
      : matched;
  }, [catalog, search]);
  // Рисуется окно, а поиск, сканер и «Как в прошлый раз» идут по всему каталогу:
  // иначе каждый «+» перерисовывал тысячи карточек.
  const win = useRenderWindow(filtered, `${shopId ?? ""}|${search}`);

  /*
    Сканер добавляет в корзину сразу: каждый код — плюс единица. Ищем по
    штрих-коду поставщика и по коду товара в копии каталога — работает и без
    связи. Не нашли — код попадает в поиск, чтобы было видно, чего нет.
  */
  const onScanned = (code: string) => {
    const norm = code.trim().toLowerCase();
    const product = (catalog ?? []).find(p => (p.barcode ?? "").toLowerCase() === norm || (p.code ?? "").toLowerCase() === norm);
    if (!product) {
      setLastScanned(t(`Не найден: ${code}`, `Topilmadi: ${code}`));
      setSearch(code);
      notify.error(t(`Товар со штрих-кодом ${code} не найден`, `${code} shtrix-kodli mahsulot topilmadi`));
      return;
    }
    addToCart(product, 1);
    setLastScanned(product.name as string);
  };

  const addToCart = useCallback((product: CatalogProduct, qty?: number) => {
    const addQty = qty ?? 1;
    const existing = items.findIndex(i => i.productId === (product.id as number));
    if (existing >= 0) {
      const next = [...items];
      next[existing] = { ...next[existing], quantity: String(Number(next[existing].quantity) + addQty) };
      onChange(next);
    } else {
      onChange([...items, {
        productId: product.id as number,
        productName: product.name as string,
        unitPrice: product.unitPrice as string,
        quantity: String(addQty),
        available: (product.available as string) ?? "0",
        unit: (product.unit as string) ?? "pcs",
        unitWeight: Number(product.unitWeight ?? 0),
      }]);
    }
  }, [items, onChange]);

  const updateQuantity = useCallback((productId: number, delta: number) => {
    const next = [...items];
    const itemIdx = next.findIndex(i => i.productId === productId);
    if (itemIdx === -1) return;
    const newQty = Math.max(0, Number(next[itemIdx].quantity) + delta);
    if (newQty === 0) {
      next.splice(itemIdx, 1);
    } else {
      next[itemIdx] = { ...next[itemIdx], quantity: String(newQty) };
    }
    onChange(next);
  }, [items, onChange]);

  const setQuantityDirect = useCallback((productId: number, value: string) => {
    const next = [...items];
    const itemIdx = next.findIndex(i => i.productId === productId);
    if (itemIdx === -1) return;

    /*
      Пустое поле — это разрешённое промежуточное состояние, а не ошибка.

      Раньше на пустой строке parseFloat давал NaN, и функция выходила, не
      трогая состояние. Поле управляемое (value={item.quantity}), поэтому
      React возвращал в разметку прежнее число: агент жал стирание, а цифра
      не удалялась. Чтобы поменять 3 на 12, приходилось целиться курсором и
      дописывать вокруг старой цифры.

      Хранить пусто безопасно: строка с неположительным количеством и так
      отсеивается везде, где считается заказ, — и в проверке перехода на
      следующий шаг, и в итоговой сумме, и в том, что уходит на сервер
      (NewOrder.tsx). Позиция просто не поедет в заказ,
      пока в ней не появится число, а «Продолжить» останется погашенной.
    */
    if (value === "") {
      next[itemIdx] = { ...next[itemIdx], quantity: "" };
      onChange(next);
      return;
    }

    const num = parseFloat(value);
    if (isNaN(num) || num < 0) return;
    if (num === 0) {
      next.splice(itemIdx, 1);
    } else {
      next[itemIdx] = { ...next[itemIdx], quantity: String(num) };
    }
    onChange(next);
  }, [items, onChange]);

  /*
    «Как в прошлый раз» — корзина по подсказке одним нажатием.

    Количество товара из подсказки СТАВИТСЯ, а не прибавляется: нажал
    дважды — в корзине то же самое, а не вдвое больше. Набранное сверх
    подсказки остаётся. Товар, которого сейчас нет на складе, не кладётся —
    как и руками («+» на нуле глухой): сервер отказал бы всему заказу, — и
    сколько таких, сказано сразу.
  */
  const fillLikeLastTime = () => {
    const next = [...items];
    let missing = 0;
    for (const h of lastTime ?? []) {
      const product = byId.get(h.productId);
      if (!product || Number(product.available ?? 0) <= 0) { missing++; continue; }
      const at = next.findIndex(i => i.productId === h.productId);
      if (at >= 0) next[at] = { ...next[at], quantity: h.quantity };
      else next.push({
        productId: product.id as number,
        productName: product.name as string,
        unitPrice: product.unitPrice as string,
        quantity: h.quantity,
        available: (product.available as string) ?? "0",
        unit: (product.unit as string) ?? "pcs",
        unitWeight: Number(product.unitWeight ?? 0),
      });
    }
    onChange(next);
    if (missing > 0) notify.info(t(`Нет в наличии — не положено: ${missing} поз.`, `Mavjud emas — qo'shilmadi: ${missing} ta`));
  };
  const lastTimeOf = useMemo(() => new Map((lastTime ?? []).map(h => [h.productId, h])), [lastTime]);

  const removeItem = useCallback((productId: number) => {
    onChange(items.filter(i => i.productId !== productId));
  }, [items, onChange]);

  const moveItem = useCallback((productId: number, direction: -1 | 1) => {
    const validOnly = items.filter(i => i.productId > 0);
    const posInValid = validOnly.findIndex(i => i.productId === productId);
    const newPos = posInValid + direction;
    if (newPos < 0 || newPos >= validOnly.length) return;

    const targetProductId = validOnly[newPos].productId;
    const fromIdx = items.findIndex(i => i.productId === productId);
    const toIdx = items.findIndex(i => i.productId === targetProductId);
    const next = [...items];
    [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
    onChange(next);
  }, [items, onChange]);

  // Пока панель корзины открыта, страница под ней стоит на месте, а Escape
  // её закрывает. overscroll-behavior: contain в стилях удерживает только
  // жест, дотянувший список корзины до края; без замка на body фон под
  // панелью всё равно уезжает вместе с пальцем.
  useOverlay({ open: !!cartOpen, onClose: () => onCartOpenChange?.(false) });

  // «Очистить» стоит рядом с крестиком шторки: одно неточное касание стирало набранный заказ.
  const { confirm, dialog } = useConfirm();
  const clearCart = async () => {
    const ok = await confirm({
      title: t("Очистить корзину?", "Savat tozalansinmi?"),
      message: t("Все набранные товары уйдут из заказа.", "Terilgan barcha mahsulotlar buyurtmadan olib tashlanadi."),
      confirmText: t("Очистить", "Tozalash"), danger: true,
    });
    if (ok) onChange([]);
  };

  const byId = useMemo(() => new Map((catalog ?? []).map(p => [p.id as number, p])), [catalog]);
  const cart = (inSheet: boolean) => (
    <OrderCart
      items={items} inSheet={inSheet}
      stockOf={id => { const p = byId.get(id); return p && Number(p.available ?? 0); }}
      onClose={() => onCartOpenChange?.(false)} onClear={() => void clearCart()}
      onStep={updateQuantity} onSet={setQuantityDirect} onMove={moveItem} onRemove={removeItem}
    />
  );
  const isEmpty = !isLoading && !isLoadingError && filtered.length === 0;

  return (
    <div className="animate-fade-up order-grid">
      <div className="order-goods">
        <div className="order-tools">
          <label className="tool-find">
            <Search size={17} aria-hidden />
            <input
              data-testid="product-search"
              className="tool-search"
              placeholder={t("Название или код", "Nomi yoki kodi")} data-hotkey-search=""
              value={search}
              onChange={e => setSearch(e.target.value)}
              // Сканер-клавиатура (USB/Bluetooth) печатает код и жмёт Enter:
              // точное совпадение по штрих-коду или коду — в корзину, поле пусто.
              onKeyDown={e => {
                if (e.key !== "Enter" || !search.trim()) return;
                const norm = search.trim().toLowerCase();
                const hit = (catalog ?? []).find(p => (p.barcode ?? "").toLowerCase() === norm || (p.code ?? "").toLowerCase() === norm);
                if (!hit) return;
                e.preventDefault();
                addToCart(hit, 1);
                setSearch("");
              }}
            />
            {search && <button type="button" className="goods-find-x" aria-label={t("Очистить", "Tozalash")} onClick={() => setSearch("")}><X size={17} /></button>}
          </label>
          <button type="button" className="tool-btn" data-testid="product-scan" onClick={() => { setLastScanned(null); setScanning(true); }}
            title={t("Сканировать штрих-код", "Shtrix-kodni skanerlash")} aria-label={t("Сканировать штрих-код", "Shtrix-kodni skanerlash")}>
            <ScanLine size={19} />
          </button>
          {/* Подсказка есть, только если магазин у этого человека уже заказывал. */}
          {!!lastTime?.length && (
            <button type="button" className="tool-btn tool-btn-wide order-like-last" onClick={fillLikeLastTime} data-testid="order-like-last-time">
              <History size={17} />
              {t("Как в прошлый раз", "O'tgan safargidek")}
              <small>{lastTime.length} {t("поз.", "ta")}</small>
            </button>
          )}
        </div>
        {scanning && (
          <BarcodeScanner
            continuous
            lastResult={lastScanned}
            onScan={onScanned}
            onClose={() => setScanning(false)}
            label={t("Сканируйте товары — каждый код добавляет единицу", "Mahsulotlarni skanerlang — har bir kod bittadan qo'shadi")}
          />
        )}

        <p className="goods-found">
          {filtered.length} {t(plural(filtered.length, "товар", "товара", "товаров"), "ta mahsulot")}
          {/* Остатки из копии могли устареть — предупреждаем прямо тут. */}
          {fromCopy && <span data-testid="selector-offline-copy"> · {t("с устройства, остатки могли измениться", "qurilmadan, qoldiqlar o'zgargan bo'lishi mumkin")}</span>}
        </p>

        {/*
          Пока грузится и если не загрузилось — говорим об этом.

          Раньше у запроса брались только данные: на плохой связи агент видел
          «0 товаров», поиск и под ним пустоту. Грузится, сломалось или товаров
          правда нет — понять было неоткуда, и повторить нечем.

          isLoadingError, а не isError: сорванное ОБНОВЛЕНИЕ при уже
          загруженном каталоге ничего отнимать не должно — агент продолжает
          набирать заказ по тому, что в памяти.
        */}
        {isLoading && !catalog?.length && (
          <div className="goods-grid">{[0, 1, 2, 3].map(i => <div key={i} className="goods-wait animate-pulse" />)}</div>
        )}
        {isLoadingError && !catalog?.length && (
          <div className="empty-card">
            <Package size={30} />
            <p>{t("Не удалось загрузить каталог", "Katalogni yuklab bo'lmadi")}</p>
            <button type="button" className="row-btn row-btn-tall row-btn-main" onClick={() => refetch()}>{t("Повторить", "Qayta urinish")}</button>
          </div>
        )}
        {isEmpty && (
          <div className="empty-card">
            <Package size={30} />
            <p>{search ? t("Ничего не нашлось", "Hech narsa topilmadi") : t("Каталог пуст", "Katalog bo'sh")}</p>
          </div>
        )}

        {/* Список течёт в общей прокрутке страницы: своя прокрутка внутри
            карточки упиралась в невидимую границу посреди списка. */}
        <div className="goods-grid">
          {win.shown.map((product) => {
            const inCart = items.find(i => i.productId === product.id);
            const stock = Number(product.available ?? 0);
            const unit = unitLabel(product.unit, lang);
            /*
              Товара нет — в корзину он не идёт.

              Остаток резервируется при СОЗДАНИИ заказа, и при нехватке сервер
              отклоняет весь заказ целиком. То есть агент набирал корзину,
              договаривался с владельцем магазина, обещал привезти — и только
              на «Оформить» узнавал, что товара нет. Стоял он при этом уже у
              прилавка, а отказ приходил на весь заказ, а не на одну строку.

              Остаток здесь — со склада по умолчанию, и списывается заказ
              оттуда же (resolveOrderWarehouse в api/services/order.ts): число
              на экране и число, по которому решает сервер, — одно и то же.
            */
            const out = stock <= 0;
            const packs = inCart && Number(product.packSize) > 0 ? Math.floor(Number(inCart.quantity) / Number(product.packSize)) : 0;
            return (
              <ProductTile
                key={product.id} testId={`product-row-${product.id}`} name={product.name} photoUrl={product.photoUrl as string | null}
                out={out} on={!!inCart}
                // Одна штука за касание; дальше — «+», упаковка или точное число в корзине.
                onPick={() => {
                  if (inCart || out) return;
                  addToCart(product);
                }}
                // Набранный товар, который кончился, со снимка можно убавить — иначе его не убрать.
                corner={(!out || inCart) && (
                  <QtyCorner
                    count={inCart ? formatQty(inCart.quantity) : null} icon={Plus} addLabel={t("Добавить", "Qo'shish")}
                    onAdd={() => { if (inCart) updateQuantity(product.id, 1); else addToCart(product); }} onLess={() => updateQuantity(product.id, -1)}
                    addTestId={`product-add-${product.id}`} countTestId={`product-qty-${product.id}`}
                  />
                )}
                // Магазин берёт коробками: одно нажатие — одна упаковка, и у ещё не положенного
                // товара тоже. Раньше кнопка появлялась после первой штуки, и вместо 6 выходило 7.
                foot={!out && Number(product.packSize) > 0 && (
                  <button type="button" className="goods-pack" data-testid={`product-add-pack-${product.id}`}
                    onClick={(e) => { e.stopPropagation(); if (inCart) updateQuantity(product.id, Number(product.packSize)); else addToCart(product, Number(product.packSize)); }}>
                    + {product.packLabel || t("упаковка", "qadoq")} ({formatQty(product.packSize)} {unit}){packs > 0 && <> · {formatQty(packs)} {t("уп.", "qad.")}</>}
                  </button>
                )}
              >
                {/* В корзине — цена строки по ступени её количества (NewOrder,
                    pricedItems), иначе карточка спорила бы с корзиной. */}
                <span className="goods-price" data-sale={product.markdown ? "" : undefined}><b>{fmt(inCart?.unitPrice ?? product.unitPrice)}</b>/{unit}</span>
                {product.markdown && !out && (
                  <span className="goods-state" data-tone="warning" data-testid={`product-sell-first-${product.id}`}>
                    {t("Продать первым", "Birinchi sotish")} · {t("уценка до", "arzon")} {product.markdown.endsOn.slice(8, 10)}.{product.markdown.endsOn.slice(5, 7)}{lang === "uz" ? " gacha" : ""}
                  </span>
                )}
                {out ? <span className="goods-state" data-tone="danger" data-testid={`product-out-${product.id}`}>{t("товар закончился", "mahsulot tugadi")}</span>
                  : Number(inCart?.quantity ?? 0) > stock ? <span className="goods-state" data-tone="danger">{t("на складе только", "omborda faqat")} {formatQty(product.available)} {unit}</span>
                  : stock < 10 ? <span className="goods-state" data-tone="warning">{t("осталось", "qoldi")} {formatQty(product.available)} {unit}</span>
                  : <span className="goods-state">{formatQty(product.available)} {unit}</span>}
                {lastTimeOf.has(product.id) && (
                  <small data-testid={`product-last-${product.id}`}>
                    {t("в прошлый раз", "o'tgan safar")}: {formatQty(lastTimeOf.get(product.id)!.quantity)} {unit}
                  </small>
                )}
              </ProductTile>
            );
          })}
        </div>
        <ShowMore win={win} testId="products-show-more" />
      </div>

      {/* Корзина на большом экране — колонкой рядом с товарами. На телефоне её
          здесь нет (order-cart-panel в index.css): она стояла бы ПОД двумя
          сотнями карточек. Там её открывает кнопка-итог внизу экрана. */}
      <aside className="order-cart-panel" aria-label={t("Корзина", "Savat")}>
        {cart(false)}
        {cartFoot && <div className="order-cart-foot">{cartFoot}</div>}
      </aside>

      {/* Корзина на телефоне — шторка снизу, порталом в body: внутри
          .animate-fade-up «низ экрана» считался бы от низа списка товаров.
          Признак «открыта» живёт в NewOrder, там же и сбрасывается. */}
      {cartOpen && createPortal(
        <>
          <div className="order-cart-backdrop" data-testid="cart-sheet-backdrop" onClick={() => onCartOpenChange?.(false)} />
          <div className="order-cart-sheet" role="dialog" aria-modal="true" aria-label={t("Корзина", "Savat")} data-testid="cart-sheet">
            <div className="order-cart-sheet-grabber" />
            {cart(true)}
          </div>
        </>,
        document.body,
      )}
      {dialog}
    </div>
  );
}
