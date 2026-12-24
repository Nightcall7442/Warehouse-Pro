import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { warehouses, warehouseStock, products, users, orders, orderItems, shops, stockTransfers, vanSettlements, courierDebts, type VanSettlementLine } from "@db/schema";
import { badRequest } from "../lib/errors";
import { sanitizeString } from "../lib/sanitize";
import { inBackground } from "../lib/graceful-shutdown";
import { photoRef } from "../lib/photo-url";
import { invalidateReports } from "../lib/report-cache";
import { notifyTenantRole, tgEscape } from "../lib/telegram";
import { applyStockEffect, receiveStock, expiredByProduct } from "./stock-ledger";
import { transferStock } from "./stock-transfer";
import { OrderCloseService } from "./order-close";
import { planClaimed } from "./order-close-batch";
import { recordAudit } from "./audit-log";
import { vanOf, mainWarehouse, assertVanAccess, openVanOrders, isOffice, round2, type Actor } from "./van";
import type { Db, Tx } from "./order-shared";

/*
  Вечерний расчёт машины.

  Одной сделкой: товар и деньги сходятся вместе или не проводится ничего.

    · товар. Считают каждую позицию кузова. Что есть — на основной склад, чего
      нет — списывается с машины и ложится долгом курьера по цене продажи.
      После расчёта машина пуста;
    · деньги. Все продажи машины закрываются тем же путём, что любой заказ
      (services/order-close.ts). Нехватка наличных — недостача курьера по
      правилам расчёта: она удерживается из зарплаты и видна в «Контроле».

  Недостача товара и недостача денег — разные записи, и ни одна не попадает в
  обе: иначе курьер заплатил бы дважды.
*/

const qty = (v: unknown) => round2(Number(v ?? 0));

/** Последний расчёт машины — от него считается текущий выезд. */
async function lastSettlement(db: Db | Tx, vanId: number) {
  const [r] = await db.select({ at: vanSettlements.createdAt, transferId: vanSettlements.lastTransferId, orderId: vanSettlements.lastOrderId })
    .from(vanSettlements).where(eq(vanSettlements.vanId, vanId)).orderBy(desc(vanSettlements.id)).limit(1);
  return r ?? null;
}

