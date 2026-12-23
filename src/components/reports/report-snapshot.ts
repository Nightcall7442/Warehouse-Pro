import { escapeHtml } from "@/lib/export";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { rangeText } from "@/lib/date-range";
import { PAYMENT_MAP, delta } from "./report-constants";
import type { PeriodTotals } from "./OverviewTab";

/*
  «Сводка» и «Печать» страницы «Отчёты» — снимок того, что на экране: разделы
  один под другим. Каталог выгрузок устроен иначе: там один отчёт — один файл с
  настоящими заголовками колонок.
*/

type Num = number | string | null | undefined;

export interface SnapshotData {
  from: string; to: string; prevFrom: string; prevTo: string; days: number;
  totals?: PeriodTotals;
  previous?: PeriodTotals;
  debt?: { total: number; shopCount: number; top: { name: string; debt: number }[] };
  summary?: { totalAgents: number; activeNow: number; visitsToday: number };
  byShop?: { shopName: string | null; revenue: Num; orderCount: Num }[];
  topProducts?: { productName: string | null; productCode?: string | null; unit?: string | null; totalQty: Num; totalRevenue: Num }[];
  byPayment?: { paymentMethod: string; revenue: Num; orderCount: Num; grossMarginPct?: Num }[];
  agents?: { agentId: number; agentName: string | null; orders: number; avgOrderValue: number; revenue: number; prevRevenue: number | null }[];
  /** Раздел со своим периодом подписан им и в «Сводке», и в печати. */
  notes: { shops: string; products: string; payments: string };
}

/**
 * Итоги периода — по тем же заказам, что и всё остальное на странице.
 *
 * Выручка — как в P&L: после скидки заказа и за вычетом возвратов, проведённых
 * в периоде. Средний чек — от итогов, а не средним средних: иначе агент с одним
 * заказом весит как агент со ста. И null, а не ноль: без заказов чека нет, а
 * «0» читался бы как «продавали по нулю».
 */
export function totalsOf(rows: { orderCount: number; totalRevenue: number | string }[] | undefined): PeriodTotals | undefined {
  if (!rows) return undefined;
  const revenue = rows.reduce((s, a) => s + Number(a.totalRevenue), 0);
  const orders = rows.reduce((s, a) => s + Number(a.orderCount), 0);
  return { revenue, orders, avgOrder: orders > 0 ? revenue / orders : null };
}

/** Подпись своего периода раздела — или пусто, если он идёт за страницей. */
export const ownNote = (sp: { own: boolean; from: string; to: string }) => (sp.own ? ` (${rangeText(sp.from, sp.to)})` : "");

/** Подпись сравнения для файла: процент без прошлого числа ничего не говорит. */
const compareText = (current: number, previous: number | null | undefined) => {
  const d = delta(current, previous);
  if (!d) return "—";
  return `${d.pct > 0 ? "+" : ""}${d.pct.toFixed(1)}% (было ${Math.round(d.previous).toLocaleString("ru-RU")})`;
};

