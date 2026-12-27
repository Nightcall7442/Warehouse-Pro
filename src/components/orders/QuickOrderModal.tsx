import { useState, useMemo, useEffect } from "react";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { Loader2, RefreshCcw } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { notify } from "@/lib/toast";
import { useTranslate } from "@/i18n";
import { useShopSearch, type PickedShop } from "@/hooks/useShopSearch";
import { useCurrency } from "@/hooks/useCurrency";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useAuth } from "@/hooks/useAuth";
import { serverAnswered } from "@/hooks/useOfflineSync";
import { sayOrderCreated } from "@/lib/order-created";
import { forgetKey, repeatKey } from "@/lib/repeat-key";
import { priceAt } from "@contracts/price-tiers";
import type { QuickOrderLine, QuickOrderStart } from "@/lib/quick-order";
import { errorText } from "@/lib/error-text";
import { PickSearch, QuickProductPick, QuickShopPick } from "./QuickOrderPick";
import { QuickOrderCart } from "./QuickOrderCart";
import { QuickOrderReview, type QuickPayment } from "./QuickOrderReview";
import { plural } from "@/lib/plural";
import { formatPct } from "@/lib/format";

type CartItem = QuickOrderLine;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preselectedShopId?: number;
  /**
   * Товар, с которого начинается заказ.
   *
   * Каталог агента (pages/Catalog.tsx) открывает это окно уже с выбранным
   * товаром и количеством: человек нашёл товар и нажал «Заказать» — искать
   * его второй раз в списке этого окна незачем. Своего создания заказа у
   * каталога нет намеренно: дорога одна, и проверки на ней те же.
   */
  initialItem?: CartItem;
  /**
   * С чего начать: магазин и строки повтора (lib/quick-order.ts).
   *
   * Повтор кладёт в корзину только товар и количество; цену и остаток окно
   * берёт из каталога магазина, как для набранного руками, а заказ уходит
   * тем же order.create — со всеми его проверками.
   */
  start?: QuickOrderStart;
  onCreated?: () => void;
}