/** Сводка выезда — с последнего расчёта: что загружено, продано, осталось и сколько денег сдать. */
async function daySummary(db: Db | Tx, tenantId: number, vanId: number) {
  const last = await lastSettlement(db, vanId);
  const [stock, moves, sales] = await Promise.all([
    db.select({ productId: products.id, name: products.name, unit: products.unit, unitPrice: products.unitPrice, onHand: warehouseStock.currentStock })
      .from(warehouseStock).innerJoin(products, eq(products.id, warehouseStock.productId))
      .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, vanId), sql`${warehouseStock.currentStock} > 0`)),
    db.select({
      productId: stockTransfers.productId, name: products.name, unit: products.unit, unitPrice: products.unitPrice,
      q: sql<string>`sum(case when ${stockTransfers.toWarehouseId} = ${vanId} then ${stockTransfers.quantity} else -${stockTransfers.quantity} end)`,
    }).from(stockTransfers).innerJoin(products, eq(products.id, stockTransfers.productId))
      .where(and(eq(stockTransfers.tenantId, tenantId), or(eq(stockTransfers.toWarehouseId, vanId), eq(stockTransfers.fromWarehouseId, vanId)), ...(last ? [gt(stockTransfers.id, last.transferId)] : [])))
      .groupBy(stockTransfers.productId, products.name, products.unit, products.unitPrice),
    db.select({ id: orders.id, orderNumber: orders.orderNumber, shopName: shops.name, total: orders.total, paymentMethod: orders.paymentMethod, deliveredAt: orders.deliveredAt, closedAt: orders.closedAt })
      .from(orders).innerJoin(shops, eq(shops.id, orders.shopId))
      .where(and(eq(orders.tenantId, tenantId), eq(orders.warehouseId, vanId), eq(orders.status, "delivered"), isNull(orders.deletedAt),
        // Незакрытая продажа — всегда: деньги по ней ещё у курьера, когда бы она ни была.
        ...(last ? [or(isNull(orders.closedAt), gt(orders.id, last.orderId))] : [])))
      .orderBy(desc(orders.id)),
  ]);
  const ids = sales.map(s => s.id);
  const [soldRows, claims, expired] = await Promise.all([
    ids.length ? db.select({ productId: orderItems.productId, q: sql<string>`sum(coalesce(${orderItems.deliveredQuantity}, ${orderItems.quantity}))` })
      .from(orderItems).where(inArray(orderItems.orderId, ids)).groupBy(orderItems.productId) : [],
    planClaimed(db as Db, tenantId, ids),
    expiredByProduct(db as Tx, tenantId, vanId, stock.map(s => s.productId)),
  ]);

  const sold = new Map(soldRows.map(r => [r.productId, qty(r.q)]));
  const loaded = new Map(moves.map(r => [r.productId, qty(r.q)]));
  const onHand = new Map(stock.map(r => [r.productId, qty(r.onHand)]));
  const known = new Map([...moves, ...stock].map(p => [p.productId, p]));
  const lines = [...known.values()].map(p => ({
    productId: p.productId, name: p.name, unit: p.unit as string | null, unitPrice: Number(p.unitPrice),
    loaded: loaded.get(p.productId) ?? 0, sold: sold.get(p.productId) ?? 0, onHand: onHand.get(p.productId) ?? 0,
    sellable: Math.max(0, round2((onHand.get(p.productId) ?? 0) - (expired.get(p.productId) ?? 0))),
  })).filter(l => l.loaded > 0 || l.sold > 0 || l.onHand > 0).sort((a, b) => a.name.localeCompare(b.name, "ru"));

  const claim = new Map(claims.rows.map(r => [r.id, r]));
  const totals = { count: sales.length, total: 0, cash: 0, nonCash: 0, credit: 0, received: 0 };
  const rows = sales.map(s => {
    const c = claim.get(s.id);
    // Возвращённое из продажи вычитается: иначе «безнал» прирос бы на возврат.
    const total = Math.max(0, round2(Number(s.total) - (c?.returned ?? 0)));
    const cash = s.closedAt ? 0 : c?.claimed ?? 0;
    const credit = Math.max(0, round2((c?.due ?? total) - (c?.claimed ?? 0)));
    const rest = Math.max(0, round2(total - cash - credit));
    totals.total += total; totals.cash += cash; totals.credit += credit;
    if (s.closedAt) totals.received += rest; else totals.nonCash += rest;
    return { id: s.id, orderNumber: s.orderNumber, shopName: s.shopName, total, paymentMethod: s.paymentMethod, deliveredAt: s.deliveredAt, cash, credit, closed: s.closedAt != null };
  });
  for (const k of ["total", "cash", "nonCash", "credit", "received"] as const) totals[k] = round2(totals[k]);
  return { since: last?.at ?? null, lines, sales: rows, totals };
}

/** Как товар выглядит и чем его ищут — для телефона. Ни суммам, ни вечернему расчёту это не нужно. */
async function goodsCards(db: Db, tenantId: number, ids: number[]) {
  const rows = ids.length ? await db.select({
    id: products.id, code: products.code, barcode: products.barcode, category: products.category,
    photoUrl: photoRef("product", products.id, products.photoUrl, products.updatedAt),
  }).from(products).where(and(eq(products.tenantId, tenantId), inArray(products.id, ids))) : [];
  return new Map(rows.map(r => [r.id, r]));
}

export interface SettleInput {
  vanId: number;
  /** Каждая позиция кузова: сколько было на экране и сколько насчитали на самом деле. */
  lines: Array<{ productId: number; expected: number; returned: number }>;
  /** Сколько наличных стояло на экране — и сколько курьер отдал. */
  cashExpected: number;
  cashReceived: number;
  note?: string;
}

