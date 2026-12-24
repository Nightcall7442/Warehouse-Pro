import type { ReactNode } from "react";
import { Link } from "react-router";
import type { inferRouterOutputs } from "@trpc/server";
import { ArrowDown, ArrowUp, ArrowUpDown, CheckSquare, Square, Wallet } from "lucide-react";
import type { AppRouter } from "../../../api/router";
import type { OrderSortDir, OrderSortKey } from "@contracts/order-list";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { FROM_ORDERS_LIST } from "@/hooks/useBackToOrders";
import type { OrderSelection } from "@/hooks/useOrderSelection";
import { format } from "@/lib/business-time";
import { DELIVERY_STATUS_LABEL } from "@/lib/entity-labels";
import { findColumn, type ColumnId, type OrderColumnDef } from "./order-columns";
import { OrderStatusPick } from "./OrderStatusPick";
import { PayTag, StatusBadge } from "./theme";
import { PAYMENT } from "./theme-tokens";

/** Строка ровно такой, какой её отдаёт order.list, — без своего типа, который отстанет. */
export type OrderRow = inferRouterOutputs<AppRouter>["order"]["list"]["data"][number];

/** Столбец таблицы → ключ сортировки сервера. Прочие столбцы не сортируются. */
const SORTABLE: Partial<Record<ColumnId, OrderSortKey>> = {
  createdAt: "createdAt", shopName: "shopName", total: "total",
  deliveredAt: "deliveredAt", courierName: "courierName", status: "status",
};
/** Спутники столбца: на тесном экране стоят под ним второй строкой. */
const STACKED: Partial<Record<ColumnId, ColumnId[]>> = {
  orderNumber: ["createdAt"], shopName: ["agentName", "territoryName"], total: ["paymentMethod"],
};
/** Ячейки со своими кнопками: строка открывает заказ, а выбор статуса — нет. */
const CELL_STOPS_ROW_CLICK = new Set<ColumnId>(["status", "actions"]);

const PRIORITY: Record<string, { ru: string; uz: string; tone?: "danger" }> = {
  low: { ru: "Низкий", uz: "Past" },
  normal: { ru: "Обычный", uz: "Oddiy" },
  high: { ru: "Высокий", uz: "Yuqori", tone: "danger" },
};

const day = (v: unknown) => (v ? format(new Date(v as string), "dd.MM.yyyy") : "—");
const moment = (v: unknown) => (v ? format(new Date(v as string), "dd.MM.yyyy HH:mm") : "—");

/**
 * Таблица заказов на компьютере и планшете.
 *
 * Шапка и ячейки строятся по одному списку столбцов (cols.columns) — иначе
 * вставленная ячейка сдвигала бы всё правее неё, и это читалось бы как ошибка
 * в данных.
 */