export function QuickOrderModal({ open, onOpenChange, preselectedShopId, initialItem, start, onCreated }: Props) {
  const t = useTranslate();
  // Валюта — из настроек организации, а не слово «сум» в разметке.
  const { symbol: currency } = useCurrency();

  const startShopId = start?.shop?.id ?? preselectedShopId;
  const [step, setStep] = useState(1);
  const [shopId, setShopId] = useState<number | undefined>(startShopId);
  const [cart, setCart] = useState<CartItem[]>(start?.lines ?? (initialItem ? [initialItem] : []));
  const [notes, setNotes] = useState("");
  const [discount, setDiscount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<QuickPayment>("cash");
  /*
    Прайс-лист заказа. undefined — не трогали: берётся список магазина;
    null — «по карточке товара»; число — выбранный список. Цены в каталоге и
    в корзине — те, что посчитает сервер по этому списку (product.listAll с
    shopId/priceListId): раньше окно показывало карточку, а заказ уходил по
    списку магазина, и агент называл магазину одну сумму, а накладная
    печатала другую.
  */
  const [priceListId, setPriceListId] = useState<number | null | undefined>(undefined);
  const [productSearch, setProductSearch] = useState("");
  const [shopSearch, setShopSearch] = useState("");
  const invalidateOrderCaches = useInvalidateOrderCaches();

  /*
    Магазины — поиском на сервере (useShopSearch), одним путём для всех ролей.

    Здесь грузились 500 самых новых магазинов (агенту — все), и строка поиска
    фильтровала их у себя: при трёх с половиной тысячах точек старые, то есть
    основные, клиенты не находились вовсе, а номер телефона, который оператор
    слышит в трубке, не искался. Выбранный магазин держится отдельно: следующая
    буква поиска не должна убирать его с экрана и из «Шага 2».
  */
  // Магазин, пришедший со стартом, закреплён сразу: его может не быть среди
  // первых строк поиска, а «Шаг 2» берёт имя отсюда.
  const [pickedShop, setPickedShop] = useState<PickedShop | null>(start?.shop ?? null);
  const shopAnswer = useShopSearch(shopSearch, { enabled: open, pinned: pickedShop });
  const { shops: filteredShops, more: moreShops } = shopAnswer;
  const priceLists = trpc.priceList.forShop.useQuery({ shopId: shopId ?? 0 }, { enabled: open && !!shopId });
  const effectivePriceListId = priceListId === undefined ? (priceLists.data?.current?.id ?? null) : priceListId;
  /*
    Каталог — только у открытого окна, и поиском после паузы, а не на каждую букву.

    Окно стоит на странице «Заказы» всегда, и закрытое тянуло весь каталог
    (до 10 000 товаров с ценами по спискам) при каждом заходе. Тот же запрос
    шёл в одной пачке со списком заказов, и таблица ждала каталог, которого
    никто не открывал (аудит медленной работы 20.10.2026).
  */
  const productQuery = useDebouncedValue(productSearch);
  const { data: productsData, isLoading: goodsWaiting, isLoadingError: goodsFailed, refetch: askGoods } = trpc.product.listAll.useQuery(
    { search: productQuery || undefined, shopId, priceListId: effectivePriceListId },
    { enabled: open },
  );
  // Корзина переценивается вслед за списком на отрисовке: цены — из того же
  // ответа, что и каталог; в заказ уходят только товар и количество.
  // Цена — по ступени количества строки («от 10 — 8500»), тем же priceAt,
  // что и сервер: каталог отдаёт цену при одной штуке, а заказ считается по
  // ступени, и «Итого» расходилось с накладной.
  const { data: pricedAll } = trpc.product.listAll.useQuery({ shopId, priceListId: effectivePriceListId }, { enabled: open && !!shopId && cart.length > 0 });
  const catalogOf = useMemo(() => new Map((pricedAll ?? []).map(p => [p.id, p])), [pricedAll]);
  const pricedCart = useMemo(() => cart.map(c => {
    const p = catalogOf.get(c.productId);
    return p ? { ...c, unitPrice: Number(priceAt(String(p.unitPrice), p.tiers, c.quantity)) } : c;
  }), [cart, catalogOf]);

  const { user } = useAuth();
  const userId = user?.id ?? 0;
  const createOrder = trpc.order.create.useMutation({
    onSuccess: (created, order) => {
      invalidateOrderCaches();
      forgetKey(userId, order.idempotencyKey);
      if (!sayOrderCreated(created, t("ru", "uz"))) return;
      onCreated?.();
      onOpenChange(false);
      resetForm();
    },
    onError: (e) => notify.error(serverAnswered(e) ? errorText(e) : t(
      "Сервер не ответил. Нажмите ещё раз: второй заказ не создастся",
      "Server javob bermadi. Yana bosing: ikkinchi buyurtma yaratilmaydi",
    )),
  });

  const resetForm = () => {
    setStep(1);
    setShopId(startShopId);
    setCart([]);
    setNotes("");
    setDiscount("0");
    setPaymentMethod("cash");
    setProductSearch("");
    setShopSearch("");
    setPickedShop(start?.shop ?? null);
  };

  /**
   * Закрытие с непустой корзиной спрашивает.
   *
   * Промах мимо панели и Escape теперь окно не закрывают вовсе (см. dirty в
   * AppModal), а вот крестик и «Отмена» — действия осознанные, и запрещать
   * их незачем. Но собранный заказ стоит человеку нескольких минут разговора
   * с владельцем магазина, поэтому перед тем как его стереть, спрашиваем.
   */
  const { confirm, dialog } = useConfirm();

  const close = async () => {
    if (cart.length > 0) {
      const ok = await confirm({
        title: t("Закрыть без сохранения?", "Saqlamasdan yopilsinmi?"),
        message: t(
          `В заказе ${cart.length} ${plural(cart.length, "позиция", "позиции", "позиций")}. Закроете — всё пропадёт.`,
          `Buyurtmada ${cart.length} ta pozitsiya. Yopsangiz, ular yo'qoladi.`,
        ),
        confirmText: t("Закрыть", "Yopish"),
        danger: true,
      });
      if (!ok) return;
    }
    resetForm();
    onOpenChange(false);
  };

  const subtotal = useMemo(() => pricedCart.reduce((s, i) => s + i.unitPrice * i.quantity, 0), [pricedCart]);
  // Поле скидки стоит вне <form>, поэтому min и max на нём браузер не
  // применяет: набрать «500» можно, и «Итого к оплате» показывало
  // отрицательную сумму. Сервер такой заказ отклонит, но человек к тому
  // моменту уже назвал владельцу магазина цифру с минусом.
  //
  // Здесь скидка приводится к разумному: не число — ноль, больше ста — сто.
  const discountPct = Math.min(100, Math.max(0, Number(discount) || 0));
  const discountAmount = subtotal * (discountPct / 100);
  const total = subtotal - discountAmount;

  const addToCart = (product: { id: number; name: string; code: string; unitPrice: string }) => {
    const existing = cart.find(c => c.productId === product.id);
    if (existing) {
      setCart(cart.map(c => c.productId === product.id ? { ...c, quantity: c.quantity + 1 } : c));
    } else {
      setCart([...cart, { productId: product.id, name: product.name, code: product.code, unitPrice: Number(product.unitPrice), quantity: 1 }]);
    }
  };

  /*
    Сканер-клавиатура: код + Enter. Список ищется на сервере и приходит
    позже, чем Enter, — поэтому Enter только запоминает код, а в корзину
    товар ложится, когда ответ на этот код пришёл и совпал целиком.
  */
  const [pendingScan, setPendingScan] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingScan || !productsData || productSearch !== pendingScan) return;
    const norm = pendingScan.trim().toLowerCase();
    const hit = productsData.find(p => (p.barcode ?? "").toLowerCase() === norm || (p.code ?? "").toLowerCase() === norm);
    /* eslint-disable react-hooks/set-state-in-effect */
    setPendingScan(null);
    if (!hit) return;
    addToCart(hit);
    setProductSearch("");
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScan, productsData, productSearch]);

  const updateQty = (productId: number, qty: number) => {
    if (qty <= 0) { setCart(cart.filter(c => c.productId !== productId)); return; }
    setCart(cart.map(c => c.productId === productId ? { ...c, quantity: qty } : c));
  };

  const handleSubmit = () => {
    if (!shopId || cart.length === 0) return;
    // Без связи запрос встал бы на паузу и уехал сам, когда она вернётся, — а
    // окно к тому времени закрыли («всё пропадёт») и собрали заказ заново.
    if (!navigator.onLine) {
      notify.error(t(
        "Связи нет, заказ не отправлен. Нажмите ещё раз, когда появится интернет",
        "Aloqa yo'q, buyurtma yuborilmadi. Internet paydo bo'lganda yana bosing",
      ));
      return;
    }
    const order = {
      shopId,
      items: cart.map(c => ({ productId: c.productId, quantity: c.quantity })),
      notes: notes || undefined,
      discount,
      paymentMethod,
      // Как выбрал человек: список магазина приходит позже, и ключ повтора
      // сменился бы сам собой.
      priceListId,
    };
    createOrder.mutate({ ...order, priceListId: effectivePriceListId, idempotencyKey: repeatKey(userId, order) });
  };

  const shopName = filteredShops.find(s => s.id === shopId)?.name;

  const footer = step === 1 ? (
    <>
      <button type="button" onClick={close} className="neo-btn">
        {t("Отмена", "Bekor qilish")}
      </button>
      <button
        type="button"
        onClick={() => setStep(2)}
        disabled={!shopId || cart.length === 0}
        className="neo-btn-primary"
      >
        {t("Далее", "Keyingi")}
      </button>
    </>
  ) : (
    <>
      <button type="button" onClick={() => setStep(1)} className="neo-btn">
        {t("Назад", "Orqaga")}
      </button>
      <button
        type="button"
        onClick={handleSubmit}
        disabled={createOrder.isPending}
        className="neo-btn-primary"
      >
        {createOrder.isPending && <Loader2 size={15} className="animate-spin" />}
        {t("Создать заказ", "Buyurtma yaratish")}
      </button>
    </>
  );

  return (
    <AppModal
      open={open}
      onClose={close}
      title={t("Новый заказ", "Yangi buyurtma")}
      subtitle={step === 1
        ? t("Шаг 1 из 2 · магазин и товары", "1-qadam 2 dan · do'kon va tovarlar")
        : t("Шаг 2 из 2 · проверка и оплата", "2-qadam 2 dan · tekshirish va to'lov")}
      maxWidth={820}
      footer={footer}
      // Пока в корзине есть товары, промах мимо панели и Escape окно не
      // закрывают: один неточный клик стирал собранный заказ целиком.
      dirty={cart.length > 0}
    >
      {dialog}
      {step === 1 ? (
        <>
          {/*
            Повтор — откуда строки и чего в них нет. Цены в корзине сегодняшние
            (каталог магазина), и это сказано прямо: иначе оператор сверит
            «Итого» с прошлой накладной и решит, что окно ошиблось. Снятый с
            продажи товар назван: молча выпавшая строка — это магазин, которому
            не довезли и не сказали почему.
          */}
          {start?.repeatOf && (
            <div className="notice" data-tone={start.skipped?.length ? "warning" : undefined} data-testid="quick-order-repeat-note">
              <RefreshCcw size={17} aria-hidden />
              <div>
                <p>{t(`Повтор заказа ${start.repeatOf} · цены и остаток — на сегодня`, `${start.repeatOf} buyurtmasi takrori · narx va qoldiq — bugungi`)}</p>
                {!!start.skipped?.length && (
                  <p data-testid="quick-order-skipped">
                    {t("Не вошли — сняты с продажи: ", "Kirmadi — sotuvdan olingan: ")}
                    {start.skipped.map(s => `${s.name} (${Number(s.quantity).toLocaleString("ru")})`).join(", ")}
                  </p>
                )}
              </div>
            </div>
          )}
          <div>
            <p className={modalSectionLabel}>{t("Магазин", "Do'kon")}</p>
            <PickSearch value={shopSearch} onChange={setShopSearch} placeholder={t("Поиск магазина по названию, владельцу, району…", "Do'kon, egasi, tuman bo'yicha qidirish…")} />
            <QuickShopPick
              shops={filteredShops} more={moreShops} picked={shopId}
              waiting={shopAnswer.isLoading} onRetry={shopAnswer.failed ? () => void shopAnswer.retry() : undefined}
              onPick={s => {
                // Список выбран для прежнего магазина: новому заказ ушёл бы по чужим ценам.
                if (s.id !== shopId) setPriceListId(undefined);
                setShopId(s.id); setPickedShop(s);
              }}
            />
          </div>

          <div className="quick-columns">
            <div>
              <p className={modalSectionLabel}>{t("Товары", "Tovarlar")}</p>
              <PickSearch
                value={productSearch} onChange={setProductSearch} placeholder={t("Поиск товаров…", "Tovar qidirish…")}
                onEnter={() => setPendingScan(productSearch)} testId="quick-order-product-search"
              />
              <QuickProductPick
                products={productsData ?? []} waiting={goodsWaiting} onRetry={goodsFailed ? () => void askGoods() : undefined}
                currency={currency} onAdd={addToCart} inCart={id => cart.find(c => c.productId === id)?.quantity ?? 0}
                priceOf={p => pricedCart.find(c => c.productId === p.id)?.unitPrice ?? Number(p.unitPrice)}
              />
            </div>

            <div>
              {/* Прайс-лист заказа — над корзиной: видно, по каким ценам она посчитана. */}
              <div className="field quick-prices" data-testid="quick-order-price-list">
                <span>{t("Прайс-лист", "Narxlar ro'yxati")}</span>
                <PremiumSelect
                  value={effectivePriceListId == null ? "" : String(effectivePriceListId)}
                  onChange={v => setPriceListId(v ? Number(v) : null)}
                  options={[
                    { value: "", label: t("По карточке товара", "Tovar kartasi bo'yicha") },
                    ...(priceLists.data?.lists ?? []).map(l => ({ value: String(l.id), label: l.markupPct != null ? `${l.name} (${formatPct(l.markupPct, { digits: 2, signed: true })})` : l.name })),
                  ]}
                  width="100%"
                />
                {priceLists.data?.current && effectivePriceListId === priceLists.data.current.id && <small>{t("Список магазина", "Do'kon ro'yxati")}</small>}
              </div>
              <p className={modalSectionLabel}>{t("Корзина", "Savat")} ({cart.length})</p>
              <QuickOrderCart
                lines={pricedCart} total={total} currency={currency} onQty={updateQty}
                freeOf={line => Number(catalogOf.get(line.productId)?.available ?? line.available ?? NaN)}
              />
            </div>
          </div>
        </>
      ) : (
        <QuickOrderReview
          shopName={shopName} lines={pricedCart} currency={currency} subtotal={subtotal} total={total}
          discount={discount} onDiscount={setDiscount} payment={paymentMethod} onPayment={setPaymentMethod}
          notes={notes} onNotes={setNotes}
        />
      )}
    </AppModal>
  );
}
