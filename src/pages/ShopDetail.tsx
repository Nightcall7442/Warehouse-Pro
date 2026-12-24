import { useParams, useNavigate, useLocation } from "react-router";
import { useCan } from "@/hooks/useCan";
import { ShopVisitReports } from "@/components/plans/VisitReports";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { useCurrency } from "@/hooks/useCurrency";
import { useRef, useState, useMemo, useCallback, type CSSProperties } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { compressImage } from "@/lib/compress-image";
import { useConfirm } from "@/components/ConfirmDialog";
import { useLang } from "@/i18n";
import { STATUS } from "@/components/orders/theme-tokens";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { format } from "@/lib/business-time";
import {
  Phone, MapPin, Pencil, Plus, User, FileText, Images,
  Loader2, Trash2, ChevronDown, ChevronRight, Camera, Archive, RotateCcw, ShoppingCart,
} from "lucide-react";
import { ActionBar } from "@/components/ActionBar";
import { Amount } from "@/components/Amount";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { usePageTitle } from "@/lib/page-title";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { ShopAvatar } from "@/components/shops/ShopAvatar";
import { ShopEditForm } from "@/components/shops/ShopEditForm";
import { ShopStatement } from "@/components/shops/ShopStatement";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { ShopMoney } from "@/components/shops/ShopMoney";
import { ShopPriceList } from "@/components/shops/ShopPriceList";
import { useAuth } from "@/hooks/useAuth";
import { canOperate } from "@/lib/permissions";
import { AppModal, modalFieldLabel } from "@/components/ui/AppModal";
import { ShopOrderButtons } from "@/components/orders/RepeatOrderButtons";
import { usesQuickOrder } from "@/lib/quick-order";
import { ShopReturnButton } from "@/components/returns/WebReturn";
import { ShopLightPanel } from "@/components/shops/ShopLight";
import { errorText } from "@/lib/error-text";


