import { useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { CheckSquare, ChevronRight, Square, Users } from "lucide-react";
import { Link } from "react-router";
import type { AppRouter } from "../../../api/router";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { FROM_ORDERS_LIST } from "@/hooks/useBackToOrders";
import type { OrderSelection } from "@/hooks/useOrderSelection";
import type { OrdersViewState } from "@/hooks/useOrdersView";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";
import { format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { PayTag, StatusBadge } from "./theme";

export type AgentSummaryRow = inferRouterOutputs<AppRouter>["order"]["agentSummary"][number];

/** Сколько заказов одного агента показываем разом: сервер отдаёт больше, но читать их строками уже нельзя. */
const PER_AGENT = 200;

/**
 * Заказы по агентам, которые их привезли.
 *
 * Оператор разбирает день не списком, а людьми: что привёз Даврон, что из
 * этого ждёт меня и можно ли двинуть всё разом. Поэтому строка — решение:
 * сколько в работе, на какую сумму, сколько не оплачено. Раскрытый агент
 * остаётся на том же экране, с той же панелью массовых действий.
 *
 * Раскрыт один, и его заказы приходят по нажатию: грузить всех сразу значило
 * бы листать работу, о которой не спрашивали.
 */
export function OrderAgentGroups({ v, rows, waiting, failed, onRetry, pick, onOpen }: {
  v: Pick<OrdersViewState, "q" | "agents" | "sortBy" | "sortDir" | "section" | "status" | "chips" | "courier" | "search">;
  rows: AgentSummaryRow[]; waiting: boolean;
  /** Сводка не пришла: «Нет агентов» было бы неправдой. */
  failed: boolean; onRetry: () => void;
  pick: OrderSelection; onOpen: (id: number) => void;
}) {
  const t = useTranslate();
  const { fmt } = useCurrency();
  const [openId, setOpenId] = useState<number | null>(null);

  if (failed) return <div className="neo-card neo-card-static"><SectionNotice kind="error" message={t("Агенты не загрузились", "Agentlar yuklanmadi")} onRetry={onRetry} /></div>;
  if (waiting) return <div className="rows-wait" aria-busy><i /><i /><i /><i /></div>;

  /*
    Кого показывать. «За период — ничего» говорит о работающем агенте многое, и
    его пустая строка остаётся. Уволенный или курьер, который однажды завёл
    заказ, — нет. А когда список сужен плиткой, оплатой, курьером или поиском,
    нули ни о ком ничего не говорят: таких просто считаем.
  */
  const narrowed = !!(v.status || v.chips.paymentMethod || v.courier || v.search);
  const asked = rows.filter(r => v.agents.length === 0 || v.agents.includes(String(r.agentId)));
  const list = asked.filter(r => r.orderCount > 0 || (r.current && !narrowed));
  const idle = narrowed ? asked.filter(r => r.current && r.orderCount === 0).length : 0;

  return (
    <div className="agent-groups">
      {list.length === 0 && (
        <div className="empty-card"><Users size={26} aria-hidden /><p>{t("Таких заказов ни у кого нет", "Bunday buyurtma hech kimda yo'q")}</p></div>
      )}
      {list.map(a => {
        const open = openId === a.agentId;
        const debt = Number(a.debt);
        // Среди незакрытых доставленных не бывает — «доставлено 0» стояло бы у каждого.
        const delivered = a.deliveredCount > 0 || v.section === "archive";
        return (
          <section key={a.agentId} className="agent-group" data-open={open || undefined} data-idle={a.orderCount === 0 || undefined}>
            {/* Свернули — отметки снимаем: заказов на экране больше нет, а действие над невидимым выделением меняет не то, что имели в виду. */}
            <button type="button" className="agent-group-head" aria-expanded={open} onClick={() => { setOpenId(open ? null : a.agentId); pick.clear(); }}>
              <ChevronRight size={17} aria-hidden />
              <i aria-hidden>{a.agentName.trim().charAt(0).toUpperCase() || "?"}</i>
              <span className="agent-group-who">
                <b>{a.agentName.trim()}</b>
                <small>
                  {a.orderCount === 0
                    ? t("Нет заказов за период", "Davr uchun buyurtma yo'q")
                    : <>
                        {t(`${a.orderCount} ${plural(a.orderCount, "заказ", "заказа", "заказов")}`, `${a.orderCount} ta buyurtma`)}
                        {delivered && t(` · доставлено ${a.deliveredCount}`, ` · yetkazildi ${a.deliveredCount}`)}
                      </>}
                </small>
              </span>
              {/* По порядку работы: что ждёт, сколько это стоит, что не оплачено. Пустая клетка держит столбец. */}
              <span>{a.openCount > 0 && <><small>{t("В работе", "Jarayonda")}</small><b data-tone="warning">{a.openCount}</b></>}</span>
              <span>{a.orderCount > 0 && <><small>{t("Сумма", "Summa")}</small><b>{fmt(a.totalValue)}</b></>}</span>
              <span>{debt > 0 && <><small>{t("Долг", "Qarz")}</small><b data-tone="danger">{fmt(debt)}</b></>}</span>
            </button>
            {open && <AgentOrdersList agentId={a.agentId} v={v} pick={pick} onOpen={onOpen} />}
          </section>
        );
      })}
      {idle > 0 && list.length > 0 && (
        <p className="agent-groups-rest">{t(`Ещё у ${idle} ${plural(idle, "агента", "агентов", "агентов")} таких заказов нет`, `Yana ${idle} ta agentda bunday buyurtma yo'q`)}</p>
      )}
    </div>
  );
}

/** Заказы раскрытого агента — тот же срез, что у его строки. */
function AgentOrdersList({ agentId, v, pick, onOpen }: {
  agentId: number; v: Pick<OrdersViewState, "q" | "sortBy" | "sortDir">; pick: OrderSelection; onOpen: (id: number) => void;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const { data, isLoadingError, error, refetch } = trpc.order.list.useQuery({
    page: 1, pageSize: PER_AGENT, agentId, ...v.q.agentSummary, sortBy: v.sortBy, sortDir: v.sortDir,
  });

  if (isLoadingError) return <SectionNotice kind="error" message={errorText(error, t("Заказы не загрузились", "Buyurtmalar yuklanmadi"))} onRetry={() => void refetch()} />;
  if (!data) return <div className="rows-wait agent-group-wait" aria-busy><i /><i /><i /></div>;
  if (data.data.length === 0) return <p className="agent-groups-rest agent-group-wait">{t("Нет заказов за выбранный период", "Tanlangan davrda buyurtma yo'q")}</p>;

  const ids = data.data.map(o => o.id);
  const allOn = ids.every(id => pick.selected.has(id));
  return (
    <>
      <table className="orders-table" data-inner="">
        <thead>
          <tr>
            <th data-col="check">
              <button type="button" onClick={() => pick.toggleAll(ids)} aria-pressed={allOn} aria-label={t("Выбрать все", "Barchasini tanlash")}>
                {allOn ? <CheckSquare size={18} color="var(--color-primary-text)" /> : <Square size={18} />}
              </button>
            </th>
            <th>{t("Заказ", "Buyurtma")}</th><th>{t("Магазин", "Do'kon")}</th><th>{t("Статус", "Holat")}</th><th>{t("Оплата", "To'lov")}</th><th className="cell-num">{t("Итого", "Jami")}</th>
          </tr>
        </thead>
        <tbody>
          {data.data.map(o => (
            <tr key={o.id} data-selected={pick.selected.has(o.id) || undefined} onClick={() => onOpen(o.id)}>
              <td data-col="check" onClick={e => e.stopPropagation()}>
                <button type="button" onClick={() => pick.toggle(o.id)} aria-pressed={pick.selected.has(o.id)} aria-label={t(`Отметить заказ ${o.orderNumber}`, `${o.orderNumber} buyurtmasini belgilash`)}>
                  {pick.selected.has(o.id) ? <CheckSquare size={18} color="var(--color-primary-text)" /> : <Square size={18} color="var(--color-text-tertiary)" />}
                </button>
              </td>
              <td data-col="orderNumber">
                <Link className="cell-open" to={`/orders/${o.id}`} state={FROM_ORDERS_LIST} onClick={e => e.stopPropagation()}>{o.orderNumber}</Link>
                <small>{o.createdAt ? format(new Date(o.createdAt), "dd.MM.yyyy") : "—"}</small>
              </td>
              <td><b className="cell-main">{o.shopName ?? "—"}</b></td>
              <td><StatusBadge status={o.status} lang={lang} /></td>
              <td><PayTag method={o.paymentMethod} lang={lang} /></td>
              <td className="cell-num"><b className="cell-main">{fmt(o.total)}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.total > ids.length && (
        <p className="agent-groups-rest">
          {t(`Показаны первые ${ids.length} из ${data.total.toLocaleString("ru-RU")}. Остальные — в таблице: отберите этого агента и листайте.`,
            `${data.total.toLocaleString("ru-RU")} tadan birinchi ${ids.length} tasi. Qolganlari — jadvalda: shu agentni tanlab, varaqlang.`)}
        </p>
      )}
    </>
  );
}
