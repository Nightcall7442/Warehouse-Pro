import type { SalesArea, SalesAreaStatus, SalesShopState } from "@contracts/sales-map";
import { formatPct } from "@/lib/format";

/** Цвета и слова «Карты продаж», общие для её разделов. */
export const STATUS_PILL: Record<SalesAreaStatus, string> = {
  send: "var(--color-danger-text)", watch: "var(--color-warning-text)", ok: "var(--color-success-text)",
};
export const STATE_DOT: Record<SalesShopState, string> = {
  buying: "var(--color-success)",
  silent: "var(--color-danger)",
  idle: "var(--color-text-tertiary)",
};
export const LIGHT_DOT = { red: "var(--color-danger)", yellow: "var(--color-warning)", green: "var(--color-success)" } as const;

export const plainMoney = (n: number) => Math.round(n).toLocaleString("ru-RU");
export const pctSigned = (v: number) => formatPct(v, { signed: true });
/** Изменение для столбца: от удвоения — «×52,5», а не «+5147%». */
export const changeLabel = (v: number) => (v >= 100 ? `×${String(Math.round((100 + v) / 10) / 10).replace(".", ",")}` : pctSigned(v));
export const changeColor = (v: number | null) => (v == null ? "var(--color-text-tertiary)" : v < 0 ? "var(--color-danger-text)" : "var(--color-success-text)");
/** Число с валютой одной строкой: перенос между «7 522 700» и «сум» рвал сумму на телефоне. */
export const nb = (s: string) => s.replace(/ /g, "\u00a0");

/** Кому и куда ставить визиты: район целиком или один магазин. */
export interface PlanTarget { title: string; agentId: number | null; silentIds: number[]; idleIds: number[] }

/** «Магазины района» — список «Магазинов» с тем же отбором; у квартала сетки списка нет. */
export function areaShopsLink(a: SalesArea): string | null {
  if (a.kind === "territory" && a.territoryId != null) return `/shops?view=list&territory=${a.territoryId}`;
  if (a.kind === "district" && a.district) {
    const q = new URLSearchParams({ view: "list", district: a.district });
    if (a.city) q.set("city", a.city);
    return `/shops?${q.toString()}`;
  }
  return null;
}