export function snapshotRows(d: SnapshotData): Record<string, string | number | null>[] {
  const rows: Record<string, string | number | null>[] = [];
  const { totals, previous, debt, summary, byShop, topProducts, byPayment, agents } = d;

  if (totals) {
    // И число, и подпись — про один и тот же промежуток, рядом — с чем его сравнивают.
    rows.push({ Раздел: "СВОДКА", Показатель: `Период`, Значение: `${d.from} — ${d.to}`, "": `предыдущий: ${d.prevFrom} — ${d.prevTo}` });
    rows.push({ Раздел: "", Показатель: "Выручка", Значение: totals.revenue.toFixed(2), "": compareText(totals.revenue, previous?.revenue) });
    rows.push({ Раздел: "", Показатель: "Заказов", Значение: totals.orders, "": compareText(totals.orders, previous?.orders) });
    rows.push({ Раздел: "", Показатель: "Средний чек", Значение: totals.avgOrder === null ? "—" : totals.avgOrder.toFixed(2), "": totals.avgOrder === null ? "—" : compareText(totals.avgOrder, previous?.avgOrder) });
  }
  if (debt) rows.push({ Раздел: "", Показатель: "Зависло в долгах (на сейчас)", Значение: debt.total.toFixed(2), "": `магазинов: ${debt.shopCount}` });
  if (summary) {
    rows.push({ Раздел: "", Показатель: "Агентов", Значение: summary.totalAgents, "": `на связи: ${summary.activeNow}` });
    rows.push({ Раздел: "", Показатель: "Визитов сегодня", Значение: summary.visitsToday, "": "" });
  }

  if (byShop && byShop.length > 0) {
    rows.push({ Раздел: `ПРОДАЖИ ПО МАГАЗИНАМ${d.notes.shops}`, Показатель: "Магазин", Значение: "Выручка", "": "Заказов" });
    for (const s of byShop) rows.push({ Раздел: "", Показатель: s.shopName ?? "—", Значение: Number(s.revenue ?? 0).toFixed(2), "": s.orderCount ?? 0 });
  }
  if (topProducts && topProducts.length > 0) {
    rows.push({ Раздел: `ТОП ТОВАРОВ${d.notes.products}`, Показатель: "Товар", Значение: "Продано", "": "Выручка" });
    // С единицей и дробью: «.toFixed(0)» превращал 25,5 кг в «26». Бумага — по-русски.
    for (const p of topProducts) rows.push({ Раздел: "", Показатель: p.productName ?? "—", Значение: `${formatQty(p.totalQty)} ${unitShort(p.unit)}`, "": Number(p.totalRevenue ?? 0).toFixed(2) });
  }
  if (byPayment && byPayment.length > 0) {
    rows.push({ Раздел: `СПОСОБЫ ОПЛАТЫ${d.notes.payments}`, Показатель: "Способ", Значение: "Выручка", "": "Маржа, %" });
    for (const p of byPayment) rows.push({ Раздел: "", Показатель: payLabel(p.paymentMethod), Значение: Number(p.revenue ?? 0).toFixed(2), "": Number(p.grossMarginPct ?? 0).toFixed(1) });
  }
  if (agents && agents.length > 0) {
    rows.push({ Раздел: "АГЕНТЫ", Показатель: "Агент", Значение: "Выручка", "": `К прошлым ${d.days} дн.` });
    for (const a of agents) rows.push({ Раздел: "", Показатель: a.agentName ?? `Агент #${a.agentId}`, Значение: a.revenue.toFixed(2), "": compareText(a.revenue, a.prevRevenue) });
  }
  if (debt && debt.top.length > 0) {
    // Десятка: полный перечень должников — своя карточка «Долги магазинов» в каталоге.
    rows.push({ Раздел: "БОЛЬШЕ ВСЕХ ДОЛЖНЫ", Показатель: "Магазин", Значение: "Долг", "": `всего должников: ${debt.shopCount}` });
    for (const s of debt.top.slice(0, 10)) rows.push({ Раздел: "", Показатель: s.name, Значение: s.debt.toFixed(2), "": "" });
  }
  return rows;
}

const payLabel = (method: string) => (PAYMENT_MAP[method] ?? { label: method }).label;

/**
 * Разметка внутри значения — это чужая разметка на печатной странице: названия
 * магазинов, товаров и имена людей заводят руками. Пустая ячейка — прочерком:
 * иначе она читается как потерянные данные.
 */
const esc = (v: unknown): string => escapeHtml(String(v ?? "—"));
const num = (n: number) => n.toLocaleString("ru");

