import { useParams, useNavigate, useLocation } from "react-router";
import { useCan } from "@/hooks/useCan";
import { ShopVisitReports } from "@/components/plans/VisitReports";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { useCurrency } from "@/hooks/useCurrency";
import { useRef, useState, useMemo, useCallback } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { compressImage } from "@/lib/compress-image";
import { useConfirm } from "@/components/ConfirmDialog";
import { useLang } from "@/i18n";
import { STATUS } from "@/components/orders/theme-tokens";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { format } from "@/lib/business-time";
import {
  ArrowLeft, Phone, MapPin, Edit2, Plus,
  AlertCircle, Loader2, CheckCircle2, Trash2, ChevronRight, Camera, Archive, RotateCcw,
} from "lucide-react";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { ShopAvatar } from "@/components/shops/ShopAvatar";
import { TaxRequisitesFields } from "@/components/shops/TaxRequisitesFields";
import { isBadTaxId } from "@contracts/tax-requisites";
import { parseLocationFromUrl } from "@contracts/parse-location";
import { ShopStatement } from "@/components/shops/ShopStatement";
import { PremiumSelect } from "@/components/PremiumSelect";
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
    { val: "cash", ru: "Наличные", uz: "Naqd" }, { val: "card", ru: "Карта", uz: "Karta" }, { val: "transfer", ru: "Перевод", uz: "O'tkazma" },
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
  const [editing, setEditing]       = useState(() => new URLSearchParams(location.search).get("edit") === "gps");
  const [gpsText, setGpsText]       = useState<string | null>(null);
  const [showPayment, setShowPayment] = useState(false);
  const [editData, setEditData]     = useState<Record<string, unknown>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const { data: shop, isLoading, isLoadingError, refetch } = trpc.shop.getById.useQuery({ id: Number(id) }, { enabled: !!id });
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

  const updateShop = trpc.shop.update.useMutation({
    onSuccess: () => { utils.shop.getById.invalidate({ id: Number(id) }); setEditing(false); notify.success(t("Магазин обновлён", "Do'kon yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });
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

  return (
    <div className="max-w-2xl mx-auto space-y-4 animate-fade-up">
      <div key="confirm-dialog">{dialog}</div>
      <div key="payment-modal">
        {showPayment && <PaymentModal shopId={shop.id} shopName={shop.name} onClose={() => setShowPayment(false)} />}
      </div>

      {/* Навигация */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <button onClick={() => goBack()} className="neo-btn hidden md:flex items-center gap-2 py-1.5 px-3 text-sm">
          <ArrowLeft size={18} /><span className="text-sm">{t("Магазины", "Do'konlar")}</span>
        </button>
        <div className="flex gap-2 flex-wrap">
        {/* Заказ магазину — прямо отсюда; убранной в архив точке заказ не оформляют. */}
        {usesQuickOrder(user?.role) && !isArchived && <ShopOrderButtons shop={{ id: shop.id, name: shop.name }} />}
        {/* Магазин сдал товар после доставки: выбрать заказ → то же окно, что в карточке заказа. */}
        <ShopReturnButton shopId={shop.id} shopName={shop.name} />
        {canEdit && (
        <div className="flex gap-2">
          <button onClick={() => setEditing(v => !v)} className="neo-btn flex items-center gap-1.5 text-sm py-2">
            <Edit2 size={13} />{t("Изменить", "O'zgartirish")}
          </button>
          {canRemoveShop && (isArchived ? (
            <button onClick={() => restoreShopMutation.mutate({ id: Number(id) })}
              className="neo-btn flex items-center gap-1.5 text-sm py-2">
              <RotateCcw size={13} />{t("Вернуть в работу", "Ishga qaytarish")}
            </button>
          ) : (
            <button onClick={handleArchive} className="neo-btn flex items-center gap-1.5 text-sm py-2"
              title={t("Убрать из работы, сохранив историю", "Tarixni saqlab, ishdan olib qo'yish")}>
              <Archive size={13} />{t("В архив", "Arxivga")}
            </button>
          ))}
          {/* Стереть предлагаем, только когда стирать нечего. */}
          {canDeleteForever && (
            <button onClick={handleDeleteForever} className="btn-ghost flex items-center gap-1.5 text-sm text-danger"
              title={t("За точкой ничего не числится — можно удалить", "Do'kon zimmasida hech narsa yo'q — o'chirish mumkin")}>
              <Trash2 size={13} />
            </button>
          )}
        </div>
        )}
        </div>
      </div>

      {/* Карточка магазина */}
      <div className="neo-card p-5">
        {editing && canEdit ? (
          <div className="space-y-3">
            <p className="font-label text-[10px] text-primary tracking-wider">{t("РЕДАКТИРОВАНИЕ", "TAHRIRLASH")}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { key: "name",      ru: "Название",  uz: "Nomi"      },
                { key: "ownerName", ru: "Владелец",  uz: "Egasi"     },
                { key: "phone",     ru: "Телефон",   uz: "Telefon"   },
                { key: "address",   ru: "Адрес",     uz: "Manzil"    },
                { key: "city",      ru: "Город",     uz: "Shahar"    },
                { key: "district",  ru: "Район",     uz: "Tuman"     },
                // Пусто — без лимита: заказ «в долг» сверх лимита отказывается у прилавка.
                { key: "creditLimit", ru: "Кредитный лимит (пусто — без лимита)", uz: "Kredit limiti (bo'sh — limitsiz)" },
                // Своя отсрочка: крупной сети — 30 дней, ларьку — 7. Пусто — как в
                // настройках организации; по ней долг становится просрочкой.
                { key: "paymentGraceDays", ru: "Отсрочка оплаты, дней (пусто — как у организации)", uz: "To'lov muddati, kun (bo'sh — tashkilotdagidek)" },
              ].map(f => (
                <input key={f.key} className="neo-input"
                  aria-label={lang === "uz" ? f.uz : f.ru}
                  placeholder={lang === "uz" ? f.uz : f.ru}
                  defaultValue={(shop as Record<string, unknown>)[f.key] as string ?? ""}
                  onChange={e => setEditData((d: Record<string, unknown>) => ({ ...d, [f.key]: e.target.value }))} />
              ))}
            </div>
            {/*
              Координаты — точкой «41.55, 60.63» или ссылкой на карту (Яндекс,
              Google, Telegram). Без них магазина нет на карте продаж, и
              поставить их, кроме как при создании, было негде.
            */}
            <label className="block">
              <span className="font-label text-[10px] text-secondary tracking-wider block mb-1.5">{t("КООРДИНАТЫ", "KOORDINATALAR")}</span>
              <input className="neo-input w-full" data-testid="shop-gps-input"
                aria-label={t("Координаты", "Koordinatalar")}
                placeholder={t("41.5530, 60.6318 или ссылка на карту", "41.5530, 60.6318 yoki xarita havolasi")}
                defaultValue={shop.gpsLat && shop.gpsLng ? `${Number(shop.gpsLat)}, ${Number(shop.gpsLng)}` : ""}
                autoFocus={new URLSearchParams(location.search).get("edit") === "gps"}
                onChange={e => {
                  const raw = e.target.value;
                  setGpsText(raw);
                  const at = parseLocationFromUrl(raw);
                  setEditData((d: Record<string, unknown>) => {
                    const rest = { ...d };
                    delete rest.gpsLat;
                    delete rest.gpsLng;
                    return at ? { ...rest, gpsLat: at.lat.toFixed(8), gpsLng: at.lng.toFixed(8) } : rest;
                  });
                }} />
              {gpsText != null && gpsText.trim() !== "" && (
                <span style={{ display: "block", fontSize: 12, marginTop: 4, color: editData.gpsLat ? "var(--color-success-text)" : "var(--color-danger-text)" }}>
                  {editData.gpsLat
                    ? t(`Точка: ${Number(editData.gpsLat).toFixed(5)}, ${Number(editData.gpsLng).toFixed(5)}`, `Nuqta: ${Number(editData.gpsLat).toFixed(5)}, ${Number(editData.gpsLng).toFixed(5)}`)
                    : t("Не похоже на координаты — нужна точка «широта, долгота» или ссылка на карту", "Koordinataga o'xshamaydi — «kenglik, uzunlik» yoki xarita havolasi kerak")}
                </span>
              )}
            </label>
            <TaxRequisitesFields lang={lang}
              taxId={String(editData.taxId ?? shop.taxId ?? "")}
              vatPayer={Boolean(editData.vatPayer ?? shop.vatPayer)}
              onTaxId={v => setEditData((d: Record<string, unknown>) => ({ ...d, taxId: v }))}
              onVatPayer={v => setEditData((d: Record<string, unknown>) => ({ ...d, vatPayer: v }))} />
            {agents.length > 0 && (
              <div>
                <label className="font-label text-[10px] text-secondary tracking-wider block mb-1.5">
                  {t("АГЕНТ", "AGENT")}
                </label>
                <PremiumSelect
                  value={String((shop as Record<string, unknown>).agentId ?? "")}
                  onChange={v => setEditData((d: Record<string, unknown>) => ({ ...d, agentId: v ? Number(v) : null }))}
                  options={[
                    { value: "", label: t("Без агента", "Agentsiz") },
                    ...agents.map((a: { id: number; name: string }) => ({ value: String(a.id), label: a.name })),
                  ]}
                  width="100%"
                />
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={() => updateShop.mutate({ id: shop.id, ...editData })}
                disabled={updateShop.isPending || isBadTaxId(String(editData.taxId ?? "")) || (gpsText != null && gpsText.trim() !== "" && !editData.gpsLat)}
                className="neo-btn-primary flex items-center gap-2 disabled:opacity-40">
                {updateShop.isPending && <Loader2 size={14} className="animate-spin" />}
                {t("Сохранить", "Saqlash")}
              </button>
              <button onClick={() => setEditing(false)} className="neo-btn">{t("Отмена", "Bekor")}</button>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-4">
            {/* Photo with upload */}
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handlePhotoUpload}/>
            <div className={`relative group flex-shrink-0 ${canEdit ? "cursor-pointer" : ""}`}
                 onClick={canEdit ? () => fileRef.current?.click() : undefined}>
              {/* Та же плашка, что в списке: цвет выводится из номера точки, и
                  человек узнаёт карточку по ней, а не читает заголовок. Раньше
                  здесь стоял общий серый значок лавки — тот самый, от которого
                  список и рябил. */}
              <div className="w-24 h-24 overflow-hidden flex items-center justify-center"
                style={{ borderRadius: "26px", boxShadow: "var(--shadow-sm)", background: "var(--color-surface-light)" }}>
                {uploadPhoto.isPending ? <Loader2 size={28} className="animate-spin" style={{ color: "var(--color-primary-text)" }}/>
                  : <PhotoOrIcon src={shop.photoUrl} alt={shop.name} className="w-full h-full object-cover"
                      fallback={<ShopAvatar id={shop.id} name={shop.name} size={96} />} />}
              </div>
              {canEdit && (
              <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1" style={{ borderRadius: "26px" }}>
                <Camera size={18} color="#fff"/><span className="text-white text-[9px]">{t("Фото","Rasm")}</span>
              </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h1 className="font-display text-xl font-bold text-primary tracking-tight">{shop.name}</h1>
              <p className="text-secondary text-sm mt-0.5">{shop.ownerName ?? t("Владелец не указан", "Egasi ko'rsatilmagan")}</p>
              <div className="flex flex-wrap gap-4 mt-3">
                {shop.phone && (
                  <a href={`tel:${shop.phone}`} className="flex items-center gap-1.5 text-sm text-primary">
                    <Phone size={13} />{shop.phone}
                  </a>
                )}
                {(shop.city || shop.address) && (
                  <span className="flex items-center gap-1.5 text-sm text-secondary">
                    <MapPin size={13} />{[shop.address, shop.city, shop.district].filter(Boolean).join(", ")}
                  </span>
                )}
                {shop.taxId && (
                  <span className="text-sm text-secondary font-data" data-testid="shop-tax-view">
                    {shop.taxId.length === 14 ? t("ПИНФЛ", "JShShIR") : t("ИНН", "STIR")} {shop.taxId}
                    {shop.vatPayer ? ` · ${t("плательщик НДС", "QQS to'lovchisi")}` : ""}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Блок долга */}
      <div className="neo-card p-5"
        style={hasDebt ? { borderColor: "color-mix(in srgb, #d45050 35%, transparent)" } : undefined}>
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <p className="font-label text-[10px] tracking-wider mb-1"
              style={{ color: hasDebt ? "var(--color-danger-text)" : "var(--color-text-tertiary, #6b6760)" }}>
              {t("ТЕКУЩИЙ ДОЛГ", "JORIY QARZ")}
            </p>
            <div className="flex items-center gap-2">
              {hasDebt
                ? <AlertCircle size={18} className="text-danger" />
                : <CheckCircle2 size={18} className="text-success" />}
              <span className={`font-data text-3xl font-bold ${hasDebt ? "text-danger" : "text-success"}`}>
                {fmt(shop.debt ?? "0.00")}
              </span>
            </div>
            {!hasDebt && (
              <p className="text-xs mt-1 text-success">{t("Задолженности нет", "Qarz yo'q")}</p>
            )}
          </div>
          {/* shop.addPayment — operatorQuery. Долг супервайзер видит, но
              деньги в кассу принимает не он. */}
          {canTakeMoney && (
          <button data-testid="payment-open" onClick={() => setShowPayment(true)} className="neo-btn-primary flex items-center gap-2">
            <Plus size={15} />{t("Добавить платёж", "To'lov qo'shish")}
          </button>
          )}
        </div>

      </div>

      {/*
        Акт сверки вместо прежней «Истории платежей».

        Там показывались пять записей таблицы платежей — .slice(0, 5) от
        запроса, который и сам брал только двадцать последних, так что дальше
        пятой строки истории попросту не существовало. Отгрузок и возвратов в
        ней не было вовсе, а без них ряд платежей ничего не объясняет: долг
        растёт не от них. Здесь те же платежи, но с отгрузками, возвратами и
        остатком после каждой строки — и с бумагой, которую подписывают обе
        стороны.
      */}
      {/*
        Откуда долг и как идут продажи — рядом с выпиской и перед списком
        заказов: разговор с магазином начинается с «вы должны столько-то», а
        карточка показывала это одним числом без объяснения.
      */}
      {/*
        Светофор — сразу под долгом: «можно ли грузить» — первый вопрос,
        с которым открывают карточку, и ответ на него складывается из долга,
        просрочки, лимита и ритма заказов (components/shops/ShopLight).
      */}
      {/* Долг крупно — блоком выше; в цифрах светофора его не повторяем. */}
      <ShopLightPanel shopId={Number(id)} hideDebt />

      <ShopPriceList shopId={Number(id)} />

      <ShopMoney shopId={Number(id)} />

      <ShopStatement shopId={Number(id)} />

      {/* История заказов */}
      {shop.recentOrders && shop.recentOrders.length > 0 && (
        <div className="neo-card overflow-hidden">
          <div className="px-5 py-4" style={{ borderBottom: "1px solid var(--color-border, #d8d5cd)" }}>
            <p className="font-label text-[10px] text-primary tracking-wider">
              {t("ЗАКАЗЫ МАГАЗИНА", "DO'KON BUYURTMALARI")}
            </p>
          </div>
          <div className="divide-y" style={{ borderColor: "var(--color-border, #d8d5cd)" }}>
            {shop.recentOrders.slice(0, 10).map((o: { id: number; orderNumber: string; status: string; total: string; createdAt: string | Date }) => (
              <div key={o.id}
                className="flex items-center gap-3 px-5 py-3.5 cursor-pointer hover:bg-surface-light/40 transition-colors"
                onClick={() => navigate(`/orders/${o.id}`)}>
                <span className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ background: STATUS[o.status ?? ""]?.dot ?? "var(--color-border, #d8d5cd)" }} />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-data font-semibold text-primary">{o.orderNumber}</p>
                  <p className="text-xs text-secondary mt-0.5">
                    {labelled(ORDER_STATUS_LABEL, o.status, lang)} ·{" "}
                    {o.createdAt ? format(new Date(o.createdAt), "dd.MM.yyyy") : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-data text-sm font-bold text-primary">{fmt(o.total)}</span>
                  <ChevronRight size={14} className="text-secondary" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/*
        Что привозили с визитов в эту точку.

        Свёрнутым разделом: карточка магазина и так длинная, а вопрос «что у
        него на полке» задают не каждый раз. Отчёты собирал мерчандайзер, и до
        сих пор их не показывал ни один экран.
      */}
      <details className="neo-card" style={{ padding: 0 }}>
        <summary style={{
          cursor: "pointer", padding: "16px 20px", fontSize: "13px", fontWeight: 600,
          color: "var(--color-text-primary)", listStyle: "none",
        }}>
          {t("Отчёты о визитах — фото полки и чек-лист", "Tashrif hisobotlari — javon surati va ro'yxat")}
        </summary>
        <div style={{ padding: "0 20px 20px" }}>
          <ShopVisitReports shopId={Number(id)} lang={lang} />
        </div>
      </details>
    </div>
  );
}