// ── Форма платежа ─────────────────────────────────────────────────────────────
export function PaymentModal({ shopId, shopName, onClose }: { shopId: number; shopName: string; onClose: () => void }) {
  const [amount, setAmount] = useState("");
  const [type,   setType]   = useState<"payment" | "debt">("payment");
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");
  const [notes,  setNotes]  = useState("");
  // Метка этой попытки оплаты: одна на открытую форму. Второй клик по кнопке
  // или повтор после сорванной связи уходят с той же меткой, и сервер не
  // списывает долг дважды. Новая оплата — новое открытие формы, новая метка.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();

  const addPayment = trpc.shop.addPayment.useMutation({
    onSuccess: () => {
      // Всё, что на странице считает деньги магазина: карточка, долг и акт
      // сверки, история. Раньше обновлялась одна карточка, и долг под ней
      // показывал старую сумму до перезагрузки.
      utils.shop.invalidate();
      utils.dashboard.invalidate();
      notify.success(t("Платёж записан", "To'lov kiritildi"));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const amt = Number(amount);
  const valid = Number.isFinite(amt) && amt > 0;
  const options = [
    { val: "payment", labelRu: "Оплата — уменьшает долг", labelUz: "To'lov — qarzni kamaytiradi" },
    { val: "debt",    labelRu: "Начисление — увеличивает", labelUz: "Hisoblash — oshiradi" },
  ] as const;
  const methods = [
    { val: "cash", ru: "Наличные", uz: "Naqd" }, { val: "card", ru: "Карта", uz: "Karta" }, { val: "transfer", ru: "Перечисление", uz: "O'tkazma" },
  ] as const;
  const pick = (active: boolean) => `py-2.5 px-3 rounded-lg border text-xs font-medium text-left transition-all ${active ? "border-primary bg-primary/10 text-primary" : "border-border-subtle text-secondary hover:border-border-strong"}`;

  return (
    <AppModal open onClose={onClose} dirty={amount !== "" || notes !== ""} maxWidth={480}
      title={t("Платёж магазина", "Do'kon to'lovi")} subtitle={shopName}
      footer={<>
        <button
          data-testid="payment-submit"
          onClick={() => valid && addPayment.mutate({ shopId, amount, type, paymentMethod: method, notes: notes || undefined, idempotencyKey })}
          disabled={addPayment.isPending || !valid}
          className="neo-btn-primary flex-1 flex items-center justify-center gap-2 disabled:opacity-40">
          {addPayment.isPending && <Loader2 size={14} className="animate-spin" />}
          {t("Записать", "Kiritish")}
        </button>
        <button onClick={onClose} className="neo-btn px-5">{t("Отмена", "Bekor")}</button>
      </>}
    >
      <div className="grid grid-cols-2 gap-2">
        {options.map(o => (
          <button key={o.val} type="button" onClick={() => setType(o.val)} className={pick(type === o.val)} data-testid={`payment-type-${o.val}`}>
            {lang === "uz" ? o.labelUz : o.labelRu}
          </button>
        ))}
      </div>

      <div>
        <label className={modalFieldLabel}>{t("Сумма", "Summa")}</label>
        <input data-testid="payment-amount" type="text" inputMode="decimal"
          className="neo-input w-full font-data text-lg"
          placeholder="0" value={amount}
          onChange={e => setAmount(normalizeDecimalInput(e.target.value))} autoFocus />
      </div>

      {/* Способ оплаты — только у оплаты: начисление денег не двигает. Карта и
          перевод уходят «в пути» и ждут выписки; наличные офиса получены сразу. */}
      {type === "payment" && (
        <div>
          <label className={modalFieldLabel}>{t("Способ", "Usul")}</label>
          <div className="grid grid-cols-3 gap-2">
            {methods.map(m => (
              <button key={m.val} type="button" onClick={() => setMethod(m.val)} className={pick(method === m.val)} data-testid={`payment-method-${m.val}`}>
                {lang === "uz" ? m.uz : m.ru}
              </button>
            ))}
          </div>
        </div>
      )}

      <div>
        <label className={modalFieldLabel}>{t("Примечание", "Izoh")}</label>
        <input className="neo-input w-full" placeholder={t("Комментарий…", "Izoh…")}
          value={notes} onChange={e => setNotes(e.target.value)} />
      </div>
    </AppModal>
  );
}

// ── Главная страница магазина ─────────────────────────────────────────────────
export default function ShopDetail() {
  const { id }   = useParams<{ id: string }>();
  const { fmt }  = useCurrency();
  const { lang } = useLang();
  const navigate = useNavigate();
  const location = useLocation();

  /**
   * «Назад» — настоящий шаг назад по истории.
   *
   * Здесь собирался адрес списка руками: /shops?fromPage=…&search=…&city=…
   * &district=…. Четыре значения из девяти, которые список умеет
   * фильтровать, — и «только с долгом» в них не входило. Отсюда жалоба:
   * человек выбрал магазины с долгом, зашёл в магазин, нажал назад и попал в
   * общий список.
   *
   * Теперь состояние списка лежит в его собственном адресе (см.
   * hooks/useUrlState), поэтому переносить нечего: достаточно вернуться на
   * шаг назад, и список откроется ровно таким, каким был.
   *
   * Оговорка про прямой заход: если карточку открыли по ссылке из мессенджера
   * или обновили страницу, шага назад в нашем приложении нет — уводить
   * человека из приложения кнопкой «назад» нельзя. React Router помечает
   * такую первую запись ключом "default"; в этом случае идём в список.
   */
  const goBack = useCallback(() => {
    if (location.key !== "default") navigate(-1);
    else navigate("/shops");
  }, [location.key, navigate]);
  const { confirm, dialog } = useConfirm();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  // «Указать координаты» с карты продаж (?edit=gps) открывает карточку сразу в правке.
  const focusGps = new URLSearchParams(location.search).get("edit") === "gps";
  const [editing, setEditing]       = useState(focusGps);
  const [showPayment, setShowPayment] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const { data: shop, isLoading, isLoadingError, refetch } = trpc.shop.getById.useQuery({ id: Number(id) }, { enabled: !!id });
  usePageTitle(shop?.name);
  // Правка, платежи и фото — operatorQuery. Супервайзер карточку смотрит:
    // долг, историю платежей, заказы точки.
  const { user } = useAuth();
  const can = useCan();
  const canEdit = canOperate(user?.role);
  /*
    Убрать точку и принять деньги — два действия, которые арендатор закрывает
    оператору чаще прочих: первое стирает историю продаж, второе — касса.
  */
  const canRemoveShop = canEdit && can("shops.delete");
  const canTakeMoney  = canEdit && can("payments.accept");

  // Список агентов нужен только форме правки, и полный user.list открыт
  // руководителю и оператору — поэтому спрашиваем его лишь у тех, кто правит.
  const { data: usersData } = trpc.user.list.useQuery({ page: 1, pageSize: 100 }, { enabled: canEdit });
  const agents = useMemo(() => (usersData?.data ?? []).filter((u: { role: string }) => u.role === "agent"), [usersData?.data]);

  const uploadPhoto = trpc.shop.uploadPhoto.useMutation({
    onSuccess: () => { utils.shop.getById.invalidate({ id: Number(id) }); notify.success(t("Фото обновлено", "Rasm yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });
  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; if (!file) return;
    if (file.size > 10*1024*1024) { notify.error(t("Макс. 10 МБ", "Maks. 10 MB")); return; }
    try {
      const compressed = await compressImage(file);
      uploadPhoto.mutate({ shopId: Number(id), dataUrl: compressed });
    } catch { notify.error(t("Ошибка обработки изображения", "Rasmni qayta ishlashda xatolik")); }
    e.target.value = "";
  };

  /*
    Что за точкой числится — спрашиваем до того, как предложить действие.

    Это и решает, показывать ли «удалить насовсем». Прежде такая кнопка стояла
    всегда и делала одно из двух наугад: у точки с заказами внешний ключ не
    давал стереть строку, и она молча становилась неактивной; у точки без
    заказов удалялось всё — адрес, координаты, фотография, история визитов.
    Обещало окно при этом в обоих случаях «безвозвратно».

    Теперь стереть можно ровно то, за чем ничего не числится: дубль, который
    завёлся от повторного тапа по «Создать». Всё остальное уходит в архив.
  */
  const { data: trace } = trpc.shop.trace.useQuery({ id: Number(id) }, { enabled: Number.isFinite(Number(id)) });
  const isArchived = shop?.status === "inactive";
  const canDeleteForever = !!trace && trace.total === 0 && can("shops.delete");

  const archiveShop = trpc.shop.archive.useMutation({
    onSuccess: r => {
      goBack();
      notify.success(t("Магазин убран в архив", "Do'kon arxivga olindi")
        + (r.visits > 0 ? t(`. Снято визитов: ${r.visits}`, `. Olib tashlangan tashriflar: ${r.visits}`) : ""));
    },
    onError:   (e: { message: string }) => notify.error(errorText(e)),
  });
  const restoreShopMutation = trpc.shop.restore.useMutation({
    onSuccess: () => { utils.shop.getById.invalidate({ id: Number(id) }); notify.success(t("Магазин вернулся в работу", "Do'kon ishga qaytdi")); },
    onError:   (e: { message: string }) => notify.error(errorText(e)),
  });
  const deleteForever = trpc.shop.deleteForever.useMutation({
    onSuccess: () => { goBack(); notify.success(t("Магазин удалён", "Do'kon o'chirildi")); },
    onError:   (e: { message: string }) => notify.error(errorText(e)),
  });

  const handleArchive = async () => {
    const debt = Number(shop?.debt ?? 0);
    const ok = await confirm({
      title: t("Убрать магазин в архив?", "Do'kon arxivga olinsinmi?"),
      message: [
        t("Точка пропадёт из списков и карты, запланированные в неё визиты будут сняты. Заказы, оплаты и история остаются, вернуть можно в любой момент.",
          "Do'kon ro'yxatlardan va xaritadan yo'qoladi, unga rejalashtirilgan tashriflar olib tashlanadi. Buyurtmalar, to'lovlar va tarix saqlanadi, istalgan vaqtda qaytarish mumkin."),
        debt > 0
          ? t(`За точкой числится долг ${fmt(debt)} — он остаётся и из дебиторки не уходит.`,
              `Do'kon zimmasida ${fmt(debt)} qarz bor — u saqlanadi va qarzdorlardan chiqmaydi.`)
          : "",
      ].filter(Boolean).join(" "),
      confirmText: t("В архив", "Arxivga"),
    });
    if (ok) archiveShop.mutate({ ids: [Number(id)] });
  };

  const handleDeleteForever = async () => {
    const ok = await confirm({
      title: t("Удалить магазин насовсем?", "Do'kon butunlay o'chirilsinmi?"),
      message: t("За точкой ничего не числится — ни заказов, ни оплат, ни визитов. Строка будет стёрта, вернуть её нельзя.",
                 "Do'kon zimmasida hech narsa yo'q — na buyurtma, na to'lov, na tashrif. Yozuv o'chiriladi va qaytarilmaydi."),
      confirmText: t("Удалить насовсем", "Butunlay o'chirish"), danger: true,
    });
    if (ok) deleteForever.mutate({ id: Number(id) });
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading) return (
    <div className="space-y-4">
      <div className="h-8 w-48 bg-surface-light animate-pulse rounded" />
      <div className="h-40 bg-surface-light animate-pulse rounded-xl" />
      <div className="h-64 bg-surface-light animate-pulse rounded-xl" />
    </div>
  );
  if (!shop) return <div className="text-center py-20 text-secondary">{t("Магазин не найден", "Do'kon topilmadi")}</div>;

  const hasDebt = Number(shop.debt ?? 0) > 0;
  const place = [shop.address, shop.city, shop.district].filter(Boolean).join(", ");

  return (
    <div className="page-stack">
      {dialog}
      {showPayment && <PaymentModal shopId={shop.id} shopName={shop.name} onClose={() => setShowPayment(false)} />}

      <PageHead quiet title={shop.name} back={{ label: t("Магазины", "Do'konlar"), onClick: goBack }}
        badge={isArchived && <span className="state-pill" style={{ "--pill": "var(--color-text-secondary)" } as CSSProperties}>{t("В архиве", "Arxivda")}</span>}
        actions={
          <ActionBar actions={[
            canEdit && { icon: Pencil, label: t("Изменить", "O'zgartirish"), onClick: () => setEditing(v => !v), pressed: editing },
            canRemoveShop && (isArchived
              ? { icon: RotateCcw, label: t("Вернуть в работу", "Ishga qaytarish"), short: t("Вернуть", "Qaytarish"), onClick: () => restoreShopMutation.mutate({ id: Number(id) }) }
              : { icon: Archive, label: t("В архив", "Arxivga"), onClick: handleArchive, iconOnly: true, hint: t("В архив: убрать из работы, сохранив историю", "Arxivga: tarixni saqlab, ishdan olib qo'yish") }),
            // Стереть предлагаем, только когда стирать нечего.
            canEdit && canDeleteForever && { icon: Trash2, label: t("Удалить", "O'chirish"), onClick: handleDeleteForever, danger: true, iconOnly: true, hint: t("За точкой ничего не числится — можно удалить", "Do'kon zimmasida hech narsa yo'q — o'chirish mumkin") },
          ]}>
            {/* Заказ магазину — прямо отсюда; убранной в архив точке заказ не оформляют. */}
            {usesQuickOrder(user?.role) && !isArchived && <ShopOrderButtons shop={{ id: shop.id, name: shop.name }} />}
            {/* Магазин сдал товар после доставки: выбрать заказ → то же окно, что в карточке заказа. */}
            <ShopReturnButton shopId={shop.id} shopName={shop.name} />
          </ActionBar>
        } />

      {editing && canEdit && <ShopEditForm shop={shop} agents={agents} focusGps={focusGps} onDone={() => setEditing(false)} />}

      {/* Кто это и сколько должен — одним взглядом: с этого начинается разговор с магазином. */}
      <section className="section-card shop-hero">
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload} />
        <div className="shop-hero-photo" data-edit={canEdit || undefined} role={canEdit ? "button" : undefined} aria-label={canEdit ? t("Сменить фото магазина", "Do'kon rasmini almashtirish") : undefined}
          onClick={canEdit ? () => fileRef.current?.click() : undefined}>
          {/* Та же плашка, что в списке: цвет выводится из номера точки, и
              человек узнаёт карточку по ней, а не читает заголовок. */}
          <span>
            {uploadPhoto.isPending ? <Loader2 size={26} className="animate-spin" style={{ color: "var(--color-primary-text)" }} />
              : <PhotoOrIcon src={shop.photoUrl} alt={shop.name} className="w-full h-full object-cover" fallback={<ShopAvatar id={shop.id} name={shop.name} size={96} />} />}
          </span>
          {canEdit && <i><Camera size={14} /></i>}
        </div>
        <ul className="shop-hero-facts">
          <li><User size={15} />{shop.ownerName ?? t("Владелец не указан", "Egasi ko'rsatilmagan")}</li>
          {shop.phone && <li><a href={`tel:${shop.phone}`}><Phone size={15} />{shop.phone}</a></li>}
          {place && <li><MapPin size={15} />{place}</li>}
          {shop.taxId && (
            <li data-testid="shop-tax-view"><FileText size={15} />
              {shop.taxId.length === 14 ? t("ПИНФЛ", "JShShIR") : t("ИНН", "STIR")} {shop.taxId}{shop.vatPayer ? ` · ${t("плательщик НДС", "QQS to'lovchisi")}` : ""}
            </li>
          )}
        </ul>
        <div className="shop-hero-debt">
          <p>{t("Текущий долг", "Joriy qarz")}</p>
          <b data-tone={hasDebt ? "danger" : "success"}>{hasDebt ? <Amount value={Number(shop.debt)} /> : t("Долга нет", "Qarz yo'q")}</b>
          {/* shop.addPayment — operatorQuery. Долг супервайзер видит, но
              деньги в кассу принимает не он. */}
          {canTakeMoney && (
            <button type="button" data-testid="payment-open" onClick={() => setShowPayment(true)} className={editing ? "neo-btn" : "neo-btn-primary"}>
              <Plus size={16} />{t("Добавить платёж", "To'lov qo'shish")}
            </button>
          )}
        </div>
      </section>

      {/*
        Светофор — сразу под долгом: «можно ли грузить» — первый вопрос,
        с которым открывают карточку, и ответ на него складывается из долга,
        просрочки, лимита и ритма заказов (components/shops/ShopLight).
        Долг крупно — блоком выше; в цифрах светофора его не повторяем.
      */}
      <ShopLightPanel shopId={Number(id)} hideDebt />

      {/*
        Откуда долг и как идут продажи — рядом с последними заказами и перед
        актом: разговор с магазином начинается с «вы должны столько-то», а
        карточка показывала это одним числом без объяснения.
      */}
      <div className="shop-columns">
        <ShopMoney shopId={Number(id)} />
        <div className="shop-side">
          <ShopPriceList shopId={Number(id)} />
          {shop.recentOrders && shop.recentOrders.length > 0 && (
            <section className="section-card">
              <div className="section-card-head">
                <div className="card-title"><KpiIcon icon={ShoppingCart} color="blue" size={38} /><h2>{t("Заказы магазина", "Do'kon buyurtmalari")}</h2></div>
              </div>
              <div className="line-list">
                {shop.recentOrders.slice(0, 10).map((o: { id: number; orderNumber: string; status: string; total: string; createdAt: string | Date }) => (
                  <button key={o.id} type="button" className="line-row" onClick={() => navigate(`/orders/${o.id}`)}>
                    <i className="line-dot" style={{ background: STATUS[o.status ?? ""]?.dot ?? "var(--color-border)" }} />
                    <span><b>{o.orderNumber}</b><small>{[labelled(ORDER_STATUS_LABEL, o.status, lang), o.createdAt && format(new Date(o.createdAt), "dd.MM.yyyy")].filter(Boolean).join(" · ")}</small></span>
                    <b>{fmt(o.total)}</b>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/*
        Акт сверки — вместо прежней «Истории платежей» из пяти записей: те же
        платежи, но с отгрузками, возвратами и остатком после каждой строки —
        и с бумагой, которую подписывают обе стороны.
      */}
      <ShopStatement shopId={Number(id)} />

      {/*
        Что привозили с визитов в эту точку.

        Свёрнутым разделом: карточка магазина и так длинная, а вопрос «что у
        него на полке» задают не каждый раз. Отчёты собирал мерчандайзер, и до
        сих пор их не показывал ни один экран.
      */}
      <details className="section-card fold-card">
        <summary>
          <div className="card-title"><KpiIcon icon={Images} color="purple" size={38} />
            <div><h2>{t("Отчёты о визитах", "Tashrif hisobotlari")}</h2><p>{t("Фото полки и чек-лист", "Javon surati va ro'yxat")}</p></div>
          </div>
          <ChevronDown size={18} />
        </summary>
        <div className="section-card-body">
          <ShopVisitReports shopId={Number(id)} lang={lang} />
        </div>
      </details>
    </div>
  );
}
