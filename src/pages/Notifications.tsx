import { useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notificationText } from "@/lib/notification-text";
import { useIsMobile } from "@/hooks/use-mobile";
import { PhoneNotifications } from "@/components/phone/PhoneNotifications";
import { bizDay, format, isBizToday, isBizYesterday } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { PageHead } from "@/components/PageHead";
import { ActionBar } from "@/components/ActionBar";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { BellOff, Check, CheckCheck, ChevronRight, CreditCard, Loader2, Settings, ShoppingCart, Warehouse } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Уведомления.
 *
 * Отбор и листание считает сервер: страница брала первые пятьдесят записей и
 * фильтровала их у себя, и вкладка «Платежи» писала «нет уведомлений», хотя они
 * были — просто не попали в первые пятьдесят.
 *
 * Вкладки показывают, сколько непрочитанного каждого рода: пустая вкладка без
 * числа не отличается от вкладки, где ничего не ждёт. Прочитать можно, не
 * открывая, — иначе после каждой строки приходилось возвращаться на страницу.
 */

type TypeKey = "order" | "payment" | "stock" | "system";

const TYPES: Record<TypeKey, { icon: LucideIcon; ink: string; label: { ru: string; uz: string } }> = {
  order:   { icon: ShoppingCart, ink: "var(--color-primary-text)", label: { ru: "Заказ",   uz: "Buyurtma" } },
  payment: { icon: CreditCard,   ink: "var(--color-success-text)", label: { ru: "Платёж",  uz: "To'lov" } },
  stock:   { icon: Warehouse,    ink: "var(--color-warning-text)", label: { ru: "Склад",   uz: "Ombor" } },
  system:  { icon: Settings,     ink: "var(--color-info-text)",    label: { ru: "Система", uz: "Tizim" } },
};

const TABS: Array<{ key: "all" | TypeKey; label: { ru: string; uz: string } }> = [
  { key: "all",     label: { ru: "Все",     uz: "Hammasi" } },
  { key: "order",   label: { ru: "Заказы",  uz: "Buyurtmalar" } },
  { key: "stock",   label: { ru: "Склад",   uz: "Ombor" } },
  { key: "payment", label: { ru: "Платежи", uz: "To'lovlar" } },
  { key: "system",  label: { ru: "Система", uz: "Tizim" } },
];

const PAGE = 30;

