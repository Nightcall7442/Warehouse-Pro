import { useMemo, useState } from "react";
import { useCurrency } from "@/hooks/useCurrency";
import { trpc } from "@/providers/trpc";
import { useNavigate } from "react-router";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { AlertCircle, ChevronRight, Loader2, MapPin, Phone, Plus, PlusCircle, Search, Store } from "lucide-react";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useAuth } from "@/hooks/useAuth";
import { useOfflineCopy } from "@/hooks/useOfflineCopy";
import { AppModal } from "@/components/ui/AppModal";
import { ActionBar } from "@/components/ActionBar";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { plural } from "@/lib/plural";
import { useIsMobile } from "@/hooks/use-mobile";
import { ShopBrowser } from "@/components/phone/ShopBrowser";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { ShopLightDot } from "@/components/shops/ShopLight";
import { useShopLights } from "@/components/shops/shop-light-ui";
import { errorText } from "@/lib/error-text";

// ── Форма добавления магазина агентом ─────────────────────────────────────────
function AddShopModal({ onClose }: { onClose: () => void }) {
  const { lang } = useLang();
  const utils    = trpc.useUtils();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const [form, setForm] = useState({
    name: "", ownerName: "", phone: "", address: "", city: "", district: "", notes: "",
  });
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsCoords, setGpsCoords] = useState<{ lat: string; lng: string } | null>(null);

  const createMutation = trpc.agent.createShop.useMutation({
    onSuccess: () => {
      utils.agent.myShops.invalidate();
      notify.success(t("Магазин добавлен!", "Do'kon qo'shildi!"));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const captureGps = () => {
    if (!navigator.geolocation) { notify.error(t("GPS недоступен", "GPS mavjud emas")); return; }
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({
          lat: pos.coords.latitude.toFixed(8),
          lng: pos.coords.longitude.toFixed(8),
        });
        setGpsLoading(false);
        notify.success(t("GPS определён", "GPS aniqlandi"));
      },
      () => { notify.error(t("Не удалось определить GPS", "GPS aniqlanmadi")); setGpsLoading(false); }
    );
  };

  const handleSave = () => {
    if (!form.name.trim()) { notify.error(t("Введите название", "Nom kiriting")); return; }
    createMutation.mutate({
      ...form,
      gpsLat: gpsCoords?.lat,
      gpsLng: gpsCoords?.lng,
    });
  };

  // Окно с работой не закрывается промахом мимо панели: восемь полей и GPS
  // стирались одним неточным касанием.
  const dirty = Object.values(form).some(v => v.trim() !== "") || gpsCoords !== null;

  return (
    <AppModal
      open
      onClose={onClose}
      dirty={dirty}
      title={t("Новый магазин", "Yangi do'kon")}
      subtitle={t("Появится в вашем списке сразу", "Ro'yxatingizda darhol ko'rinadi")}
      maxWidth={560}
      footer={
        <>
          <button
            onClick={handleSave}
            disabled={createMutation.isPending || !form.name.trim()}
            className="neo-btn-primary tap flex-1 flex items-center justify-center gap-2 disabled:opacity-40"
          >
            {createMutation.isPending && <Loader2 size={14} className="animate-spin" />}
            {t("Добавить магазин", "Do'kon qo'shish")}
          </button>
          <button onClick={onClose} className="neo-btn tap px-4">
            {t("Отмена", "Bekor")}
          </button>
        </>
      }
    >
      <div className="doc-fields">
        <label className="field" data-wide="">
          <span>{t("Название *", "Nomi *")}</span>
          <input
            className="neo-input"
            placeholder={t("Название магазина", "Do'kon nomi")}
            value={form.name}
            onChange={e => setForm({ ...form, name: e.target.value })}
            autoFocus
          />
        </label>
        <label className="field">
          <span>{t("Владелец", "Egasi")}</span>
          <input
            className="neo-input"
            placeholder={t("Имя владельца", "Egasi ismi")}
            value={form.ownerName}
            onChange={e => setForm({ ...form, ownerName: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t("Телефон", "Telefon")}</span>
          <input
            className="neo-input"
            placeholder="+998 ..."
            type="tel"
            value={form.phone}
            onChange={e => setForm({ ...form, phone: e.target.value })}
          />
        </label>
        <label className="field" data-wide="">
          <span>{t("Адрес", "Manzil")}</span>
          <input
            className="neo-input"
            placeholder={t("Улица, дом", "Ko'cha, uy")}
            value={form.address}
            onChange={e => setForm({ ...form, address: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t("Город", "Shahar")}</span>
          <input
            className="neo-input"
            placeholder={t("Город", "Shahar")}
            value={form.city}
            onChange={e => setForm({ ...form, city: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t("Район", "Tuman")}</span>
          <input
            className="neo-input"
            placeholder={t("Район", "Tuman")}
            value={form.district}
            onChange={e => setForm({ ...form, district: e.target.value })}
          />
        </label>
        <button type="button" onClick={captureGps} disabled={gpsLoading} className="row-btn row-btn-tall" style={{ gridColumn: "1 / -1" }}>
          {gpsLoading
            ? <Loader2 size={16} className="animate-spin" />
            : <MapPin size={16} className={gpsCoords ? "text-success" : ""} />}
          {gpsCoords ? `GPS: ${gpsCoords.lat}, ${gpsCoords.lng}` : t("Определить GPS", "GPS aniqlash")}
        </button>
        <label className="field" data-wide="">
          <span>{t("Заметки", "Eslatmalar")}</span>
          <textarea
            className="neo-input resize-none"
            rows={2}
            placeholder={t("Дополнительная информация", "Qo'shimcha ma'lumot")}
            value={form.notes}
            onChange={e => setForm({ ...form, notes: e.target.value })}
          />
        </label>
      </div>

    </AppModal>
  );
}

// ── Main page ──────────────────────────────────────────────────────────────────
export default function AgentShops() {
  const [search, setSearch]       = useState("");
  const [showAdd, setShowAdd]     = useState(false);
  const { fmt }                   = useCurrency();
  const { lang }                  = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const { user }                  = useAuth();
  const { data: liveShops, isLoading, isLoadingError, refetch } = trpc.agent.myShops.useQuery();
  // Без связи — отложенная копия: без списка магазинов заказ не начать,
  // магазин выбирается первым шагом мастера.
  const { data: shops, fromCopy } = useOfflineCopy<typeof liveShops>("shops", liveShops);
  const navigate                   = useNavigate();
  const phone                      = useIsMobile();

  /*
    Свои магазины — первыми, остальные ниже.

    Раньше сюда приходили только закреплённые за агентом. Закрепление у
    большинства арендаторов не делали вовсе, и экран открывался пустым при
    том, что магазины в организации есть и агент их обслуживает. Теперь
    приходят все действующие, а закрепление превратилось из условия
    видимости в порядок: за свои агент отвечает, их и надо видеть сверху.
  */
  const filtered = shops
    ?.filter(s =>
      !search ||
      s.name?.toLowerCase().includes(search.toLowerCase()) ||
      s.ownerName?.toLowerCase().includes(search.toLowerCase())
    )
    .slice()
    .sort((a, b) => {
      const mine = (s: typeof a) => (s.agentId === user?.id ? 0 : 1);
      // При равенстве — по имени, чтобы порядок не плясал между обновлениями:
      // сервер отдаёт строки без ORDER BY.
      return mine(a) - mine(b) || (a.name ?? "").localeCompare(b.name ?? "", "ru");
    });
  // Рисуется сотня, дальше по кнопке; поиск выше идёт по всему списку.
  const win = useRenderWindow(filtered ?? [], search.trim().toLowerCase());
  // Светофоры нарисованного окна — одним запросом (телефон берёт свои в ShopBrowser).
  const shownIds = useMemo(() => (phone ? [] : win.shown.map(s => s.id)), [phone, win.shown]);
  const lights = useShopLights(shownIds);

  // Копия спасает и здесь: запрос не удался, но магазины с прошлого раза
  // на устройстве есть.
  if (isLoadingError && !shops?.length) return <QueryErrorFallback onRetry={refetch} />;

  /*
    Телефон — «Магазины» мобилки v8 (components/phone/ShopBrowser): поиск,
    территории, ближайшие; нажатие открывает карточку точки, тележка — новый
    заказ. Порядок «свои первыми» сохраняется внутри каждой территории.
  */
  if (phone) {
    const mineFirst = (shops ?? []).slice().sort((a, b) =>
      (a.agentId === user?.id ? 0 : 1) - (b.agentId === user?.id ? 0 : 1) || (a.name ?? "").localeCompare(b.name ?? "", "ru"));
    return (
      <>
        {showAdd && <AddShopModal onClose={() => setShowAdd(false)} />}
        <ShopBrowser
          shops={mineFirst}
          loading={isLoading}
          onOpen={id => navigate(`/agent/shops/${id}`)}
          onOrder={id => navigate(`/orders/new?shopId=${id}`)}
          onAdd={() => setShowAdd(true)}
          note={fromCopy ? (
            <p data-testid="shops-offline-copy" style={{ fontSize: 13, fontWeight: 600, color: "var(--color-warning-text)", margin: 0 }}>
              {t("Список с устройства — связи нет", "Ro'yxat qurilmadan — aloqa yo'q")}
            </p>
          ) : undefined}
        />
      </>
    );
  }

  const total = shops?.length ?? 0;
  const add = () => setShowAdd(true);
  return (
    <div className="page-stack">
      {showAdd && <AddShopModal onClose={() => setShowAdd(false)} />}
      <PageHead
        title={t("Магазины", "Do'konlar")}
        subtitle={isLoading ? t("Загружаем…", "Yuklanmoqda…") : (
          <>
            {total} {t(plural(total, "магазин", "магазина", "магазинов"), "ta do'kon")}
            {/* Список из отложенной копии — говорим об этом: магазин мог
                появиться или закрыться, пока связи не было. */}
            {fromCopy && (
              <span data-testid="shops-offline-copy" style={{ fontWeight: 600, color: "var(--color-warning-text)" }}>
                {" · "}{t("с устройства, связи нет", "qurilmadan, aloqa yo'q")}
              </span>
            )}
          </>
        )}
        actions={<ActionBar actions={[{ icon: Plus, label: t("Добавить магазин", "Do'kon qo'shish"), short: t("Добавить", "Qo'shish"), onClick: add, primary: true }]} />}
      />

      <div className="tool-row">
        <div className="relative w-full">
          <Search size={17} aria-hidden style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
          <input
            className="tool-search"
            placeholder={t("Поиск магазинов…", "Do'kon qidirish…")} data-hotkey-search=""
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="place-grid">
          {[0, 1, 2, 3, 4, 5].map(i => <div key={i} className="h-44 rounded-3xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />)}
        </div>
      ) : filtered?.length === 0 ? (
        <div className="empty-card">
          <Store size={36} />
          <p>{total === 0 ? t("Магазинов пока нет", "Hali do'kon yo'q") : t("Ничего не найдено", "Hech narsa topilmadi")}</p>
          <small>{total === 0
            ? t("Добавьте первый — он сразу появится в списке", "Birinchisini qo'shing — ro'yxatda darhol chiqadi")
            : t("Попробуйте другое название или имя владельца", "Boshqa nom yoki egasining ismini kiriting")}</small>
        </div>
      ) : (
        <div className="place-grid">
          {win.shown.map(shop => (
            <article key={shop.id} className="place-card">
              <button type="button" className="place-top" onClick={() => navigate(`/agent/shops/${shop.id}`)}>
                <KpiIcon icon={Store} color="amber" size={42} iconSize={19} />
                <span className="place-main">
                  <span className="place-name"><ShopLightDot light={lights.get(shop.id)} /><span>{shop.name}</span></span>
                  <small>{shop.ownerName ?? t("Владелец не указан", "Egasi ko'rsatilmagan")}</small>
                </span>
                <ChevronRight size={18} color="var(--color-text-tertiary)" className="flex-shrink-0" />
              </button>
              <div className="place-facts">
                {Number(shop.debt ?? 0) > 0 && <p data-tone="danger"><AlertCircle size={15} />{t("Долг", "Qarz")} {fmt(shop.debt)}</p>}
                {shop.address && <p><MapPin size={15} />{shop.address}</p>}
                {shop.phone && <p><Phone size={15} />{shop.phone}</p>}
              </div>
              <div className="place-actions">
                <button type="button" onClick={() => navigate(`/orders/new?shopId=${shop.id}`)} className="row-btn row-btn-main row-btn-tall">
                  <PlusCircle size={16} />{t("Новый заказ", "Yangi buyurtma")}
                </button>
                {shop.phone && (
                  <a href={`tel:${shop.phone}`} className="row-btn row-btn-tall" data-icon="" title={t("Позвонить", "Qo'ng'iroq")} aria-label={t(`Позвонить: ${shop.name}`, `Qo'ng'iroq: ${shop.name}`)}>
                    <Phone size={16} />
                  </a>
                )}
                {shop.gpsLat && shop.gpsLng && (
                  <a href={`https://maps.google.com/?q=${shop.gpsLat},${shop.gpsLng}`} target="_blank" rel="noopener noreferrer" className="row-btn row-btn-tall">
                    <MapPin size={16} />{t("Карта", "Xarita")}
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {win.hidden > 0 && (
        <button type="button" className="neo-btn tap w-full" onClick={win.more} data-testid="agent-shops-show-more">
          {t(`Показать ещё ${Math.min(win.step, win.hidden)} (осталось ${win.hidden})`, `Yana ${Math.min(win.step, win.hidden)} ko'rsatish (qoldi ${win.hidden})`)}
        </button>
      )}
    </div>
  );
}
