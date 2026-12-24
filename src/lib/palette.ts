import { NAV_GROUPS, NAV_ITEMS, type NavItem } from "@/const";
import { t, type Lang } from "@/i18n";
import { finder } from "@contracts/search-text";

/*
  Разделы в поиске (Ctrl+K) — из меню роли.

  Был свой список на десять пунктов: в нём не было «Приходов», «Возвратов»,
  «Зарплат», «Контроля», «Акта сверки» — человек набирал имя раздела, который
  видит в меню слева, и получал «Ничего не найдено». Второй список рядом с
  меню расходится с ним сам собой, поэтому его больше нет.
*/

const NEW_ORDER: NavItem = { labelKey: "nav.newOrder", path: "/orders/new", icon: "PlusCircle", group: "sales" };
const PRODUCTS: NavItem = { labelKey: "nav.products", path: "/products", icon: "Package" };

/** Открыто роли, но пунктом меню не стоит. */
const BESIDE_MENU: Record<string, NavItem[]> = {
  ceo: [NEW_ORDER, { labelKey: "nav.deliveries", path: "/deliveries", icon: "Truck", group: "sales" }],
  operator: [NEW_ORDER, { labelKey: "nav.deliveries", path: "/deliveries", icon: "Truck", group: "sales" }],
  supervisor: [NEW_ORDER, { labelKey: "nav.dashboard", path: "/dashboard", icon: "LayoutDashboard" }, PRODUCTS],
  merchandiser: [NEW_ORDER, { labelKey: "nav.orders", path: "/orders", icon: "ClipboardList" }, PRODUCTS],
};

/** Как раздел зовут люди — словами, которых нет в его имени. */
const ALSO: Record<string, string> = {
  "/supervisor": "слежение трекинг gps агенты где kuzatuv",
  "/warehouse": "склад инвентаризация пересчёт дозаказ сроки годности мёртвый сток inventarizatsiya",
  "/arrivals": "поставщики контрагенты закупка yetkazib beruvchilar",
  "/returns": "возврат брак qaytarish",
  "/salaries": "выплата аванс оклад avans",
  "/pnl": "прибыль убытки foyda",
  "/reconciliation": "долг долги qarz",
  "/control": "касса сдача денег kassa",
  "/users": "сотрудники агенты курьеры операторы доступ xodimlar",
  "/billing": "подписка тариф оплата obuna",
  "/reports": "выручка аналитика продажи tushum",
  "/settings": "прайс-листы накладные компания реквизиты telegram 1с narxlar rekvizitlar",
};

export interface Place { path: string; icon: string; label: string; group?: string }

/** Разделы роли, подходящие под набранное: сначала те, чьё имя с него начинается. */
export function placesFor(role: string | undefined, query: string, lang: Lang): Place[] {
  const menu = NAV_ITEMS[role ?? ""] ?? [];
  const beside = (BESIDE_MENU[role ?? ""] ?? []).filter(b => !menu.some(m => m.path === b.path));
  const hit = finder(query);
  const words = (key: string) => [t("ru", key), t("uz", key)];
  const rank = (item: NavItem) => {
    if (!hit.any) return 0;
    // Только с начала слова: по двум буквам из середины находилась бы половина
    // меню, и разделы отодвигали бы вниз магазин, который человек ищет.
    if (words(item.labelKey).some(hit.starts)) return 0;
    if (words(item.labelKey).some(hit.word)) return 1;
    if (item.group && words(NAV_GROUPS[item.group].labelKey).some(hit.word)) return 2;
    if (hit.word(ALSO[item.path]) && (query.trim().length > 2 || ALSO[item.path].split(" ").includes(query.trim().toLowerCase()))) return 3;
    return -1;
  };
  return [...beside.slice(0, 1), ...menu, ...beside.slice(1)]
    .map(item => ({ item, at: rank(item) }))
    .filter(x => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => ({
      path: item.path, icon: item.icon, label: t(lang, item.labelKey),
      group: item.group ? t(lang, NAV_GROUPS[item.group].labelKey) : undefined,
    }));
}