function ago(date: Date, lang: string): string {
  const sec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (sec < 60) return lang === "uz" ? "Hozirgina" : "только что";
  if (sec < 3600) return `${Math.floor(sec / 60)} ${lang === "uz" ? "daq" : "мин"}`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} ${lang === "uz" ? "soat" : "ч"}`;
  return format(date, "d MMM, HH:mm", { locale: dateLocale(lang) });
}

function dayTitle(date: Date, lang: string): string {
  if (isBizToday(date)) return lang === "uz" ? "Bugun" : "Сегодня";
  if (isBizYesterday(date)) return lang === "uz" ? "Kecha" : "Вчера";
  return format(date, "d MMMM yyyy", { locale: dateLocale(lang) });
}

/*
  На телефоне — экран мобилки v8 (components/phone/PhoneNotifications):
  владелец, 25.09.2026, «PWA точно как мобайл». Ниже — лента большого экрана
  с разделами по роду уведомлений.
*/
export default function Notifications() {
  const phone = useIsMobile();
  return phone ? <PhoneNotifications /> : <DesktopNotifications />;
}

function DesktopNotifications() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const navigate = useNavigate();
  const utils = trpc.useUtils();

  const [tab, setTab] = useState<"all" | TypeKey>("all");
  const [unreadOnly, setUnreadOnly] = useState(false);

  /*
    Листание по ключу, а не по номеру страницы.

    Продолжение — это идентификатор самой старой показанной записи. Пока
    человек читает, приходят новые уведомления; «страница 2» после этого
    повторила бы уже показанное, сдвинувшись на позицию вниз.

    Смена вкладки сама начинает ленту заново — отбор входит в ключ запроса, и
    сбрасывать накопленное руками не нужно.
  */
  const { data, isLoading, isLoadingError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } =
    trpc.notification.list.useInfiniteQuery(
      { type: tab === "all" ? undefined : tab, unreadOnly, limit: PAGE },
      { getNextPageParam: last => (last.hasMore ? last.items[last.items.length - 1]?.id : undefined) },
    );

  const { data: counts } = trpc.notification.counts.useQuery();

  const refresh = () => {
    utils.notification.list.invalidate();
    utils.notification.counts.invalidate();
    utils.notification.unreadCount.invalidate();
  };

  const markAllRead = trpc.notification.markAllRead.useMutation({ onSuccess: refresh });
  const markRead = trpc.notification.markRead.useMutation({ onSuccess: refresh });

  const items = useMemo(() => data?.pages.flatMap(p => p.items) ?? [], [data?.pages]);
  const unread = counts?.unread ?? 0;

  const open = (n: Item) => {
    if (!n.isRead) markRead.mutate({ id: n.id });
    if (n.link) navigate(n.link);
  };

  const days = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const n of items) {
      // Сутки — по Ташкенту, как у заголовков «Сегодня» / «Вчера».
      const key = bizDay(n.createdAt);
      (map.get(key) ?? map.set(key, []).get(key)!).push(n);
    }
    return [...map.values()];
  }, [items]);

  return (
    <div className="page-stack page-narrow">
      <PageHead quiet title={t("Уведомления", "Bildirishnomalar")}
        subtitle={unread > 0 ? `${unread} ${t("ждут внимания", "e'tibor kutmoqda")}` : counts && t("Всё прочитано", "Hammasi o'qilgan")}
        actions={unread > 0 && <ActionBar actions={[{ icon: CheckCheck, label: t("Прочитать все", "Hammasini o'qish"), onClick: () => markAllRead.mutate(), busy: markAllRead.isPending }]} />} />

      <div className="note-pick">
        <div className="tabs-strip">
          <div role="group" aria-label={t("Вид уведомлений", "Bildirishnoma turi")} className="range-pills">
            {TABS.map(tabItem => {
              const active = tab === tabItem.key;
              // Число на вкладке — это НЕПРОЧИТАННОЕ, а не всего: «всего» не подсказывает, куда идти.
              const n = tabItem.key === "all" ? unread : (counts?.byType?.[tabItem.key] ?? 0);
              return (
                <button type="button" key={tabItem.key} aria-pressed={active} onClick={() => setTab(tabItem.key)} className={"range-pill tap" + (active ? " active" : "")}>
                  {t(tabItem.label.ru, tabItem.label.uz)}
                  {n > 0 && <span className="note-count">{n > 99 ? "99+" : n}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <button type="button" className="tool-btn tool-btn-wide tap" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(v => !v)}>
          <Check size={16} />{t("Непрочитанные", "O'qilmaganlar")}
        </button>
      </div>

      {isLoadingError ? (
        <QueryErrorFallback onRetry={refetch} />
      ) : isLoading ? (
        <div className="list-stack">{[0, 1, 2, 3, 4].map(i => <div key={i} className="animate-pulse" style={{ height: 72, borderRadius: 18, background: "var(--color-surface-light)" }} />)}</div>
      ) : items.length === 0 ? (
        <Empty t={t} unreadOnly={unreadOnly} filtered={tab !== "all"} />
      ) : (
        <>
          <div className="table-card log-list">
            {days.map(group => (
              <section key={String(group[0].id)}>
                <h2 className="log-day">{dayTitle(new Date(group[0].createdAt), lang)}</h2>
                {group.map(n => <Row key={n.id} n={n} lang={lang} t={t} onOpen={() => open(n)} onRead={() => markRead.mutate({ id: n.id })} />)}
              </section>
            ))}
          </div>
          {hasNextPage && (
            <button type="button" onClick={() => fetchNextPage()} disabled={isFetchingNextPage} className="neo-btn note-more">
              {isFetchingNextPage && <Loader2 size={15} className="animate-spin" />}
              {t("Показать ещё", "Yana ko'rsatish")}
            </button>
          )}
        </>
      )}
    </div>
  );
}

type Item = {
  id: number;
  type: string;
  title: string;
  message: string | null;
  isRead: boolean;
  link: string | null;
  createdAt: Date | string;
};

/**
 * Строка ленты.
 *
 * Непрочитанное отмечено полосой у края и плотным заголовком: видно на просмотр
 * сверху вниз, не вчитываясь. Одной точки мало — её ищут глазами по всей ширине.
 */
function Row({ n, lang, t, onOpen, onRead }: {
  n: Item;
  lang: string;
  t: (ru: string, uz: string) => string;
  onOpen: () => void;
  onRead: () => void;
}) {
  const style = TYPES[(n.type as TypeKey)] ?? TYPES.system;
  const Icon = style.icon;
  const text = notificationText(n, lang);
  const opens = n.link ? {
    role: "link", tabIndex: 0, onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(); },
  } : { "data-still": "" };

  return (
    <div className="log-item">
      <div className="log-row note-row" data-unread={!n.isRead || undefined} {...opens}>
        <span className="icon-tile" style={{ "--tile": style.ink } as CSSProperties} aria-hidden><Icon size={18} /></span>
        <div className="log-text">
          <p><b>{text.title}</b></p>
          {text.message && <p>{text.message}</p>}
          <small><span style={{ color: style.ink }}>{style.label[lang === "uz" ? "uz" : "ru"]}</span> · {ago(new Date(n.createdAt), lang)}</small>
        </div>
        {/* Прочитать, НЕ открывая: иначе метку снимал бы только уход со страницы. */}
        {!n.isRead && (
          <button type="button" className="row-btn tap" onClick={e => { e.stopPropagation(); onRead(); }}
            aria-label={t("Отметить прочитанным", "O'qilgan deb belgilash")} title={t("Отметить прочитанным", "O'qilgan deb belgilash")}>
            <Check size={17} />
          </button>
        )}
        {n.link && <ChevronRight size={17} className="note-go" />}
      </div>
    </div>
  );
}

function Empty({ t, unreadOnly, filtered }: { t: (ru: string, uz: string) => string; unreadOnly: boolean; filtered: boolean }) {
  // Три разных пустоты. «Ничего нет» там, где просто отобрано не то, отправляет
  // человека искать поломку вместо того, чтобы снять отбор.
  const [title, hint] = unreadOnly
    ? [t("Непрочитанного нет", "O'qilmaganlar yo'q"), t("Всё разобрано. Снимите отбор, чтобы посмотреть прежние.", "Hammasi ko'rib chiqilgan. Avvalgilarini ko'rish uchun filtrni oling.")]
    : filtered
      ? [t("В этом разделе пусто", "Bu bo'limda bo'sh"), t("Выберите «Все», чтобы посмотреть остальные.", "Qolganlarini ko'rish uchun «Hammasi»ni tanlang.")]
      : [t("Уведомлений нет", "Bildirishnomalar yo'q"), t("Новый заказ, низкий остаток или платёж появятся здесь.", "Yangi buyurtma, kam qoldiq yoki to'lov shu yerda paydo bo'ladi.")];

  return (
    <div className="report-panel wage-empty">
      <BellOff size={30} />
      <p><b>{title}</b></p>
      <p>{hint}</p>
    </div>
  );
}
