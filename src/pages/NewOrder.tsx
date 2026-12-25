import { useState, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { trpc } from "@/providers/trpc";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { notify } from "@/lib/toast";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useRepeatKey } from "@/hooks/useRepeatKey";
import { useNavigate, useSearchParams, useLocation, Outlet, useOutletContext } from "react-router";
import { useLang } from "@/i18n";
import { ArrowRight, Check, ChevronUp, Loader2, ShoppingCart, WifiOff } from "lucide-react";
import { savePendingOrder } from "./OfflineOrders.helpers";
import { saveDraft, loadDraft, clearDraft, draftHasWork } from "./NewOrder.draft";
import { loadCart, clearCart, cartToItems } from "@/lib/catalog-cart";
import { Steps, ShopSelector, ProductSelector, OrderReview } from "@/components/orders";
import type { OrderItem, PaymentMethod } from "@/components/orders";
import type { LastTimeHint } from "@/components/orders/ProductSelector";
import { EMPTY_ITEM } from "@/components/orders";
import { priceAt } from "@contracts/price-tiers";
import { holdReasonText } from "@contracts/hold-reason";
import { OverdueNotice } from "@/components/orders/OverdueNotice";
import { useShopPrices } from "@/hooks/useOfflineCopy";
import { errorText } from "@/lib/error-text";
import { calcDiscount } from "@/lib/order-calculations";
import { loadOfflineCopy } from "@/lib/offline-copy";
import { plural } from "@/lib/plural";
import { useIsMobile } from "@/hooks/use-mobile";
import { PageHead } from "@/components/PageHead";
import { fromBizInput } from "@/lib/business-time";

const LABELS_RU = ["Магазин", "Товары", "Итог"];
const LABELS_UZ = ["Do'kon", "Mahsulotlar", "Xulosa"];

/* ═══════════════════════════════════════════════════════════════════════════
   НОВЫЙ ЗАКАЗ — три шага, три адреса.

   Шаг хранился в useState, а «назад» была нарисованной кнопкой в шапке.
   Системная «назад» — кнопка браузера, жест от края на телефоне, аппаратная
   клавиша на Android — про шаги не знала и уводила со страницы целиком,
   унося выбранный магазин и набранную корзину. Обновление страницы делало то
   же самое.

   Теперь у каждого шага свой адрес: /orders/new, /orders/new/items,
   /orders/new/review. Состояние живёт здесь, в общем родителе, и переходы
   между шагами его не рушат — этот компонент не размонтируется.

   ── Что при обновлении страницы ───────────────────────────────────────────

   Состояние всё же в памяти: перезагрузка на шаге товаров оставила бы пустой
   заказ с непонятным экраном. Поэтому шаг, которому не хватает данных,
   возвращает на первый — молча и сразу, вместо показа пустоты.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Всё, что шаги читают у родителя. */
interface OrderWizard {
  shopId: number;
  shopName: string;
  setShop: (id: number, name: string) => void;
  items: OrderItem[];
  setItems: (items: OrderItem[]) => void;
  notes: string;
  setNotes: (v: string) => void;
  /** Обещанный срок доставки, как его ввели: местное время без пояса. */
  promisedAt: string;
  setPromisedAt: (v: string) => void;
  discount: string;
  setDiscount: (v: string) => void;
  paymentMethod: PaymentMethod;
  setPaymentMethod: (v: PaymentMethod) => void;
  cartOpen: boolean;
  setCartOpen: (v: boolean) => void;
  /** «Продолжить» под итогом корзины — на большом экране, где корзина стоит колонкой. */
  cartFoot?: ReactNode;
  /** Сколько магазин брал в последние разы — подсказка на шаге «Товары». */
  lastTime?: LastTimeHint[];
  /*
    Кому засчитать продажу. Пусто у агента: он оформляет на себя, и выбор ему
    только мешал бы в форме, которую он заполняет по двадцать раз в день.
  */
  assignableAgents?: { id: number; name: string }[];
  agentId: number;
  setAgentId: (id: number) => void;
}

const useWizard = () => useOutletContext<OrderWizard>();

/** Шаг 1 — магазин. */
export function NewOrderShopStep() {
  const w = useWizard();
  return <ShopSelector shopId={w.shopId} shopName={w.shopName} onSelect={w.setShop} />;
}

