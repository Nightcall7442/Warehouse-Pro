/**
 * «Мои долги» — сколько магазины ещё не заплатили по заказам этого агента.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Своя формула: сумма заказа минус все платежи. От долга магазина у офиса
 * (services/shop-debt.ts) она отличалась дважды:
 *
 *   · не вычитала возвраты: магазин вернул товара на 400 000, офис ждёт
 *     600 000, агент требовал миллион;
 *   · наличные, взятые курьером, гасила сразу: у офиса долг ещё стоит (решение
 *     владельца 27.11.2026 — гасит только принятое кассой), а у агента заказ
 *     пропадал, и спросить с него было нечем.
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 *
 * Остаток — тем же выражением, что у долга магазина. И отдельно сказано,
 * сколько из него уже взято наличными и ждёт кассы: просить эти деньги у
 * магазина второй раз нельзя.
 *
 *   owed      — должен по счёту офиса;
 *   inHand    — из них уже отдано курьеру или агенту, касса ещё не приняла;
 *   remaining — осталось попросить у магазина.
 *
 * Потолок — весь долг магазина: оплата без привязки к заказу и переплата по
 * другому заказу гасят его тоже, и просить больше, чем магазин должен всего,
 * нельзя. Лишнее снимается со старых заказов — их магазин закрывает первыми.
 *
 * Заказы, где взяты все деньги, отдаются только тем, кто умеет показать
 * «ждёт кассы» (withCash): прежнее приложение нарисовало бы их строкой «0».
 */
import { sql } from "drizzle-orm";
import { COUNTS_FOR_DEBT, PAID_ON_ORDER, RETURNED_ON_ORDER } from "./shop-debt";
import { rowsOf } from "../lib/db-rows";

type Db = ReturnType<typeof import("../queries/connection").getDb>;

export interface AgentDebt {
  orderId: number;
  orderNumber: string;
  paymentMethod: string;
  status: string;
  /** Когда заказ оформлен впервые: от этого дня считают возраст долга и здесь, и в «Дебиторке». */
  createdAt: Date;
  shopId: number;
  shopName: string;
  shopPhone: string | null;
  shopAddress: string | null;
  total: string;
  /** Все деньги, взятые по заказу, — и принятые кассой, и ещё нет. */
  paid: string;
  /** Вернули товара по этому заказу на сумму. */
  returned: string;
  owed: string;
  inHand: string;
  remaining: string;
}

const round = (n: number) => Math.round(n * 100) / 100;
const text = (v: unknown) => (v == null ? null : String(v));
/** Драйвер отдаёт время строкой в UTC без пояса; экран прочёл бы его местным и увёл заказ во вчера. */
const moment = (v: unknown) => (v instanceof Date ? v : new Date(`${String(v).slice(0, 19).replace(" ", "T")}Z`));

export async function agentDebts(
  db: Db, tenantId: number, agentId: number, opts: { withCash?: boolean } = {},
): Promise<AgentDebt[]> {
  const rows = rowsOf(await db.execute(sql`
    SELECT
      o.id             AS orderId,
      o.order_number   AS orderNumber,
      o.payment_method AS paymentMethod,
      o.status         AS status,
      COALESCE(o.first_ordered_at, o.created_at) AS createdAt,
      s.id      AS shopId,
      s.name    AS shopName,
      s.phone   AS shopPhone,
      s.address AS shopAddress,
      s.debt    AS shopDebt,
      CAST(o.total AS DECIMAL(15,2)) AS total,
      ${PAID_ON_ORDER}     AS counted,
      ${RETURNED_ON_ORDER} AS returned,
      COALESCE((
        SELECT SUM(CAST(p.amount AS DECIMAL(15,2))) FROM payments p
        WHERE p.order_id = o.id AND p.type = 'payment' AND NOT (${COUNTS_FOR_DEBT})
      ), 0) AS cash
    FROM orders o
    JOIN shops s ON s.id = o.shop_id AND s.tenant_id = o.tenant_id
    WHERE o.tenant_id = ${tenantId}
      AND o.agent_id  = ${agentId}
      AND o.deleted_at IS NULL
      AND o.status NOT IN ('cancelled', 'returned')
      AND (o.payment_method = 'debt' OR o.status = 'delivered')
      AND CAST(o.total AS DECIMAL(15,2)) - ${PAID_ON_ORDER} - ${RETURNED_ON_ORDER} > 0
    ORDER BY createdAt ASC, o.id ASC
    LIMIT 2000
  `)).map(r => ({
    raw: r, shopId: Number(r.shopId), cash: Number(r.cash),
    owed: round(Number(r.total) - Number(r.counted) - Number(r.returned)),
  }));

  // На сколько мои заказы магазина больше его долга целиком.
  const extra = new Map<number, number>();
  for (const r of rows) extra.set(r.shopId, (extra.get(r.shopId) ?? -Number(r.raw.shopDebt)) + r.owed);

  const out: AgentDebt[] = [];
  for (const { raw: r, shopId, cash, owed: full } of rows) {
    const cut = Math.min(full, Math.max(0, extra.get(shopId) ?? 0));
    extra.set(shopId, (extra.get(shopId) ?? 0) - cut);
    const owed = round(full - cut);
    const inHand = Math.min(owed, cash);
    const remaining = round(owed - inHand);
    if (remaining <= 0 && !(opts.withCash && inHand > 0)) continue;
    out.push({
      orderId: Number(r.orderId),
      orderNumber: String(r.orderNumber ?? ""),
      paymentMethod: String(r.paymentMethod ?? "cash"),
      status: String(r.status ?? ""),
      createdAt: moment(r.createdAt),
      shopId,
      shopName: String(r.shopName ?? ""),
      shopPhone: text(r.shopPhone),
      shopAddress: text(r.shopAddress),
      total: Number(r.total).toFixed(2),
      paid: (Number(r.counted) + cash).toFixed(2),
      returned: Number(r.returned).toFixed(2),
      owed: owed.toFixed(2),
      inHand: inHand.toFixed(2),
      remaining: remaining.toFixed(2),
    });
  }
  return out;
}