export function OrdersTable({ rows, waiting, columns, stacked, tablet, isOperatorOrCeo, pick, sortBy, sortDir, onSort, onOpen, onStatus, renderActions, empty }: {
  rows: OrderRow[]; waiting: boolean; columns: OrderColumnDef[];
  /** Окно уже полутора тысяч точек: спутники столбцов — второй строкой. */
  stacked: boolean;
  tablet: boolean; isOperatorOrCeo: boolean; pick: OrderSelection;
  sortBy: OrderSortKey; sortDir: OrderSortDir; onSort: (key: OrderSortKey) => void;
  onOpen: (id: number) => void; onStatus: (id: number, status: string) => void;
  renderActions: (o: OrderRow) => ReactNode;
  /** Что стоит вместо пустой таблицы. */
  empty: ReactNode;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();

  /*
    Девятью столбцами таблица на ноутбук не помещалась: номер рвался на «ORD-»
    и «01001», сумма — на число и «сум», а на планшете статус и сумма уезжали
    за край. Дата теперь под номером, агент и территория — под магазином,
    оплата — под суммой. Скрытое в «Столбцах» скрыто и здесь.
  */
  const visible = new Set(columns.map(c => c.id));
  const subsOf = (id: ColumnId): ColumnId[] => (stacked ? (STACKED[id] ?? []).filter(x => visible.has(x)) : []);
  const away = new Set(columns.flatMap(c => subsOf(c.id)));
  const shown = columns.filter(c => !away.has(c.id));

  const subText = (id: ColumnId, o: OrderRow): ReactNode => {
    if (id === "createdAt") return day(o.createdAt);
    if (id === "agentName") return o.agentName;
    if (id === "territoryName") return o.territoryName;
    const pay = o.paymentMethod ? PAYMENT[o.paymentMethod] : undefined;
    return pay && <span style={{ color: pay.color, fontWeight: 600 }}>{pay[lang]}</span>;
  };

  const cell = (id: ColumnId, o: OrderRow): ReactNode => {
    switch (id) {
      case "orderNumber":
        return (
          // Ссылка, а не только нажатие по строке: заказ можно открыть в новой вкладке и с клавиатуры.
          <Link className="cell-open" to={`/orders/${o.id}`} state={FROM_ORDERS_LIST} onClick={e => e.stopPropagation()}>
            {o.orderNumber}
            {o.status === "delivered" && !o.closedAt && <Wallet size={13} aria-label={t("ждёт расчёта", "hisob-kitob kutmoqda")} />}
          </Link>
        );
      case "createdAt": return day(o.createdAt);
      case "shopName": return <b className="cell-main">{o.shopName ?? "—"}</b>;
      case "agentName": return o.agentName ?? "—";
      case "territoryName": return o.territoryName ?? "—";
      case "paymentMethod": return o.paymentMethod ? <PayTag method={o.paymentMethod} lang={lang} /> : "—";
      case "total": return <b className="cell-main font-data">{fmt(o.total)}</b>;
      case "subtotal": return <span className="font-data">{fmt(o.subtotal)}</span>;
      case "discount": return Number(o.discount ?? 0) > 0 ? <span className="font-data" style={{ color: "var(--color-warning-text)" }}>{fmt(o.discount)}</span> : "—";
      case "itemCount": return <span className="font-data">{Number(o.itemCount ?? 0)}</span>;
      case "priority": {
        const p = PRIORITY[String(o.priority ?? "normal")];
        return p ? <span style={{ color: p.tone && "var(--color-danger-text)" }}>{p[lang]}</span> : "—";
      }
      case "deliveryStatus": return DELIVERY_STATUS_LABEL[o.deliveryStatus as keyof typeof DELIVERY_STATUS_LABEL]?.[lang] ?? "—";
      case "courierName": return o.courierName ?? "—";
      case "deliveredAt": return moment(o.deliveredAt);
      case "updatedAt": return moment(o.updatedAt);
      case "notes": return o.notes ? <span className="cell-note" title={o.notes}>{o.notes}</span> : "—";
      case "status": return isOperatorOrCeo && !o.deletedAt
        ? <OrderStatusPick status={o.status} canChange row={o.orderNumber} onChange={next => onStatus(o.id, next)} />
        : <StatusBadge status={o.status} lang={lang} />;
      case "actions": return renderActions(o);
      default: return "—";
    }
  };

  const ids = rows.map(o => o.id);
  const allOn = ids.length > 0 && ids.every(id => pick.selected.has(id));
  const span = shown.length + 1;

  return (
    <div className="table-card">
      <table className="orders-table" data-tight={tablet || undefined}>
        <thead>
          <tr>
            {/* Выделение нужно только для массовых действий, а они все operatorQuery. Тому, у кого панели нет, галочки обещали бы то, чего не будет. */}
            {isOperatorOrCeo && (
              <th data-col="check">
                <button type="button" onClick={() => pick.toggleAll(ids)} aria-label={t("Отметить все на странице", "Sahifadagi hammasini belgilash")} aria-pressed={allOn}>
                  {allOn ? <CheckSquare size={18} color="var(--color-primary-text)" /> : <Square size={18} color="var(--color-text-tertiary)" />}
                </button>
              </th>
            )}
            {shown.map(c => (
              <th key={c.id} style={{ textAlign: c.align === "right" ? "right" : "left" }}
                aria-sort={[c.id, ...subsOf(c.id)].some(id => SORTABLE[id] === sortBy) ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
                {/* На планшете в заголовке — столбец и то, по чему сортируют; агент и оплата видны в самих строках. */}
                {[c.id, ...subsOf(c.id).filter(id => !tablet || SORTABLE[id])].map((id, i) => {
                  // Сортирует сервер, по всему списку: крупный заказ со второй страницы встаёт на первую.
                  // Порядок уходит в адрес и в выгрузку — файл идёт так же, как таблица.
                  const key = SORTABLE[id];
                  const on = key !== undefined && sortBy === key;
                  const label = findColumn(id)?.label[lang] ?? id;
                  return (
                    <span key={id}>
                      {i > 0 && <i aria-hidden> · </i>}
                      {key ? (
                        <button type="button" onClick={() => onSort(key)} title={t("Сортировать", "Saralash")} data-on={on || undefined}>
                          {label}
                          {on ? (sortDir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ArrowUpDown size={12} style={{ opacity: 0.35 }} />}
                        </button>
                      ) : label}
                    </span>
                  );
                })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {waiting
            ? <tr data-static=""><td colSpan={span}><div className="rows-wait" aria-busy><i /><i /><i /><i /><i /></div></td></tr>
            : rows.length === 0
            ? <tr data-static=""><td colSpan={span}>{empty}</td></tr>
            : rows.map(o => (
              <tr key={o.id} data-deleted={o.deletedAt ? "" : undefined} data-selected={pick.selected.has(o.id) || undefined} onClick={() => onOpen(o.id)}>
                {isOperatorOrCeo && (
                  <td data-col="check" onClick={e => e.stopPropagation()}>
                    <button type="button" onClick={() => pick.toggle(o.id)} aria-pressed={pick.selected.has(o.id)} aria-label={t(`Отметить заказ ${o.orderNumber}`, `${o.orderNumber} buyurtmasini belgilash`)}>
                      {pick.selected.has(o.id) ? <CheckSquare size={18} color="var(--color-primary-text)" /> : <Square size={18} color="var(--color-text-tertiary)" />}
                    </button>
                  </td>
                )}
                {shown.map(c => {
                  const subs = subsOf(c.id).map(id => subText(id, o)).filter(Boolean);
                  return (
                    <td key={c.id} data-col={c.id} style={{ textAlign: c.align === "right" ? "right" : "left" }}
                      onClick={CELL_STOPS_ROW_CLICK.has(c.id) ? e => e.stopPropagation() : undefined}>
                      {cell(c.id, o)}
                      {subs.length > 0 && <small>{subs.map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}</small>}
                    </td>
                  );
                })}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