export const VanSettlement = {
  async day(db: Db, tenantId: number, actor: Actor, vanId: number) {
    const van = await vanOf(db, tenantId, vanId);
    assertVanAccess(actor, van);
    const [driver] = van.driverId ? await db.select({ name: users.name }).from(users).where(eq(users.id, van.driverId)).limit(1) : [];
    const day = await daySummary(db, tenantId, vanId);
    const cards = await goodsCards(db, tenantId, day.lines.map(l => l.productId));
    const lines = day.lines.map(l => {
      const card = cards.get(l.productId);
      return { ...l, code: card?.code ?? null, barcode: card?.barcode ?? null, category: card?.category ?? null, photoUrl: card?.photoUrl ?? null };
    });
    return { van: { id: van.id, name: van.name, plate: van.plate, driverId: van.driverId, driverName: driver?.name ?? null }, ...day, lines };
  },

  async settle(db: Db, tenantId: number, actor: Actor, input: SettleInput, now = new Date()) {
    const note = input.note ? sanitizeString(input.note).slice(0, 300) : null;
    const done = await db.transaction(async (tx) => {
      const van = await vanOf(tx, tenantId, input.vanId, true);
      if (!van.driverId) throw badRequest("У машины нет водителя — недостачу не на кого записать");
      // Замки — до первого обычного чтения: снимок для сводки берётся уже после них.
      // Заказы раньше остатка — тот же порядок, что у смены статуса и отмены.
      const open = await tx.select({ id: orders.id }).from(orders).where(openVanOrders(tenantId, [van.id])).orderBy(orders.id).for("update");
      const stock = await tx.select({ productId: products.id, name: products.name, unit: products.unit, unitPrice: products.unitPrice, onHand: warehouseStock.currentStock })
        .from(warehouseStock).innerJoin(products, eq(products.id, warehouseStock.productId))
        .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, van.id), sql`${warehouseStock.currentStock} > 0`)).for("update");
      const day = await daySummary(tx, tenantId, van.id);
      const main = await mainWarehouse(tx, tenantId);
      if (!stock.length && !open.length) throw badRequest(`Машина «${van.name}» уже рассчитана`);

      // Пока считали, курьер мог продать ещё: расчёт по старым числам записал бы ему ложную недостачу.
      const counted = new Map(input.lines.map(l => [l.productId, l]));
      if (counted.size !== input.lines.length) throw badRequest("Товар повторяется в расчёте");
      const stale = stock.some(s => { const c = counted.get(s.productId); return !c || qty(c.expected) !== qty(s.onHand); })
        || input.lines.some(l => !stock.some(s => s.productId === l.productId));
      if (stale) throw badRequest("Остаток машины изменился, пока вы считали, — обновите расчёт");
      if (round2(input.cashExpected) !== day.totals.cash) throw badRequest("Сумма продаж изменилась, пока вы считали, — обновите расчёт");
      const cashReceived = round2(input.cashReceived);
      if (cashReceived > day.totals.cash) throw badRequest("Наличных больше, чем записано продажами. Лишнее примите отдельной оплатой магазина");

      const lines: VanSettlementLine[] = stock.map(s => {
        const expected = qty(s.onHand), actual = qty(counted.get(s.productId)!.returned);
        return {
          productId: s.productId, name: s.name, unit: s.unit, unitPrice: Number(s.unitPrice), expected, returned: actual,
          shortage: Math.max(0, round2(expected - actual)), surplus: Math.max(0, round2(actual - expected)),
        };
      });
      const goodsShortage = round2(lines.reduce((sum, l) => sum + round2(l.shortage * l.unitPrice), 0));

      const [ins] = await tx.insert(vanSettlements).values({
        tenantId, vanId: van.id, driverId: van.driverId, salesCount: day.totals.count, salesTotal: day.totals.total.toFixed(2),
        cashClaimed: day.totals.cash.toFixed(2), cashReceived: cashReceived.toFixed(2), goodsShortage: goodsShortage.toFixed(2), lines, note, createdBy: actor.id, createdAt: now,
      });
      const id = Number(ins.insertId);

      // Чего нет в кузове — списать с машины; остальное — на склад; найденное сверх — приходом на склад.
      const back = lines.map(l => ({ productId: l.productId, quantity: round2(l.expected - l.shortage) })).filter(l => l.quantity > 0);
      const short = lines.filter(l => l.shortage > 0);
      if (short.length) {
        await applyStockEffect(tx, {
          tenantId, warehouseId: van.id, items: short.map(l => ({ productId: l.productId, quantity: l.shortage })),
          shift: { onHand: -1, held: 0 }, reason: "inventory", referenceId: id, notes: `Недостача при расчёте машины «${van.name}»`, expiredToo: true,
        });
      }
      if (back.length) {
        await transferStock(tx as unknown as Db, tenantId, actor, { fromWarehouseId: van.id, toWarehouseId: main.id, items: back, van: "unload", notes: `Вечерний расчёт машины «${van.name}»` });
      }
      for (const l of lines.filter(x => x.surplus > 0)) {
        await receiveStock(tx, { tenantId, warehouseId: main.id, productId: l.productId, quantity: l.surplus, reason: "inventory", referenceId: id, notes: `Излишек при расчёте машины «${van.name}»` });
      }
      if (goodsShortage > 0) {
        await tx.insert(courierDebts).values({
          tenantId, userId: van.driverId, type: "shortage", amount: goodsShortage.toFixed(2), settlementId: id, createdBy: actor.id, createdAt: now,
          note: `Машина «${van.name}»: ${short.map(l => `${l.name} −${l.shortage}`).join(", ")}`.slice(0, 300),
        });
      }

      // Деньги: сданного хватает на первые продажи целиком, нехватка остаётся на последних.
      const claimOf = new Map(day.sales.map(s => [s.id, s.cash]));
      let left = cashReceived;
      for (const o of open) {
        const give = Math.min(left, claimOf.get(o.id) ?? 0);
        left = round2(left - give);
        await OrderCloseService.close(tx as unknown as Db, tenantId, actor, { orderId: o.id, cashReceived: give, acceptDebt: true, note: `Расчёт машины «${van.name}»`, quiet: true }, now);
      }

      const [moved] = await tx.select({ id: sql<number>`coalesce(max(${stockTransfers.id}), 0)` }).from(stockTransfers)
        .where(and(eq(stockTransfers.tenantId, tenantId), or(eq(stockTransfers.toWarehouseId, van.id), eq(stockTransfers.fromWarehouseId, van.id))));
      const [sold] = await tx.select({ id: sql<number>`coalesce(max(${orders.id}), 0)` }).from(orders).where(and(eq(orders.tenantId, tenantId), eq(orders.warehouseId, van.id)));
      await tx.update(vanSettlements).set({ lastTransferId: Number(moved?.id ?? 0), lastOrderId: Number(sold?.id ?? 0) }).where(eq(vanSettlements.id, id));

      const cashShortage = round2(day.totals.cash - cashReceived);
      await recordAudit(tx as unknown as Db, {
        tenantId, actorId: actor.id, actorName: actor.name, action: "van.settled", targetType: "warehouse", targetId: van.id, targetLabel: van.name,
        meta: { driverId: van.driverId, total: day.totals.total, claimed: day.totals.cash, cashReceived, cashShortage, goodsShortage, items: lines.length },
      }, { strict: true });
      return { id, vanName: van.name, driverId: van.driverId, goodsShortage, cashShortage, closed: open.length };
    });
    await invalidateReports(tenantId, "order.close");
    await invalidateReports(tenantId, "stock.transfer");

    if (done.goodsShortage > 0 || done.cashShortage > 0) {
      const sum = (n: number) => tgEscape(n.toLocaleString("ru-RU"));
      inBackground(notifyTenantRole(tenantId, "ceo",
        `⚠️ <b>Недостача по машине «${tgEscape(done.vanName)}»</b>\nТовар: ${sum(done.goodsShortage)} · наличные: ${sum(done.cashShortage)}\nПринял: ${tgEscape(actor.name)}`,
      ).catch(() => { /* уведомление — не проводка */ }));
    }
    return { id: done.id, goodsShortage: done.goodsShortage, cashShortage: done.cashShortage, closed: done.closed };
  },

  /** Прошлые расчёты — для офиса: спросят «что было во вторник». */
  async history(db: Db, tenantId: number, vanId?: number) {
    const author = alias(users, "author");
    const rows = await db.select({
      id: vanSettlements.id, createdAt: vanSettlements.createdAt, vanName: warehouses.name, driverName: users.name, createdByName: author.name,
      salesCount: vanSettlements.salesCount, salesTotal: vanSettlements.salesTotal, cashClaimed: vanSettlements.cashClaimed, cashReceived: vanSettlements.cashReceived,
      goodsShortage: vanSettlements.goodsShortage, lines: vanSettlements.lines, note: vanSettlements.note,
    }).from(vanSettlements).innerJoin(warehouses, eq(warehouses.id, vanSettlements.vanId))
      .leftJoin(users, eq(users.id, vanSettlements.driverId)).leftJoin(author, eq(author.id, vanSettlements.createdBy))
      .where(and(eq(vanSettlements.tenantId, tenantId), ...(vanId ? [eq(vanSettlements.vanId, vanId)] : [])))
      .orderBy(desc(vanSettlements.id)).limit(50);
    return rows.map(r => ({ ...r, salesTotal: Number(r.salesTotal), cashClaimed: Number(r.cashClaimed), cashReceived: Number(r.cashReceived), goodsShortage: Number(r.goodsShortage) }));
  },

  /** Долги за недостачу товара: офису — по всем, курьеру — свой. */
  async debts(db: Db, tenantId: number, actor: Actor) {
    const mine = and(eq(courierDebts.tenantId, tenantId), ...(isOffice(actor.role) ? [] : [eq(courierDebts.userId, actor.id)]));
    const [people, rows] = await Promise.all([
      db.select({ userId: courierDebts.userId, name: users.name, s: BALANCE }).from(courierDebts).innerJoin(users, eq(users.id, courierDebts.userId))
        .where(mine).groupBy(courierDebts.userId, users.name),
      db.select({ id: courierDebts.id, userId: courierDebts.userId, type: courierDebts.type, amount: courierDebts.amount, note: courierDebts.note, createdAt: courierDebts.createdAt })
        .from(courierDebts).where(mine).orderBy(desc(courierDebts.id)).limit(200),
    ]);
    return {
      people: people.map(p => ({ userId: p.userId, name: p.name, balance: round2(Number(p.s)) })).sort((a, b) => b.balance - a.balance),
      rows: rows.map(r => ({ ...r, amount: Number(r.amount) })),
    };
  },

  /** Курьер вернул деньги за недостачу. Больше долга не принять. */
  async repay(db: Db, tenantId: number, actor: Actor, input: { userId: number; amount: number; note?: string }) {
    const amount = round2(input.amount);
    if (!(amount > 0)) throw badRequest("Укажите сумму больше нуля");
    return db.transaction(async (tx) => {
      // Замок на человеке: два оператора разом не погасят один долг дважды.
      const [person] = await tx.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.id, input.userId), eq(users.tenantId, tenantId))).for("update").limit(1);
      if (!person) throw badRequest("Сотрудник не найден");
      const [r] = await tx.select({ s: BALANCE }).from(courierDebts).where(and(eq(courierDebts.tenantId, tenantId), eq(courierDebts.userId, person.id)));
      const balance = round2(Number(r?.s ?? 0));
      if (amount > balance) throw badRequest(`Долг ${balance.toFixed(0)} — принять больше нельзя`);
      await tx.insert(courierDebts).values({ tenantId, userId: person.id, type: "repayment", amount: amount.toFixed(2), note: input.note ? sanitizeString(input.note).slice(0, 300) : null, createdBy: actor.id });
      const remaining = round2(balance - amount);
      await recordAudit(tx as unknown as Db, { tenantId, actorId: actor.id, actorName: actor.name, action: "van.debt_repaid", targetType: "user", targetId: person.id, targetLabel: person.name, meta: { amount, remaining } }, { strict: true });
      return { balance: remaining };
    });
  },
};

const BALANCE = sql<string>`coalesce(sum(case when ${courierDebts.type} = 'shortage' then ${courierDebts.amount} else -${courierDebts.amount} end), 0)`;
