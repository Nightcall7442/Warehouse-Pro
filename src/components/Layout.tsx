import { Suspense, memo, useState, useEffect, useCallback, useMemo } from "react";
import { AppBrand } from "@/components/brand/AppBrand";
import { SupportLine } from "@/components/brand/SupportLine";
import { useAppBrand } from "@/hooks/useAppBrand";
import { useLocation, useNavigate } from "react-router";
import { useAuth, hadSession } from "@/hooks/useAuth";
import { useLocationPing } from "@/hooks/useLocationPing";
import { useBackToOrders } from "@/hooks/useBackToOrders";
import { useNotifications } from "@/hooks/useNotifications";
import { NAV_ITEMS, activeMenuPath, navRows, pickActivePath, pageKey, type NavGroupKey } from "@/const";
import { GlobalSearch } from "@/components/GlobalSearch";
import { TrialBanner } from "@/components/TrialBanner";
import { blockedByServer } from "@/lib/subscription-block";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { DemoBanner } from "@/components/DemoBanner";
import { OfflineQueueBadge } from "@/components/OfflineQueueBadge";
import { useTheme } from "@/hooks/useTheme";
import { useIsTablet } from "@/hooks/use-width";
import { NavBadge } from "@/components/NavBadge";
import type { RailEntry } from "@/components/NavRail";
import { lazyWithRecovery } from "@/lib/stale-app-recovery";
import { useShownPageTitle } from "@/lib/page-title";
import { useLang } from "@/i18n";
import { ROLE_LABEL } from "@contracts/entity-labels";
import { trpc } from "@/providers/trpc";
import { ConsoleShell } from "@/components/superadmin/console/ConsoleShell";
import {
  LayoutDashboard, Store, Package, ClipboardList, Truck,
  Warehouse, BarChart3, Users, Settings, PlusCircle, MapPin,
  Calendar, LogOut, X, Moon, Sun, WifiOff, Scan, Activity, RotateCcw,
  TrendingUp, CreditCard, ChevronDown, ChevronRight, Bell, Zap, Wallet, LifeBuoy, BookOpen, Landmark, Shield, ShieldCheck,
  ShoppingCart, House, ShoppingBag, LayoutGrid, Clipboard, User, Map as MapIcon, Target, ArrowLeft, ScrollText,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const iconMap: Record<string, LucideIcon> = {
  LayoutDashboard, Store, Package, ClipboardList, Truck,
  Warehouse, BarChart3, Users, Settings, PlusCircle, MapPin,
  Calendar, WifiOff, Scan, Activity, TrendingUp, CreditCard, Zap, Wallet, LifeBuoy, Landmark, Shield, ShieldCheck,
  // «Возвраты» стояли в меню без значка: RotateCcw объявлен в const.ts, а сюда не попал.
  RotateCcw,
  // «Акт сверки» — тот же значок, что у блока акта в карточке магазина.
  ScrollText,
  // Группа «Продажи» (NAV_GROUPS).
  ShoppingCart,
  // Значки нижней панели — те же, что у вкладок мобилки (Feather: home,
  // shopping-bag, grid, clipboard, user, map, target); Lucide — его ветка.
  House, ShoppingBag, LayoutGrid, Clipboard, User, Map: MapIcon, Target,
};

/*
  Имя раздела в шапке и в хлебных крошках.

  Здесь стояли только русские слова, хотя приложение двуязычное: узбекский
  пользователь переключал язык, содержимое становилось узбекским, а над ним
  по-прежнему висело «Магазины». Заголовок виден всегда — это самая заметная
  надпись на экране.

  Узбекские слова взяты из словаря nav (src/i18n/uz.ts), где те же разделы
  давно названы для бокового меню: раздел не должен зваться в меню одним
  словом, а в шапке другим.
*/
type PageTitle = { ru: string; uz: string };

// item — как зовётся один документ раздела, пока страница не назвала его по имени (lib/page-title).
const PAGE_META: Record<string, { title: PageTitle; item?: PageTitle; parent?: PageTitle; parentPath?: string }> = {
  "/":                  { title: { ru: "Главная",       uz: "Bosh sahifa" } },
  "/dashboard":         { title: { ru: "Главная",       uz: "Bosh sahifa" } },
  "/courier":           { title: { ru: "Главная",       uz: "Bosh sahifa" } },
  "/reports":           { title: { ru: "Отчёты",        uz: "Hisobotlar" } },
  "/shops":             { title: { ru: "Магазины",      uz: "Do'konlar" }, item: { ru: "Магазин", uz: "Do'kon" } },
  "/products":          { title: { ru: "Товары",        uz: "Mahsulotlar" }, item: { ru: "Товар", uz: "Mahsulot" } },
  "/catalog":           { title: { ru: "Каталог",       uz: "Katalog" } },
  "/orders":            { title: { ru: "Заказы",        uz: "Buyurtmalar" }, item: { ru: "Заказ", uz: "Buyurtma" } },
  "/orders/new":        { title: { ru: "Новый заказ",   uz: "Yangi buyurtma" }, parent: { ru: "Заказы", uz: "Buyurtmalar" }, parentPath: "/orders" },
  "/warehouse":         { title: { ru: "Склад",         uz: "Ombor" } },
  "/returns": { title: { ru: "Возвраты", uz: "Qaytarishlar" } },
  "/audit-log":         { title: { ru: "Журнал действий", uz: "Harakatlar jurnali" } },
  "/control":           { title: { ru: "Контроль", uz: "Nazorat" } },
  "/arrivals":          { title: { ru: "Приходы",       uz: "Kirim" }, item: { ru: "Приход", uz: "Kirim" } },
  "/price-lists":       { title: { ru: "Прайс-листы",   uz: "Narx ro'yxatlari" }, item: { ru: "Прайс-лист", uz: "Narx ro'yxati" }, parentPath: "/settings?section=prices" },
  "/pnl":               { title: { ru: "P&L",           uz: "P&L" } },
  "/reconciliation":    { title: { ru: "Акт сверки",    uz: "Solishtirma dalolatnoma" } },
  "/salaries":          { title: { ru: "Зарплаты",      uz: "Ish haqi" } },
  "/users":             { title: { ru: "Пользователи",  uz: "Foydalanuvchilar" } },
  "/billing":           { title: { ru: "Биллинг",       uz: "To'lov" } },
  "/settings":          { title: { ru: "Настройки",     uz: "Sozlamalar" } },
  "/agent":             { title: { ru: "Мой день",      uz: "Mening kunim" } },
  "/agent/shops":       { title: { ru: "Магазины",      uz: "Do'konlar" }, item: { ru: "Магазин", uz: "Do'kon" } },
  "/agent/gps":         { title: { ru: "GPS",           uz: "GPS" }, parent: { ru: "Мой день", uz: "Mening kunim" }, parentPath: "/agent" },
  "/agent/plans":       { title: { ru: "Визиты",        uz: "Tashriflar" } },
  "/agent/debts":       { title: { ru: "Мои долги",     uz: "Mening qarzlarim" }, parent: { ru: "Мой день", uz: "Mening kunim" }, parentPath: "/agent" },
  // Отчёт о визите мерчендайзера открывают из плана — туда и стрелка.
  "/agent/visit":       { title: { ru: "Отчёт о визите", uz: "Tashrif hisoboti" }, parent: { ru: "Визиты", uz: "Tashriflar" }, parentPath: "/agent/plans" },
  "/deliveries":        { title: { ru: "Доставки",      uz: "Yetkazishlar" } },
  // «Карта» — как в нижней панели и в боковом меню: один экран назывался
  // тремя словами («Слежение», «Карта», «Слежение за агентами»).
  "/supervisor":        { title: { ru: "Карта",         uz: "Xarita" } },
  // «Планы» — вкладка нижней панели (как в мобилке), а не шаг из «Карты»: стрелки назад у неё нет.
  "/supervisor/plans":  { title: { ru: "Планы",         uz: "Rejalar" } },
  "/barcode":           { title: { ru: "Сканер",        uz: "Skaner" } },
  "/offline-orders":    { title: { ru: "Офлайн",        uz: "Oflayn" } },
  "/notifications":     { title: { ru: "Уведомления",   uz: "Bildirishnomalar" } },
  "/agent/kpi":         { title: { ru: "KPI",           uz: "KPI" } },
  "/support":           { title: { ru: "Поддержка",     uz: "Qo'llab-quvvatlash" } },
};

function usePageMeta(): { title: string; parent?: string; parentPath?: string } {
  const location = useLocation();
  const { lang } = useLang();
  // Язык выбирается здесь, а не в трёх местах вызова: иначе каждое из них
  // обязано знать про пару {ru, uz}, и одно из трёх однажды про неё забудет.
  const pick = (p: PageTitle) => (lang === "uz" ? p.uz : p.ru);

  // Шапка рисуется только на телефоне, а там /settings без раздела — это
  // вкладка «Профиль», как в мобилке (components/phone/PhoneProfile).
  if (location.pathname === "/settings" && !new URLSearchParams(location.search).get("section")) {
    return { title: pick({ ru: "Профиль", uz: "Profil" }) };
  }

  const exact = PAGE_META[location.pathname];
  if (exact) return { title: pick(exact.title), parent: exact.parent && pick(exact.parent), parentPath: exact.parentPath };

  /*
    Вложенный экран называется по БЛИЖАЙШЕМУ разделу, а не по первому
    сегменту: карточка магазина агента (/agent/shops/5) — это «Магазины» со
    стрелкой к ним, а не «Мой день».
  */
  const base = Object.keys(PAGE_META)
    .filter(k => k !== "/" && location.pathname.startsWith(k + "/"))
    .sort((a, b) => b.length - a.length)[0];
  const detail = base ? PAGE_META[base] : undefined;
  // Шаг мастера (/orders/new/items) — тот же «Новый заказ» с его же родителем, а не «Новый заказ / Новый заказ».
  if (base && detail) return { title: pick(detail.item ?? detail.title), parent: pick(detail.parent ?? detail.title), parentPath: detail.parentPath ?? base };

  // Заголовок неописанной страницы подставляет вызывающий — из вывески
  // арендатора, а не из названия системы.
  return { title: "" };
}

/** Глава руководства для роли: открываем сразу «свой» раздел, а не обложку. */
const MANUAL_CHAPTER: Record<string, string> = {
  ceo: "role-ceo", operator: "role-operator", supervisor: "role-supervisor",
  agent: "role-agent", courier: "role-courier", merchandiser: "role-merch", superadmin: "about",
};

/** Чат поддержки: открыт ли он организации и сколько ответов не прочитано. */
function useSupportChat() {
  const { data } = trpc.support.unread.useQuery(undefined, { refetchInterval: 60_000 });
  return { available: data?.available, unread: data?.count ?? 0 };
}

/**
 * Низ меню: уведомления, справка, поддержка, язык, тема и выход. Один и тот же
 * у полного меню и у окошка планшета (там колокольчик стоит в самой колонке).
 */
const MenuFoot = memo(function MenuFoot({ onClose, unreadCount = 0, withBell = true }: { onClose?: () => void; unreadCount?: number; withBell?: boolean }) {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const { lang, setLang, t } = useLang();
  const navigate = useNavigate();
  const role     = user?.role ?? "agent";
  /*
    Поддержка живёт в нижнем блоке, а не в списке разделов.

    Сначала она стояла пунктом меню — и это было неверно дважды. Список выше
    это разделы склада: заказы, товары, отчёты; разговор с нами к ним не
    относится, как не относятся уведомления. К тому же список у директора уже
    не помещается и прокручивается, а пункт был приписан в самый низ — то
    есть за краем видимого.

    Внизу он стоит рядом с уведомлениями, и это верное соседство: и то и
    другое — личное, а не про склад. Признак доступности отдаёт сервер (чат
    входит в Exclusive), поэтому запрос остаётся: в статичной карте NAV_ITEMS
    его держать было нельзя — тариф меняется на ходу, а карта собирается один
    раз при загрузке модуля.
  */
  const support = useSupportChat();
  /*
    «Справка» — руководство дистрибьютора внутри продукта. Выдаётся владельцем
    платформы организации отдельно (платная книга), поэтому признак идёт с
    сервера, как и у поддержки. Открывается на главе своей роли и на своём языке.
  */
  const { data: manual } = trpc.tenant.manualAccess.useQuery(undefined, { staleTime: 5 * 60_000 });
  const manualHref = `/manual/#${lang}/${MANUAL_CHAPTER[role] ?? "about"}`;
  const themeLabel = theme === "dark"
    ? (lang === "uz" ? "Yorug' mavzu" : "Светлая тема")
    : (lang === "uz" ? "Qorong'i mavzu" : "Тёмная тема");
  const go = (path: string) => { navigate(path); onClose?.(); };

  return (
    <div className="menu-foot">
      {withBell && (
        <button type="button" onClick={() => go("/notifications")} className="menu-foot-btn">
          <Bell size={17} />
          <span className="truncate max-w-full">{t("nav.notifications")}</span>
          <span className="ml-auto"><NavBadge n={unreadCount} /></span>
        </button>
      )}
      {(manual?.available || support.available) && (
        <div className="flex gap-2">
          {manual?.available && (
            <a href={manualHref} target="_blank" rel="noopener" className="menu-foot-btn">
              <BookOpen size={16} />
              <span className="truncate max-w-full">{t("nav.manual")}</span>
            </a>
          )}
          {/* Непрочитанные ответы поддержки — свой счётчик, а не общий колокольчик:
              ответ на свой вопрос ждут иначе, чем уведомление о чужом заказе. */}
          {support.available && (
            <button type="button" onClick={() => go("/support")} className="menu-foot-btn">
              <LifeBuoy size={16} />
              <span className="truncate max-w-full">{t("nav.support")}</span>
              <NavBadge n={support.unread} />
            </button>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <div className="seg menu-foot-lang" role="group" aria-label={lang === "uz" ? "Til" : "Язык"}>
          {(["ru", "uz"] as const).map(l => (
            <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l}>{l === "ru" ? "РУС" : "UZB"}</button>
          ))}
        </div>
        <button type="button" onClick={toggle} className="menu-foot-btn menu-foot-icon" aria-label={themeLabel} title={themeLabel}>
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button type="button" onClick={logout} className="menu-foot-btn menu-foot-exit">
          <LogOut size={15} />
          <span>{t("nav.logout")}</span>
        </button>
      </div>
      <SupportLine />
    </div>
  );
});

const NavRail = lazyWithRecovery(() => import("@/components/NavRail"));

/** Меню планшета — те же разделы и группы узкой колонкой (components/NavRail). */
const TabletMenu = memo(function TabletMenu({ unreadCount }: { unreadCount: number }) {
  const { user } = useAuth();
  const { lang, t } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const role = user?.role ?? "agent";
  const support = useSupportChat();
  const items = useMemo(() => NAV_ITEMS[role] ?? [], [role]);
  const activePath = activeMenuPath(items, location.pathname);
  const entries: RailEntry[] = navRows(items, location.pathname, null).map(row => row.kind === "group"
    ? {
        key: row.key, label: t(row.labelKey), icon: iconMap[row.icon], active: row.active, testId: `rail-group-${row.key}`,
        children: items.filter(i => i.group === row.key).map(i => ({ key: i.path, label: t(i.labelKey), active: i.path === activePath, onClick: () => navigate(i.path) })),
      }
    : { key: row.item.path, label: t(row.item.labelKey), icon: iconMap[row.item.icon], active: row.active, onClick: () => navigate(row.item.path) });
  const roleName = ROLE_LABEL[role as keyof typeof ROLE_LABEL]?.[lang] ?? role;
  return (
    <Suspense fallback={null}>
      <NavRail
        mark={<AppBrand size={38} markOnly />}
        label={lang === "uz" ? "Bo'limlar" : "Разделы"}
        entries={entries}
        bell={{ key: "bell", label: t("nav.notifications"), icon: Bell, active: location.pathname === "/notifications", badge: unreadCount, onClick: () => navigate("/notifications") }}
        account={{
          name: user?.name ?? "User", note: [roleName, user?.email].filter(Boolean).join(" · "), badge: support.unread,
          label: lang === "uz" ? "Profil, til va chiqish" : "Профиль, язык и выход",
          body: close => <MenuFoot onClose={close} withBell={false} />,
        }}
      />
    </Suspense>
  );
});

// ── Desktop sidebar ───────────────────────────────────────────────────────────
const Sidebar = memo(function Sidebar({ onClose, unreadCount = 0 }: { onClose?: () => void; unreadCount?: number }) {
  const { user } = useAuth();
  const { lang, t } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const role     = user?.role ?? "agent";
  const items = useMemo(() => NAV_ITEMS[role] ?? [], [role]);
  /*
    Группы меню. undefined — раскрыта та группа, где человек сейчас; клик по
    заголовку открывает другую или сворачивает текущую. Переход на другую
    страницу возвращает правило «где я — там раскрыто».
  */
  // Сброс — прямо при отрисовке по смене адреса, без эффекта (как окно строк на складе).
  const [open, setOpen] = useState<{ path: string; group: NavGroupKey | null | undefined }>({ path: location.pathname, group: undefined });
  if (open.path !== location.pathname) setOpen({ path: location.pathname, group: undefined });
  const openGroup = open.path === location.pathname ? open.group : undefined;
  const setOpenGroup = (group: NavGroupKey | null) => setOpen({ path: location.pathname, group });
  const rows = useMemo(() => navRows(items, location.pathname, openGroup), [items, location.pathname, openGroup]);

  return (
    <div className="flex flex-col h-full sidebar-collapse-transition" style={{ background: "var(--color-surface, #efedea)" }}>
      {/* Logo.

          Тот же приём, что у MobileHeader выше: высота растёт на
          safe-area-inset-top вместо паддинга поверх жёсткой высоты. Этот блок
          используется дважды — в мобильном выдвижном меню, где панель стоит
          от самого верха экрана (fixed inset-0), и в неподвижной боковой
          панели на десктопе, у которой сверху и так есть отступ 16px. На
          десктопе inset-top всегда 0, так что там ничего не меняется; правка
          нужна только мобильному меню, где без неё крестик закрытия в
          установленном PWA утыкается под вырез или Dynamic Island — тапнуть
          по нему получается не с первого раза. */}
      <div
        className="flex items-center px-5 gap-3"
        style={{ height: "calc(64px + env(safe-area-inset-top, 0px))", paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <AppBrand size={36} className="flex-shrink-0" />
        {onClose && (
          <button onClick={onClose} className="ml-auto md:hidden neo-btn-icon" style={{ width: "36px", height: "36px" }}>
            <X size={18} />
          </button>
        )}
      </div>

      {/* Своего места в меню поиску не нужно: кнопка спрятана (см. GlobalSearch), а пустая строка под неё отнимала высоту у разделов. */}
      <GlobalSearch />

      {/* User info */}
      <div className="px-4 pt-1 pb-2">
        <div className="neo-card-sm" style={{ padding: "12px 14px" }}>
          <div className="flex items-center gap-3">
            <div
              className="avatar-premium flex-shrink-0"
              style={{ background: "var(--color-primary-subtle)", color: "var(--color-primary-text)" }}
            >
              {(user?.name ?? "U")[0].toUpperCase()}
            </div>
            <div className="min-w-0">
              <p style={{ fontSize: "13px", fontWeight: 600, color: "var(--color-text-primary, #2b2a28)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user?.name ?? "User"}</p>
              {/* Роль — словом на языке интерфейса, а не «CEO» капсом фирменным цветом: это подпись, не событие. */}
              <span style={{ fontSize: "11px", fontWeight: 500, color: "var(--color-text-secondary)" }}>{ROLE_LABEL[role as keyof typeof ROLE_LABEL]?.[lang] ?? role}</span>
            </div>
          </div>
          {user?.email && (
            <p style={{ fontSize: "10.5px", color: "var(--color-text-tertiary, #6b6760)", opacity: 0.85, margin: "6px 0 0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{user.email}</p>
          )}
        </div>
      </div>

      {/*
        Селектора склада здесь больше нет. Он стоял в меню как глобальный, а
        слушала его одна страница — «Склад»; каталог, заказы и отчёты считали
        основной склад. Владелец (16.09.2026): при одном складе — ничего не
        показывать, при нескольких — выбор на самой странице склада.
      */}
      {/* Navigation */}
      <nav className="flex-1 py-2 overflow-y-auto premium-scrollbar">
        {rows.map(row => {
          if (row.kind === "group") {
            const Icon = iconMap[row.icon];
            const Chevron = row.open ? ChevronDown : ChevronRight;
            return (
              <button
                key={`group:${row.key}`}
                type="button"
                aria-expanded={row.open}
                onClick={() => setOpenGroup(row.open ? null : row.key)}
                className={`sidebar-nav-item ${row.active ? "active" : ""}`}
                data-testid={`nav-group-${row.key}`}
              >
                {Icon && <Icon size={18} strokeWidth={row.active ? 2.5 : 1.5} />}
                <span>{t(row.labelKey)}</span>
                <Chevron size={14} style={{ marginLeft: "auto", opacity: 0.55 }} aria-hidden />
              </button>
            );
          }
          const { item, active, nested } = row;
          const Icon = iconMap[item.icon];
          return (
            <button
              key={item.path}
              onClick={() => { navigate(item.path); onClose?.(); }}
              className={`sidebar-nav-item ${active ? "active" : ""}${nested ? " nested" : ""}`}
            >
              {!nested && Icon && <Icon size={18} strokeWidth={active ? 2.5 : 1.5} />}
              <span>{t(item.labelKey)}</span>
            </button>
          );
        })}
      </nav>

      <MenuFoot onClose={onClose} unreadCount={unreadCount} />
    </div>
  );
});

// ── Mobile header ─────────────────────────────────────────────────────────────
const MobileHeader = memo(function MobileHeader({ onMenuClick, unreadCount }: { onMenuClick: () => void; unreadCount: number }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { lang }  = useLang();
  const meta     = usePageMeta();
  const docName  = useShownPageTitle();
  const { name: appName } = useAppBrand();
  const hasParent = !!meta.parent;
  // Карточка заказа: стрелка ведёт к тому же списку, что и «Назад» в самой
  // карточке (на телефоне та спрятана — эта стрелка и есть «Назад»).
  const backToOrders = useBackToOrders();
  const isOrderCard = /^\/orders\/\d+$/.test(location.pathname);

  /*
   * Высота растёт на safe-area-inset-top, а не просто получает padding-top:
   * с жёсткой высотой (box-sizing: border-box из preflight) паддинг сверху
   * отъедал бы место у иконок, а на iPhone с вырезом или Dynamic Island
   * (inset доходит до 59px) содержимое сплющилось бы почти в ноль. Тот же
   * приём, что и у отступа под нижнюю навигацию несколькими строками ниже
   * (calc(60px+env(safe-area-inset-bottom,0px))) — только сверху.
   *
   * Без этого шапка пряталась под часами и вырезом iPhone, но только в
   * установленном PWA (display: standalone): apple-mobile-web-app-status-bar-style
   * стоит black-translucent, а это режим, где страница рисуется ПОД строкой
   * состояния. В обычной вкладке Safari браузер сам добавляет свою полосу
   * сверху, и бага не видно — отсюда путаница «в браузере нормально, в
   * установленном приложении криво». Агентов бьёт сильнее прочих ролей:
   * именно их подталкивают ставить приложение на экран ради офлайн-режима
   * (см. InstallPrompt.tsx), то есть именно они чаще всего в standalone.
   *
   * Вид — как PageHeader мобилки v8 (владелец, 24.09.2026: «PWA точно как
   * мобайл»): заголовок слева жирным, круглые кнопки 36 на поверхности,
   * холст под шапкой и линия снизу. Заголовок по центру тонким шрифтом
   * читался как чужой сайт в браузере, а не как приложение.
   */
  const roundBtn = "neo-btn-icon flex-shrink-0 relative";
  const roundSize = { width: 36, height: 36, borderRadius: 999 };
  return (
    <header className="md:hidden flex items-center px-3 sticky top-0 z-40 gap-2.5 mobile-header-premium h-[calc(56px+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)]">
      {hasParent ? (
        <button
          // На шагах мастера заказа стрелка возвращает на ШАГ, а не выбрасывает
          // из заказа: набранное живёт в родителе, и шаги — это история.
          onClick={() => (isOrderCard ? backToOrders() : location.pathname.startsWith("/orders/new/") ? navigate(-1) : navigate(meta.parentPath!))}
          className={roundBtn} style={roundSize} aria-label={lang === "uz" ? "Orqaga" : "Назад"}>
          <ArrowLeft size={18} color="var(--color-text-primary)" />
        </button>
      ) : (
        <button onClick={onMenuClick} className={roundBtn} style={roundSize} aria-label={lang === "uz" ? "Menyu" : "Меню"}>
          <div className="flex flex-col gap-[4px]">
            <span className="block w-[16px] h-[1.75px] rounded" style={{ background: "var(--color-text-primary)" }} />
            <span className="block w-[16px] h-[1.75px] rounded" style={{ background: "var(--color-text-primary)" }} />
            <span className="block w-[12px] h-[1.75px] rounded" style={{ background: "var(--color-text-primary)" }} />
          </div>
        </button>
      )}

      <div className="flex-1 min-w-0">
        <p className="truncate" style={{ fontSize: "20px", fontWeight: 800, lineHeight: 1.2, letterSpacing: "-0.02em", color: "var(--color-text-primary)", margin: 0 }}>
          {(hasParent && docName) || meta.title || appName}
        </p>
        {hasParent && (
          <p className="truncate" style={{ fontSize: "11.5px", lineHeight: 1.3, color: "var(--color-text-tertiary)", margin: 0 }}>{meta.parent}</p>
        )}
      </div>

      <OfflineQueueBadge />

      <button onClick={() => navigate("/notifications")} className={roundBtn} style={roundSize} aria-label={lang === "uz" ? "Bildirishnomalar" : "Уведомления"}>
        <Bell size={17} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full text-white text-[10px] font-bold flex items-center justify-center px-1" style={{ background: "var(--color-danger-strong)" }}>
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
    </header>
  );
});

// ── Mobile bottom navigation ──────────────────────────────────────────────────
const BOTTOM_NAV: Record<string, Array<{ ru: string; uz: string; path: string; icon: string; exact?: boolean }>> = {
  // Суперадмина здесь нет: у консоли платформы свои вкладки внизу —
  // «Обзор», «Организации», «Обращения», «Ещё» (superadmin/console/nav.ts).
  /*
    Надзорные роли — вкладки мобилки (src/lib/tabs.ts в Warehouse-Pro-Mobile):
    Главная, Карта, Планы, Магазины. Владелец, 25.09.2026: «все сделай
    абсолютно» — в ответ на «4 вкладки, как в мобилке?». Заказы, склад, отчёты
    и KPI — в боковом меню, оно на телефоне за кнопкой «Меню».

    Главная — /dashboard: туда ведёт «/» (pages/Home.tsx), и на телефоне там
    рисуется главная мобилки (components/phone/OversightHome).
  */
  ceo: [
    { ru: "Главная",   uz: "Bosh sahifa", path: "/dashboard",        icon: "House", exact: true },
    { ru: "Карта",     uz: "Xarita",      path: "/supervisor",       icon: "Map", exact: true },
    { ru: "Планы",     uz: "Rejalar",     path: "/supervisor/plans", icon: "Calendar" },
    { ru: "Магазины",  uz: "Do'konlar",   path: "/shops",            icon: "ShoppingBag" },
  ],
  /*
    Оператору мобилка даёт «Главная, Планы, Магазины», но сервер ему не отдаёт
    ни главную руководителя (dashboard.* — директор и супервайзер), ни планы
    (agent.createPlans — они же): вкладка с отказом хуже отсутствующей — то
    же правило, что в tabs.ts мобилки для карты. Его главная — заказы (туда
    ведёт «/»), рядом магазины, склад и профиль.
  */
  operator: [
    { ru: "Заказы",   uz: "Buyurtmalar", path: "/orders",    icon: "Clipboard" },
    { ru: "Магазины", uz: "Do'konlar",   path: "/shops",     icon: "ShoppingBag" },
    { ru: "Склад",    uz: "Ombor",       path: "/warehouse", icon: "Warehouse" },
    { ru: "Профиль",  uz: "Profil",      path: "/settings",  icon: "User" },
  ],
  // Панель агента — ровно вкладки мобильного приложения (владелец, 24.09.2026:
  // «PWA точно как мобайл»): Главная, Магазины, Каталог, Заказы, Профиль —
  // app/(tabs)/_layout.tsx и src/lib/tabs.ts в репозитории Warehouse-Pro-Mobile.
  //
  // «Заказ» (/orders/new) и «Офлайн» из панели ушли туда же, где они в
  // мобилке: новый заказ — жёлтая плитка на главной (и пункт бокового меню),
  // очередь неотправленного — значок в шапке (OfflineQueueBadge), он
  // появляется сам, как только есть что отправлять или пропала связь.
  // Сканер и KPI — в боковом меню, как и были.
  //
  // «Заказы» ведут на общий /orders, и это безопасно: OrderService.list
  // сам сужает выборку до своих заказов для всех, кроме ceo, operator,
  // supervisor и superadmin (api/services/order.ts), а на самой странице
  // удаление, массовые действия и фильтры по агентам уже закрыты проверкой
  // isOperatorOrCeo. То есть агент видит там только своё и без чужих кнопок.
  agent: [
    { ru: "Главная",    uz: "Bosh sahifa", path: "/agent",       icon: "House", exact: true },
    { ru: "Магазины",   uz: "Do'konlar",   path: "/agent/shops", icon: "ShoppingBag" },
    { ru: "Каталог",    uz: "Katalog",     path: "/catalog",     icon: "LayoutGrid" },
    { ru: "Заказы",     uz: "Buyurtmalar", path: "/orders",      icon: "Clipboard" },
    { ru: "Профиль",    uz: "Profil",      path: "/settings",    icon: "User" },
  ],
  // Как у супервайзера в мобилке (владелец, 17.09.2026: «хватит 3–4 табов»):
  // Главная, Карта, Планы, Магазины. Заказы, отчёты, KPI — в боковом меню.
  supervisor: [
    { ru: "Главная",   uz: "Bosh sahifa", path: "/dashboard",        icon: "House", exact: true },
    { ru: "Карта",     uz: "Xarita",      path: "/supervisor",       icon: "Map", exact: true },
    { ru: "Планы",     uz: "Rejalar",     path: "/supervisor/plans", icon: "Calendar" },
    { ru: "Магазины",  uz: "Do'konlar",   path: "/shops",            icon: "ShoppingBag" },
  ],
  // Как у мерчендайзера в мобилке: Главная, Магазины, План, Профиль. План
  // визитов — его работа (отчёт о визите открывается оттуда), прятать её за
  // боковым меню нельзя.
  merchandiser: [
    { ru: "Главная",  uz: "Bosh sahifa", path: "/agent",       icon: "House", exact: true },
    { ru: "Магазины", uz: "Do'konlar",   path: "/agent/shops", icon: "ShoppingBag" },
    { ru: "План",     uz: "Reja",        path: "/agent/plans", icon: "Target" },
    { ru: "Профиль",  uz: "Profil",      path: "/settings",    icon: "User" },
  ],
  // Доставщика тут не было вовсе. Панель при этом всё равно рисовалась — с
  // пустым списком: внизу экрана оставалась глухая полоса в 60 точек, которая
  // закрывала содержимое и никуда не вела. Пункты те же, что в боковом меню
  // (src/const.ts), чтобы на телефоне и на большом экране было одно и то же.
  // С 25.09.2026 — ровно вкладки курьера в мобилке: Главная, Доставки,
  // Профиль; KPI — в боковом меню.
  courier: [
    { ru: "Главная",   uz: "Bosh sahifa", path: "/courier",    icon: "House", exact: true },
    { ru: "Доставки",  uz: "Yetkazish",   path: "/deliveries", icon: "Truck" },
    { ru: "Профиль",   uz: "Profil",      path: "/settings",   icon: "User" },
  ],
};

// Одна и та же пустая ссылка на все отрисовки: «?? []» каждый раз создавал бы
// новый массив, и useMemo ниже пересчитывался бы вхолостую при каждом рендере.
const NO_ITEMS: (typeof BOTTOM_NAV)[string] = [];

const BottomNav = memo(function BottomNav() {
  const { user }  = useAuth();
  const { lang }  = useLang();
  const location  = useLocation();
  const navigate  = useNavigate();
  const role      = user?.role ?? "agent";
  const items     = BOTTOM_NAV[role] ?? NO_ITEMS;

  /*
    Горит ровно один пункт — тот, чей путь совпал ДЛИННЕЕ прочих.

    Раньше каждый пункт решал за себя: «мой путь или всё, что под ним». У
    агента внизу два соседних пункта — «Заказ» (/orders/new) и «Мои заказы»
    (/orders) — и на экране нового заказа под это правило подходили оба:
    горели вместе, две одинаковых подсветки рядом, обе со словом «заказ».
    После разбивки мастера на страницы (/orders/new/items, /orders/new/review)
    «Мои заказы» светились подряд все три шага.

    Длиннейшее совпадение закрывает это раз и навсегда: пункт-потомок сам
    перебивает родителя, и будущим пунктам отдельных пометок не понадобится.
  */
  const activePath = useMemo(() => pickActivePath(items, location.pathname), [items, location.pathname]);

  // Роль без пунктов не получает и полосы. Раньше пустая панель всё равно
  // занимала низ экрана и перекрывала содержимое — на телефоне это последняя
  // строка списка, до которой нельзя дотянуться.
  if (items.length === 0) return null;

  /*
    Вид — панель вкладок мобилки v8 (app/(tabs)/_layout.tsx): ровная полоса
    на поверхности с линией сверху, значок 22 на мягкой «подушке» цвета
    бренда у активной вкладки, подпись 11 — чернилами у активной, тихим
    цветом у остальных. Была полоска-чёрточка над значком и подписи в 10.
  */
  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bottom-nav-premium" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div className="flex h-[60px] px-1 pt-1">
        {items.map(item => {
          const Icon     = iconMap[item.icon];
          const isActive = item.path === activePath;
          const label    = lang === "uz" ? item.uz : item.ru;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              aria-current={isActive ? "page" : undefined}
              aria-label={label}
              className="flex-1 min-w-0 flex flex-col items-center justify-center active:opacity-60"
            >
              <span
                className="flex items-center justify-center rounded-full"
                style={{ width: 52, height: 30, background: isActive ? "var(--color-primary-subtle)" : "transparent" }}
              >
                {Icon && <Icon size={22} strokeWidth={isActive ? 2.25 : 1.75} color={isActive ? "var(--color-primary-text)" : "var(--color-text-tertiary)"} />}
              </span>
              <span
                className="max-w-full truncate"
                style={{ fontSize: "11px", lineHeight: "14px", marginTop: 3, fontWeight: isActive ? 600 : 500, color: isActive ? "var(--color-text-primary)" : "var(--color-text-tertiary)" }}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
});

// ── Mobile drawer ─────────────────────────────────────────────────────────────
const MobileDrawer = memo(function MobileDrawer({ open, onClose, unreadCount }: { open: boolean; onClose: () => void; unreadCount: number }) {
  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [open]);

  return open ? (
    <div className="fixed inset-0 z-50 flex md:hidden">
      <div className="absolute inset-0 glass-overlay" onClick={onClose} />
      <div className="relative w-[280px] h-full animate-slide-in sidebar-collapse-transition" style={{ background: "var(--color-surface, #efedea)" }}>
        <Sidebar onClose={onClose} unreadCount={unreadCount} />
      </div>
    </div>
  ) : null;
});

// ── Root layout ───────────────────────────────────────────────────────────────
export default function Layout({ children }: { children: React.ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { user, isLoading }         = useAuth();
  const navigate                    = useNavigate();
  const location                    = useLocation();
  const { unreadCount }             = useNotifications();
  const tablet                      = useIsTablet();

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const { data: sub } = trpc.stripe.getSubscription.useQuery(undefined, {
    enabled: !!user && user.role !== "superadmin",
    staleTime: 5 * 60 * 1000,
  });

  // Полевые роли из браузера: точка местоположения сама раз в десять минут,
  // с любого экрана, пока приложение открыто. См. hooks/useLocationPing.ts.
  useLocationPing(user?.role === "agent" || user?.role === "merchandiser", user?.id);

  /*
    Нет связи — это не «войдите заново».

    auth.me при обрыве связи не отвечает, пользователь остаётся пустым, и экран
    уводил на форму входа. Агент открывал приложение в подсобке без сигнала и
    упирался в логин, который без связи всё равно не пройти: ни заказ
    дописать, ни очередь неотправленного посмотреть. А на устройстве у него и
    каталог, и магазины, и сами эти заказы.

    hadSession() говорит, что в этом браузере кто-то входил. Прав он не даёт и
    ничего не удостоверяет — любая настоящая проверка по-прежнему на сервере, —
    но отличить «сессия кончилась» от «пропала связь» его хватает.
  */
  useEffect(() => {
    if (isLoading || window.__LOGGING_OUT) return;
    if (!navigator.onLine && hadSession()) return;
    if (!user && location.pathname !== "/login") {
      navigate("/login", { replace: true });
    }
  }, [user, isLoading, navigate, location.pathname]);

  /*
    На экран блокировки — только когда сервер сказал «закрыто».

    Здесь стояло своё правило: «статус не active и не trialing — закрыть». Оно
    расходилось с калиткой сервера: та давала «не оплачена» неделю льготы, а
    экран запирал сразу. Теперь срок кончился — 24 часа предупреждения
    (contracts/subscription-access, решение владельца 10.10.2026), и решает
    это сервер: access.state приходит от того же правила, что и калитка.
    Настоящая защита — по-прежнему калитка (api/middleware.ts); это только
    чтобы не показывать пустые экраны до первого отказа.
  */
  useEffect(() => {
    if (user?.role === "superadmin") return;
    if (blockedByServer(sub)) {
      navigate("/subscription-blocked", { replace: true });
    }
  }, [sub, navigate, user]);

  if (isLoading || !user) return (
    <div className="flex items-center justify-center min-h-screen">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2" style={{ borderColor: "var(--color-primary)" }} />
    </div>
  );

  /*
    Владелец платформы — в своей оболочке: консоль с разделами, только
    по-русски, без «Справки», переключателя языка и поиска по складу
    (components/superadmin/console/ConsoleShell). Настройки и уведомления
    открываются в ней же — та же колонка слева и те же вкладки внизу.
  */
  if (user.role === "superadmin") return <ConsoleShell>{children}</ConsoleShell>;

  return (
    <div className="min-h-screen">
      <MobileHeader onMenuClick={openDrawer} unreadCount={unreadCount} />
      <MobileDrawer open={drawerOpen} onClose={closeDrawer} unreadCount={unreadCount} />

      <div className="app-main">
        {/* Демо-организация жюри (/demo): данные образцовые, часть настроек закрыта. */}
        <DemoBanner />
        <TrialBanner />
        {/* Объявления платформы — над страницей, у всех ролей организации. */}
        <AnnouncementBanner />
      </div>

      {/* Floating sidebar — neumorphic card */}
      <aside className="hidden md:flex app-aside neo-card neo-card-static" data-rail={tablet || undefined} style={{ padding: 0 }}>
        {tablet ? <TabletMenu unreadCount={unreadCount} /> : <Sidebar unreadCount={unreadCount} />}
      </aside>

      <main className="app-main min-h-screen">
        <div key={pageKey(location.pathname)} className="p-5 md:p-6 pb-[calc(60px+env(safe-area-inset-bottom,0px))] md:pb-6 animate-fade-up">
          {children}
        </div>
      </main>

      <BottomNav />
    </div>
  );
}