/** Таблица печатной сводки: заголовок раздела, колонки, строки. right — номера колонок с числами. */
function section(title: string, heads: string[], rows: string[][], right: number[], bold?: number): string {
  const cls = (i: number, isBold: boolean) => (right.includes(i) ? ` class="right${isBold ? " bold" : ""}"` : "");
  return `<div class="section"><h2>${title}</h2>
        <table><thead><tr>${heads.map((h, i) => `<th${cls(i, false)}>${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map(r => `<tr>${r.map((c, i) => `<td${cls(i, i === bold)}>${c}</td>`).join("")}</tr>`).join("")
  }</tbody></table></div>`;
}

export function snapshotHtml(d: SnapshotData): string {
  const { totals, previous, debt, byShop, topProducts, byPayment, agents } = d;
  let html = "";

  if (totals) {
    html += `<p>Период: ${esc(d.from)} — ${esc(d.to)}. Сравнение с ${esc(d.prevFrom)} — ${esc(d.prevTo)}.</p>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Выручка</div><div class="kpi-value">${num(totals.revenue)}</div><div>${esc(compareText(totals.revenue, previous?.revenue))}</div></div>
        <div class="kpi"><div class="kpi-label">Заказов</div><div class="kpi-value">${num(totals.orders)}</div><div>${esc(compareText(totals.orders, previous?.orders))}</div></div>
        <div class="kpi"><div class="kpi-label">Средний чек</div><div class="kpi-value">${totals.avgOrder === null ? "—" : num(Math.round(totals.avgOrder))}</div><div>${totals.avgOrder === null ? "—" : esc(compareText(totals.avgOrder, previous?.avgOrder))}</div></div>
        <div class="kpi"><div class="kpi-label">Зависло в долгах</div><div class="kpi-value">${debt ? num(debt.total) : "—"}</div><div>${debt ? `магазинов: ${debt.shopCount}` : ""}</div></div>
      </div>`;
  }
  if (byShop && byShop.length > 0) {
    html += section(`Продажи по магазинам${d.notes.shops}`, ["Магазин", "Выручка", "Заказов"],
      byShop.map(s => [esc(s.shopName), num(Number(s.revenue ?? 0)), String(Number(s.orderCount ?? 0))]), [1, 2]);
  }
  if (topProducts && topProducts.length > 0) {
    html += section(`Топ товаров${d.notes.products}`, ["Товар", "Код", "Продано", "Выручка"],
      topProducts.map(p => [esc(p.productName ?? "—"), esc(p.productCode), esc(`${formatQty(p.totalQty)} ${unitShort(p.unit)}`), num(Number(p.totalRevenue))]), [2, 3], 3);
  }
  if (byPayment && byPayment.length > 0) {
    html += section(`По способу оплаты${d.notes.payments}`, ["Способ", "Выручка", "Заказов", "Маржа, %"],
      byPayment.map(p => [esc(payLabel(p.paymentMethod)), num(Number(p.revenue ?? 0)), String(Number(p.orderCount ?? 0)), Number(p.grossMarginPct ?? 0).toFixed(1)]), [1, 2, 3]);
  }
  if (agents && agents.length > 0) {
    html += section("Агенты", ["Агент", "Заказы", "Средний чек", "Выручка", `К прошлым ${d.days} дн.`],
      agents.map(a => [esc(a.agentName ?? `Агент #${a.agentId}`), String(a.orders), num(Math.round(a.avgOrderValue)), num(a.revenue), esc(compareText(a.revenue, a.prevRevenue))]), [1, 2, 3, 4], 3);
  }
  return html;
}

/**
 * «Агент × товар» в файл — то, что на экране: при выбранном агенте только его
 * строки. Деньги — те же, что в KPI: «Продажи» после скидки заказа, «Возвраты»
 * проведённые в периоде, «Чистыми» — разница; «До скидки» — по цене строк,
 * чтобы файл сходился и с «Топ товаров». Все суммы — числами, иначе =СУММ даёт ноль.
 */
export function agentProductRows(
  rows: { agentId: number | null; agentName: string | null; productId: number | null; productName: string | null; productCode: string | null; unit: string | null;
    totalQty: Num; returnedQty?: Num; orderCount: Num; grossRevenue?: Num; salesRevenue?: Num; returnedAmount?: Num; totalRevenue: Num }[],
  agent: { id: number | null } | null, lang: string, nobody: string,
) {
  return rows
    .filter(r => agent === null || (r.agentId ?? null) === agent.id)
    .slice()
    .sort((a, b) => (a.agentName ?? "").localeCompare(b.agentName ?? "") || Number(b.totalRevenue) - Number(a.totalRevenue))
    .map(r => ({
      Агент: r.agentName ?? nobody,
      Товар: r.productName ?? (r.productId == null ? "Возврат без строк товара" : "—"),
      Код: r.productCode ?? "",
      "Продано": Number(r.totalQty ?? 0),
      "Вернули": Number(r.returnedQty ?? 0),
      Ед: unitShort(r.unit, lang),
      Заказов: Number(r.orderCount ?? 0),
      "До скидки": Number(r.grossRevenue ?? 0),
      "Продажи": Number(r.salesRevenue ?? 0),
      "Возвраты": Number(r.returnedAmount ?? 0),
      "Чистыми": Number(r.totalRevenue ?? 0),
    }));
}