/** Шаг 2 — товары. */
export function NewOrderItemsStep() {
  const w = useWizard();
  return (
    <ProductSelector
      items={w.items}
      onChange={w.setItems}
      cartOpen={w.cartOpen}
      onCartOpenChange={w.setCartOpen}
      cartFoot={w.cartFoot}
      shopId={w.shopId || undefined}
      lastTime={w.lastTime}
    />
  );
}

/** Шаг 3 — итог. */
export function NewOrderReviewStep() {
  const w = useWizard();
  return (
    <OrderReview
      shopName={w.shopName}
      agents={w.assignableAgents}
      agentId={w.agentId}
      onAgentChange={w.setAgentId}
      items={w.items}
      notes={w.notes}
      onNotesChange={w.setNotes}
      promisedAt={w.promisedAt}
      onPromisedAtChange={w.setPromisedAt}
      discount={w.discount}
      onDiscountChange={w.setDiscount}
      paymentMethod={w.paymentMethod}
      onPaymentMethodChange={w.setPaymentMethod}
    />
  );
}

/** Адреса шагов по порядку: индекс массива + 1 = номер шага. */
const STEP_PATHS = ["/orders/new", "/orders/new/items", "/orders/new/review"] as const;

export default function NewOrder() {
  const { user }       = useAuth();
  const { lang }       = useLang();
  const { fmt }        = useCurrency();
  const navigate       = useNavigate();
  const location       = useLocation();
  const [searchParams] = useSearchParams();

  const initialShopId = Number(searchParams.get("shopId") ?? 0);
  const [shopId,   setShopId]   = useState(initialShopId);
  const [pickedName, setShopName] = useState("");
  /*
    Имя магазина, если пришли с готовым ?shopId=5: из карточки магазина, плана
    дня, общего поиска. В адресе его нет, и «Итог» показывал пустую строку
    вместо магазина, а заказ, сохранённый без связи, ложился безымянным.
    Без связи имя берётся из копии списка магазинов.
  */
  const { data: shopRow } = trpc.agent.getShopById.useQuery({ id: shopId }, { enabled: shopId > 0 && !pickedName });
  const copiedName = useMemo(() => {
    if (!user || shopId <= 0 || pickedName) return "";
    const copy = loadOfflineCopy<{ id: number; name: string }[]>("shops", user.id);
    return copy?.data.find(s => s.id === shopId)?.name ?? "";
  }, [user, shopId, pickedName]);
  const shopName = pickedName || shopRow?.name || copiedName;
  const [items,    setItems]    = useState<OrderItem[]>([{ ...EMPTY_ITEM }]);
  const [notes,    setNotes]    = useState("");
  const [discount, setDiscount] = useState("0");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  /*
    Когда обещали привезти. Значение поля datetime-local — местное время без
    пояса; в мгновение оно превращается один раз, при отправке.

    Пусто по умолчанию и остаётся пустым, если агент срок не называл.
    Подставить сюда «сегодня к вечеру» значило бы пообещать магазину от его
    имени, а потом посчитать по этому обещанию срыв.
  */
  const [promisedAt, setPromisedAt] = useState("");

  /*
    Кому засчитать продажу.

    По умолчанию — себе: так было всегда, и для агента это единственный
    возможный ответ. Директор, оператор и супервайзер могут выбрать другого —
    иначе их собственные оформления съедают весь KPI команды.
  */
  const canAssign = user?.role === "ceo" || user?.role === "operator" || user?.role === "supervisor";
  const [agentId, setAgentId] = useState<number>(0);
  const { data: agentList } = trpc.agent.listAgents.useQuery(undefined, { enabled: canAssign });

  const assignableAgents = useMemo(() => {
    if (!canAssign || !user) return undefined;
    const others = (agentList ?? []).filter(a => a.id !== user.id);
    /*
      Себя — первым: чаще всего заказ оформляют «на себя», и искать своё имя в
      середине списка не должно быть нужно. Пометка на языке интерфейса, но
      без t: он объявлен ниже по файлу, а список считается здесь.
    */
    const meLabel = lang === "uz" ? "siz" : "вы";
    return [{ id: user.id, name: `${user.name} (${meLabel})` }, ...others];
  }, [canAssign, agentList, user, lang]);
  const { keyOf, sent } = useRepeatKey();
  // Открыта ли панель корзины. Признак нужен только на мобильном, но живёт
  // здесь: кнопка-итог стоит в нижней строке этой страницы, а сама панель —
  // внутри ProductSelector, и общий родитель у них только этот.
  const [cartOpen, setCartOpen] = useState(false);

  // Шаг — из адреса, а не из состояния. Единственный источник истины.
  const step = location.pathname.startsWith("/orders/new/review") ? 3
             : location.pathname.startsWith("/orders/new/items")  ? 2
             : 1;

  const goToStep = (next: number) => {
    // Смена шага всегда закрывает корзину. Иначе, уйдя с открытой панелью на
    // «Итог» и вернувшись назад, пользователь получил бы её снова раскрытой
    // поверх каталога — состояние пережило бы размонтирование панели.
    setCartOpen(false);
    navigate(STEP_PATHS[next - 1]);
  };

  /*
    Заход сразу на внутренний шаг — по ссылке или после обновления страницы.

    Состояние в памяти, и перезагрузка на /orders/new/items оставила бы
    выбранный магазин пустым: экран без товаров, кнопка «Продолжить» гаснет,
    и почему — неоткуда узнать. Возвращаем на первый шаг, заменяя запись в
    истории: «назад» тогда уводит туда, откуда человек пришёл, а не в
    только что покинутый тупик.
  */
  useEffect(() => {
    if (step > 1 && shopId === 0) navigate(STEP_PATHS[0], { replace: true });
  }, [step, shopId, navigate]);

  /*
    Приход с готовым магазином — из карточки магазина: /orders/new?shopId=5.
    Прежде это ставило шаг 2 начальным значением состояния; теперь шаг — это
    адрес, поэтому переход делается явно, тоже с заменой записи в истории.
  */
  useEffect(() => {
    if (initialShopId > 0 && step === 1) navigate(STEP_PATHS[1], { replace: true });
    // Только на первый показ: дальше человек ходит по шагам сам.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialShopId]);

  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const LABELS = lang === "uz" ? LABELS_UZ : LABELS_RU;

  /*
    Черновик: восстановить набранное при возвращении.

    На шаге «Товары» между кнопкой «Продолжить» и вкладками внизу всего 10
    точек. Промах пальцем по «Каталогу» или «Моим заказам» — и весь набранный
    заказ исчезал: возврат на «Заказ» открывал пустой первый шаг, ни вопроса
    «уйти?», ни следа набранного. То же делала перезагрузка страницы.

    Приход с готовым магазином из карточки (?shopId=5) черновик не трогает:
    человек только что назвал магазин явно, и подменять его прошлым набором
    нельзя.
  */
  /*
    Приход из корзины каталога (?fromCart=1) — как «Оформить» в мобилке:
    товары уже набраны, магазин выбирается первым шагом. Черновик прошлого
    набора здесь не поднимается — человек только что собрал заказ заново.

    Признак берётся из адреса один раз, на входе в мастер. Шаги ходят по адресам без ?fromCart, и признак, читаемый заново на каждой
    отрисовке, на «Итоге» был уже false: корзина после отправки не чистилась.
    Агент видел полную корзину, решал, что заказ не ушёл, и оформлял его ещё
    раз — два заказа и двойной резерв.
  */
  const [fromCart, setFromCart] = useState(() => searchParams.get("fromCart") === "1");
  /*
    Корзина кладётся в заказ один раз за показ мастера. Эффект может
    сработать снова — StrictMode гоняет его дважды, пользователь из useAuth
    может пропасть и вернуться, — и молча заменил бы всё, что агент добавил
    на шаге «Товары».
  */
  const cartApplied = useRef(false);
  useEffect(() => {
    if (!user || !fromCart || cartApplied.current) return;
    cartApplied.current = true;
    const lines = loadCart(user.id);
    if (lines.length === 0) return;
    // То же исключение из правила, что у черновика ниже: корзина привязана к
    // владельцу, а он известен только после ответа сервера.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems(cartToItems(lines));
    notify.info(t("Товары из корзины — выберите магазин", "Savatdagi tovarlar — do'konni tanlang"));
    // Только на первый показ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, fromCart]);

  useEffect(() => {
    if (!user || initialShopId > 0 || fromCart) return;
    const draft = loadDraft(user.id);
    if (!draft || !draftHasWork(draft)) return;
    /*
      Правило про setState в эффекте здесь снимается осознанно, а не по
      недосмотру.

      Начальным значением состояния черновик подставить нельзя: он привязан к
      владельцу, а личность приходит ответом сервера (auth.me, кука httpOnly),
      то есть на первом показе её ещё нет. Это ровно тот случай, который само
      правило и разрешает — приход данных из внешнего источника; отличие лишь
      в том, что источник отвечает один раз, и подписка выродилась в эффект.
    */
    /* eslint-disable react-hooks/set-state-in-effect */
    setShopId(draft.shopId);
    setShopName(draft.shopName);
    setItems(draft.items);
    setNotes(draft.notes);
    setDiscount(draft.discount);
    setPaymentMethod(draft.paymentMethod);
    setPromisedAt(draft.promisedAt ?? "");
    // Черновик из корзины: признак возвращается, чтобы корзина очистилась
    // после отправки. Сама корзина уже лежит в черновике — второй раз её не
    // раскладываем, иначе затёрли бы набранное после неё.
    if (draft.fromCart) { cartApplied.current = true; setFromCart(true); }
    /* eslint-enable react-hooks/set-state-in-effect */
    notify.info(t("Продолжаем набранный заказ", "Boshlangan buyurtma tiklandi"));
    // Только на первый показ: дальше правит человек, и перезаписывать его
    // ввод сохранённым — худшее, что можно сделать.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Сохраняем на каждое изменение. Запись крошечная и уходит в память
  // браузера, отдельно откладывать её незачем.
  useEffect(() => {
    if (!user) return;
    const draft = { shopId, shopName, items, notes, discount, paymentMethod, promisedAt, fromCart };
    if (draftHasWork(draft)) saveDraft(user.id, draft);
    else clearDraft(user.id);
  }, [user, shopId, shopName, items, notes, discount, paymentMethod, promisedAt, fromCart]);

  /*
    Цены — магазина, а не витрины.

    Корзина каталога приезжает с базовой ценой карточки, а заказ сервер
    считает по прайс-листам магазина (resolvePrices). Экран показывал одну
    сумму, заказ создавался на другую, офлайн-запись сохраняла неверный итог.
    Переоцениваем на отрисовке тем же запросом, что и каталог шага «Товары»
    (тот же ключ — второго запроса нет), и заново при смене магазина. Цену в
    мастере руками не правят — в заказ уходят только товар и количество, —
    поэтому переоцениваются все строки: и из корзины, и из черновика.

    Цена — при ЭТОМ количестве, а не при одной штуке. Каталог отдаёт цену
    при количестве 1, а сервер считает строку по ступени прайс-листа («от 10
    — 8500»): корзина, «Итог» и офлайн-итог показывали 10 000 за штуку, а
    заказ создавался по 8 500. Ступени приходят тем же ответом (tiers), и
    цену выбирает тот же priceAt, что и сервер, — на каждое количество.

    Без связи — копия цен ЭТОГО магазина: после перезагрузки живого ответа
    нет, и итог шёл по цене одной штуки мимо ступеней.
  */
  const { data: liveShopPrices } = trpc.product.listAll.useQuery({ shopId }, { enabled: shopId > 0 });
  const { data: shopPrices } = useShopPrices(shopId, liveShopPrices);
  const catalog = useMemo(() => new Map((shopPrices ?? []).map(p => [p.id, p])), [shopPrices]);
  const pricedItems = useMemo(() => {
    return items.map(i => {
      const p = catalog.get(i.productId);
      return p ? { ...i, unitPrice: priceAt(String(p.unitPrice), p.tiers, Number(i.quantity)) } : i;
    });
  }, [items, catalog]);

  /*
    «В прошлый раз» — среднее по трём последним заказам магазина (у агента —
    своим), order.repeatDraft. Агент набирал по памяти, сколько магазин
    брал; теперь число стоит у товара, а «Как в прошлый раз» кладёт всё
    разом. Без связи подсказки нет — заказ собирается как раньше.
  */
  const { data: repeatDraft } = trpc.order.repeatDraft.useQuery({ shopId }, { enabled: shopId > 0 });

  const invalidateOrderCaches = useInvalidateOrderCaches();
  const createOrder = trpc.order.create.useMutation({
    onSuccess: (created) => {
      sent();
      invalidateOrderCaches();
      // Заказ ушёл — черновику конец. Иначе следующий заход на «Заказ»
      // предложил бы продолжить только что отправленный.
      if (user) clearDraft(user.id);
      // И корзине каталога: её товары только что уехали этим заказом.
      if (user && fromCart) clearCart(user.id);
      /*
        Ждёт офиса — и почему: скидка, просрочка или обе. Причину даёт сервер
        (holdReason); без неё — как раньше, про скидку: старый ответ другой не знал.
      */
      if (created.held) {
        const why = "holdReason" in created && created.holdReason
          ? holdReasonText(created.holdReason, lang)
          : t("скидка выше порога", "chegirma chegaradan yuqori");
        notify.info(t(`Заказ оформлен и ждёт подтверждения офиса — ${why}`, `Buyurtma rasmiylashtirildi va ofis tasdig'ini kutmoqda — ${why}`));
      }
      else notify.success(t("Заказ создан!", "Buyurtma yaratildi!"));
      const role = user?.role;
      if (role === "ceo" || role === "operator" || role === "superadmin") {
        navigate("/orders");
      } else {
        navigate("/agent");
      }
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const canNext = () => {
    if (step === 1) return shopId > 0;
    if (step === 2) return items.some(i => i.productId > 0 && Number(i.quantity) > 0);
    return true;
  };

  const handleNext = () => {
    if (step < 3) { goToStep(step + 1); return; }

    const order = {
      shopId,
      // Ноль означает «не выбирали» — тогда заказ за создающим, как и раньше.
      agentId: agentId > 0 ? agentId : (user?.id ?? 0),
      items:   items
        .filter(i => i.productId > 0 && Number(i.quantity) > 0)
        .map(i => ({ productId: i.productId, quantity: i.quantity })),
      notes:         notes || undefined,
      discount:      discount || "0",
      paymentMethod,
      /*
        Местное время поля превращаем в мгновение здесь — один раз и в одном
        месте. Отправить «2026-09-11T18:00» как есть нельзя: на сервере оно
        прочиталось бы в его поясе и уехало бы на часы.
      */
      promisedDeliveryAt: promisedAt ? fromBizInput(promisedAt)?.toISOString() : undefined,
    };
    const payload = { ...order, idempotencyKey: keyOf(order) };

    if (!navigator.onLine) {
      if (!user) {
        notify.error(t("Сессия не найдена — войдите заново", "Sessiya topilmadi — qayta kiring"));
        return;
      }
      // Владелец записи. Без него запись увидит и отправит следующий, кто
      // войдёт на этом же компьютере, — а сервер поставит агентом его.
      /*
        Сумму кладём отдельным полем.

        В payload.items у позиции только productId и quantity — столько и надо
        серверу. Экран «Офлайн» считал по ним сумму как unitPrice × quantity и
        получал «не число сум» у КАЖДОГО сохранённого заказа: цены в записи
        нет. Агент не видел, на сколько заказ, — а это первое, что он хочет
        знать про то, что ещё не ушло.
      */
      const offlineTotal = pricedItems
        .filter(i => i.productId > 0 && Number(i.quantity) > 0)
        .reduce((sum, i) => sum + Number(i.unitPrice) * Number(i.quantity), 0);

      savePendingOrder({ ...payload, shopName, paymentMethod, total: offlineTotal }, user.id)
        .then(() => {
          // Заказ лёг в очередь — он больше не черновик.
          clearDraft(user.id);
          // И корзине конец: полная корзина говорит агенту «заказ не ушёл»,
          // он сохраняет его ещё раз, и при связи уезжают два.
          if (fromCart) clearCart(user.id);
          notify.success(t("Заказ сохранён офлайн", "Buyurtma oflayn saqlandi"));
          const role = user?.role;
          if (role === "ceo" || role === "operator" || role === "superadmin") {
            navigate("/orders");
          } else {
            navigate("/agent");
          }
        })
        .catch(() => notify.error(t("Ошибка сохранения", "Saqlashda xato")));
      return;
    }

    createOrder.mutate(payload);
  };

  const isOffline = typeof navigator !== "undefined" && !navigator.onLine;

  // Для панели снизу: сколько позиций и на какую сумму, чтобы корзину было
  // видно, не прокручивая список до конца.
  const validItems = pricedItems.filter(i => i.productId > 0 && Number(i.quantity) > 0);
  const cartSubtotal = validItems.reduce((s, i) => s + Number(i.unitPrice) * Number(i.quantity), 0);
  const toPay = cartSubtotal - calcDiscount(discount, cartSubtotal);
  const inOrder = t(`${validItems.length} ${plural(validItems.length, "товар", "товара", "товаров")}`, `${validItems.length} ta tovar`);

  /*
    Одна главная кнопка на экран. На телефоне она в панели над вкладками, на
    большом экране: у товаров — под итогом корзины, у магазина и итога — в
    полосе, прилипшей к низу. Раньше она стояла под всем каталогом.
  */
  const isPhone = useIsMobile();
  const nextInCart = step === 2 && !isPhone;
  const next = (
    <button type="button" data-testid="order-next" className="neo-btn-primary order-next" onClick={handleNext} disabled={!canNext() || createOrder.isPending}>
      {createOrder.isPending
        ? <><Loader2 size={17} className="animate-spin" />{t("Отправка…", "Yuborilmoqda…")}</>
        : step === 3
        ? <><Check size={18} />{t(isOffline ? "Сохранить офлайн" : "Подтвердить заказ",
              isOffline ? "Oflayn saqlash" : "Buyurtmani tasdiqlash")}</>
        : <>{t("Продолжить", "Davom etish")}<ArrowRight size={18} /></>}
    </button>
  );

  const wizard: OrderWizard = {
    shopId, shopName,
    setShop: (id, name) => { setShopId(id); setShopName(name); },
    items: pricedItems,
    /*
      Шаги видят строки уже по ступени, а в состояние и черновик ступень не
      пишется: возвращаем строкам ту цену, с которой они лежали (цена при 1).
      Иначе +/− на шаге «Товары» записывал 8 500 в черновик, и после
      перезагрузки без связи, когда каталога нет, строка на 2 шт так и
      считалась по ступени — офлайн-итог меньше, чем насчитает сервер.
    */
    setItems: next => setItems(prev => next.map(n => {
      if (!(n.productId > 0)) return n;
      // Цена магазина при 1 шт — лучшее, что можно сохранить на случай без связи.
      const base = catalog.get(n.productId);
      if (base) return { ...n, unitPrice: String(base.unitPrice) };
      const was = prev.find(o => o.productId === n.productId);
      return was ? { ...n, unitPrice: was.unitPrice } : n;
    })),
    notes, setNotes,
    promisedAt, setPromisedAt,
    discount, setDiscount,
    paymentMethod, setPaymentMethod,
    cartOpen, setCartOpen,
    cartFoot: nextInCart ? next : undefined,
    lastTime: repeatDraft?.lastTime,
    // Не выбирали — заказ за создающим (см. payload); список обязан это и показывать, а не «Выберите…».
    assignableAgents, agentId: agentId || (user?.id ?? 0), setAgentId,
  };

  return (
    <div className="page-stack order-page" data-step={step}>
      {/* Имя страницы на телефоне пишет шапка приложения, и стрелка назад —
          там же. «Назад» отдаёт шаг по истории, как системная кнопка: раньше
          она вычитала единицу из состояния, и две стрелки вели по-разному. */}
      <PageHead
        quiet title={t("Новый заказ", "Yangi buyurtma")}
        subtitle={step > 1 && shopName ? shopName : t("Магазин, товары и подтверждение", "Do'kon, tovarlar va tasdiqlash")}
        back={{ label: t("Назад", "Orqaga"), onClick: () => navigate(-1) }}
        badge={isOffline && <span className="state-pill" data-tone="warning" data-plain><WifiOff size={13} />{t("Офлайн", "Oflayn")}</span>}
      />

      <Steps current={step} labels={LABELS} note={step > 1 ? shopName : undefined} />

      {/* Просрочка магазина — заранее, с шага выбора: заказ встанет на решение офиса. */}
      {shopId > 0 && !isOffline && <OverdueNotice shopId={shopId} />}

      <div className="order-page-content">
        <Outlet context={wizard} />
      </div>

      {/* Панель с главной кнопкой: на телефоне закреплена над вкладками, на
          большом экране прилипает к низу страницы (order-action-bar). Итог на
          шаге «Товары» — кнопка: открывает корзину шторкой, не сдвигая каталог. */}
      {!nextInCart && (
        <div className="order-action-bar">
          {step === 2 && validItems.length > 0 && (
            <button
              type="button"
              data-testid="open-cart"
              aria-expanded={cartOpen}
              aria-label={t("Открыть корзину", "Savatni ochish")}
              onClick={() => setCartOpen(true)}
              className="order-action-bar-summary"
            >
              <i><ShoppingCart size={18} /></i>
              <span><small>{inOrder}<ChevronUp size={13} /></small><b>{fmt(cartSubtotal.toFixed(2))}</b></span>
            </button>
          )}
          {/* Большой экран: что выбрано — рядом с кнопкой. Телефону хватает кнопки во всю ширину. */}
          {step !== 2 && (
            <p>
              <small>{step === 1 ? t("Магазин", "Do'kon") : t(`К оплате · ${inOrder}`, `To'lovga · ${inOrder}`)}</small>
              <b>{step === 3 ? fmt(toPay.toFixed(2)) : shopName || t("Выберите из списка", "Ro'yxatdan tanlang")}</b>
            </p>
          )}
          {next}
        </div>
      )}
    </div>
  );
}
