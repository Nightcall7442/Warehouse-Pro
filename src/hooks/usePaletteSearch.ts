import { keepPreviousData } from "@tanstack/react-query";
import { ClipboardList, Package, Store, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { bizDateText } from "@/lib/business-time";
import { labelled, ORDER_STATUS_LABEL, ROLE_LABEL } from "@/lib/entity-labels";
import { formatQty } from "@/lib/format";
import { canOperate, canSupervise } from "@/lib/permissions";
import { unitShort } from "@/lib/units";
import { STATUS } from "@/components/orders/theme-tokens";
import type { KpiColor } from "@/components/KpiIcon";
import { finder } from "@contracts/search-text";

export interface FoundRow {
  id: string;
  title: string;
  note?: string;
  value?: string;
  /** Подпись под числом: статус заказа, долг магазина, остаток товара. */
  mark?: { text: string; color?: string };
  to: string;
}
export interface FoundGroup { id: string; label: string; icon: LucideIcon; color: KpiColor; rows: FoundRow[] }

/** Сколько букв уже можно спрашивать у сервера. */
export const ASK_FROM = 2;
const FEW = 5;
const line = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(" · ");

/**
 * Магазины, заказы, товары и люди по набранному — каждому только то, что ему
 * открыто. Прежняя палитра спрашивала всё за всех: у агента каждая буква
 * уносила на сервер запрос магазинов, на который приходит отказ, у курьера —
 * все четыре, а оператору находились сотрудники, по нажатию на которых
 * открывалось «нет доступа».
 */
export function usePaletteSearch(typed: string, role: string | undefined) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const query = typed.trim();
  const asked = useDebouncedValue(query, 250);
  const wanted = query.length >= ASK_FROM;
  const on = wanted && asked.length >= ASK_FROM;

  const office = canOperate(role) || canSupervise(role);
  const field = role === "agent" || role === "merchandiser";
  const sells = office || field;

  const input = { page: 1, pageSize: FEW, search: asked };
  const keep = { placeholderData: keepPreviousData };
  const shops = trpc.shop.list.useQuery(input, { enabled: on && office, ...keep });
  // У полевых — справочник точек, который уже лежит в памяти их экрана «Магазины».
  const mine = trpc.agent.myShops.useQuery(undefined, { enabled: wanted && field });
  const orders = trpc.order.list.useQuery(input, { enabled: on && sells, ...keep });
  const products = trpc.product.list.useQuery(input, { enabled: on && sells, ...keep });
  // «Пользователи» открыты одному директору.
  const people = trpc.user.list.useQuery(input, { enabled: on && role === "ceo", ...keep });

  const asking = [office && shops, field && mine, sells && orders, sells && products, role === "ceo" && people].filter(q => q !== false);
  const failed = wanted && asking.some(q => q.isError);
  const waiting = wanted && sells && (asked !== query || asking.some(q => !q.isError && (q.isPending || q.isPlaceholderData)));

  const hit = finder(query);
  const shopRows = field ? (mine.data ?? []).filter(s => hit(s.name, s.ownerName) || hit.phone(s.phone)).slice(0, FEW) : shops.data?.data ?? [];

  const left = (available: string | null, unit: string | null) => Number(available ?? 0) > 0
    ? { text: `${t("свободно", "bo'sh")} ${formatQty(available ?? 0)} ${unitShort(unit, lang)}` }
    : { text: t("нет в наличии", "mavjud emas"), color: "var(--color-danger-text)" };

  const groups: FoundGroup[] = !on && !(wanted && field) ? [] : [
    {
      id: "shops", label: t("Магазины", "Do'konlar"), icon: Store, color: "teal",
      rows: shopRows.map(s => ({
        id: `shop-${s.id}`, title: s.name, note: line(s.city, s.ownerName, s.phone),
        ...(Number(s.debt ?? 0) > 0 && { value: fmt(s.debt), mark: { text: t("долг", "qarz"), color: "var(--color-danger-text)" } }),
        to: field ? `/agent/shops/${s.id}` : `/shops/${s.id}`,
      })),
    },
    {
      id: "orders", label: t("Заказы", "Buyurtmalar"), icon: ClipboardList, color: "blue",
      rows: (on ? orders.data?.data ?? [] : []).map(o => ({
        id: `order-${o.id}`, title: o.orderNumber, note: line(o.shopName, bizDateText(o.createdAt)),
        value: fmt(o.total), mark: { text: labelled(ORDER_STATUS_LABEL, o.status, lang), color: STATUS[o.status]?.dot },
        to: `/orders/${o.id}`,
      })),
    },
    {
      id: "products", label: t("Товары", "Mahsulotlar"), icon: Package, color: "purple",
      rows: (on ? products.data?.data ?? [] : []).map(p => ({
        id: `product-${p.id}`, title: p.name, note: line(p.code, p.category),
        value: fmt(p.unitPrice), mark: left(p.available, p.unit),
        to: `/products/${p.id}`,
      })),
    },
    {
      id: "people", label: t("Сотрудники", "Xodimlar"), icon: Users, color: "orange",
      rows: (on ? people.data?.data ?? [] : []).map(u => ({
        id: `user-${u.id}`, title: u.name, note: line(labelled(ROLE_LABEL, u.role, lang), u.phone ?? u.email),
        // Своей страницы у сотрудника нет: «Пользователи» открываются уже с этим человеком.
        to: `/users?search=${encodeURIComponent(u.name)}`,
      })),
    },
  ].filter(g => g.rows.length > 0) as FoundGroup[];

  return {
    groups, waiting, failed,
    retry: () => { for (const q of asking) if (q.isError) void q.refetch(); },
    /** Есть ли роли что искать на сервере: у курьера — только разделы. */
    searches: sells,
    /** Букв мало, сервер ещё не спрошен — «ничего не нашлось» было бы неправдой. */
    short: sells && !wanted,
  };
}
