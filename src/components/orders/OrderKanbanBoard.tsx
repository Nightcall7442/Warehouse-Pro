import { useState, type CSSProperties, type DragEvent } from "react";
import { GripVertical, MapPin, Store, User } from "lucide-react";
import { Link } from "react-router";
import { useLang, useTranslate } from "@/i18n";
import { useMedia } from "@/hooks/use-width";
import { useCurrency } from "@/hooks/useCurrency";
import { FROM_ORDERS_LIST } from "@/hooks/useBackToOrders";
import { OrderStatusPick } from "./OrderStatusPick";
import { PAYMENT } from "./theme-tokens";
import { STATUS } from "./theme-tokens";

interface OrderCard {
  id: number;
  orderNumber: string;
  status: string;
  total: string | null;
  shopName: string | null;
  agentName: string | null;
  territoryName?: string | null;
  paymentMethod: string | null;
  deletedAt?: unknown;
}

/*
  Цвет столбца берётся из общего словаря статусов.

  Здесь лежала третья копия таблицы цветов — своя у доски, своя у плашек и своя
  у фильтров. Копии разошлись: сиреневый #9b59b6 у «Отгружены» и оранжевый
  #f09050 у «В ожидании» жили только тут и в фильтрах, мимо палитры и мимо
  тёмной темы. Один заказ на трёх экранах был трёх разных цветов.
*/
const COLUMNS = [
  { id: "new",        ru: "Новые",       uz: "Yangi",      statuses: ["new"] },
  { id: "processing", ru: "В обработке", uz: "Jarayonda",  statuses: ["processing"] },
  { id: "shipped",    ru: "Отгружены",   uz: "Yuklangan",  statuses: ["shipped"] },
  { id: "pending",    ru: "В ожидании",  uz: "Kutishda",   statuses: ["pending"] },
  { id: "delivered",  ru: "Доставлены",  uz: "Yetkazildi", statuses: ["delivered"] },
  // Отменённые и возвраты стоят в одном столбце, ведёт его цвет отменённых.
  { id: "cancelled",  ru: "Отменены",    uz: "Bekor",      statuses: ["cancelled", "returned"] },
].map(c => ({ ...c, dot: STATUS[c.statuses[0]]?.dot ?? "var(--color-text-tertiary)" }));

interface Props {
  orders: OrderCard[];
  onOrderClick: (orderId: number) => void;
  /**
   * Перетаскивание меняет статус, а order.updateStatus — operatorQuery.
   * Без обработчика доска остаётся доской: смотреть можно, двигать нечем.
   */
  onStatusChange?: (orderId: number, newStatus: string) => void;
}

/**
 * Заказы по столбцам хода работы; карточку перетаскивают — статус меняется.
 *
 * Шесть столбцов по 288 точек занимали 1788 — на ноутбуке половина доски
 * стояла за краем, а «Доставлены» и «Отменены» среди незакрытых пустуют
 * всегда. Пустой столбец теперь узкий: он место, куда бросают карточку.
 * Остальные делят ширину поровну, и каждый листается сам по себе.
 */
export function OrderKanbanBoard({ orders, onOrderClick, onStatusChange }: Props) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  // Пальцем карточку не перетащить: вместо ручки — выбор статуса.
  const touch = useMedia("(pointer: coarse)");
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);

  /*
    Какой статус после какого можно, решает сервер (OrderService.updateStatus):
    доска только передаёт бросок, а отказ — скажем, не хватает остатка —
    покажет сама смена статуса. Своя таблица переходов разошлась бы с ним.
  */
  const drop = (e: DragEvent, statuses: string[]) => {
    e.preventDefault();
    setOver(null);
    setDragging(null);
    const id = Number(e.dataTransfer.getData("text/plain"));
    const order = orders.find(o => o.id === id);
    if (order && !statuses.includes(order.status)) onStatusChange?.(id, statuses[0]);
  };

  return (
    <div className="board">
      {COLUMNS.map(col => {
        const cards = orders.filter(o => !o.deletedAt && col.statuses.includes(o.status));
        return (
          <section
            key={col.id}
            className="board-col"
            aria-label={t(col.ru, col.uz)}
            data-empty={cards.length === 0 || undefined}
            data-over={over === col.id || undefined}
            style={{ "--dot": col.dot } as CSSProperties}
            onDragOver={onStatusChange && (e => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(col.id); })}
            onDragLeave={onStatusChange && (e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); })}
            onDrop={onStatusChange && (e => drop(e, col.statuses))}
          >
            <header><i aria-hidden /><b>{t(col.ru, col.uz)}</b><span>{cards.length}</span></header>
            {cards.length === 0
              ? <p className="board-none">{t("Пусто", "Bo'sh")}</p>
              : (
                <div className="board-cards">
                  {cards.map(o => (
                    <article
                      key={o.id}
                      className="board-card"
                      draggable={!!onStatusChange}
                      data-dragging={dragging === o.id || undefined}
                      onDragStart={e => { e.dataTransfer.setData("text/plain", String(o.id)); e.dataTransfer.effectAllowed = "move"; setDragging(o.id); }}
                      onDragEnd={() => { setDragging(null); setOver(null); }}
                      onClick={() => onOrderClick(o.id)}
                    >
                      <div className="board-card-top">
                        {/* Ссылка, а не только нажатие: карточка открывается и с клавиатуры, и в новой вкладке. */}
                        <Link className="cell-open" to={`/orders/${o.id}`} state={FROM_ORDERS_LIST} draggable={false} onClick={e => e.stopPropagation()}>{o.orderNumber}</Link>
                        {/* Без плашки: с ней «Наличные» не помещались рядом с номером и падали на вторую строку. */}
                        {o.paymentMethod && PAYMENT[o.paymentMethod] && <small style={{ color: PAYMENT[o.paymentMethod].color }}>{PAYMENT[o.paymentMethod][lang]}</small>}
                      </div>
                      {o.shopName && <b><Store size={13} aria-hidden /><span>{o.shopName}</span></b>}
                      {o.agentName && <p><User size={13} aria-hidden /><span>{o.agentName}</span></p>}
                      {o.territoryName && <p><MapPin size={13} aria-hidden /><span>{o.territoryName}</span></p>}
                      <div className="board-card-foot" onClick={touch && onStatusChange ? e => e.stopPropagation() : undefined}>
                        <strong>{fmt(o.total)}</strong>
                        {onStatusChange && (touch
                          ? <OrderStatusPick status={o.status} canChange row={o.orderNumber} onChange={next => onStatusChange(o.id, next)} />
                          : <GripVertical size={15} aria-hidden />)}
                      </div>
                    </article>
                  ))}
                </div>
              )}
          </section>
        );
      })}
    </div>
  );
}
