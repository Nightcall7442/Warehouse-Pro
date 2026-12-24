import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { warehouses, warehouseStock, products, users, settings, orders, orderItems, payments, shops, stockTransfers } from "@db/schema";
import { planHasProTools } from "../../contracts/constants";
import { badRequest } from "../lib/errors";
import { cameLate, eventTime } from "../lib/event-time";
import { sanitizeString } from "../lib/sanitize";
import { shopMatches } from "../lib/order-search";
import { PHONE_TAIL } from "../lib/search-text";
import { isDuplicateEntry } from "../lib/db-errors";
import { photoRef } from "../lib/photo-url";
import { invalidateReports } from "../lib/report-cache";
import { transferStock } from "./stock-transfer";
import { applyStockEffect, expiredByProduct } from "./stock-ledger";
import { resolvePrices } from "./price-resolver";
import { overdueHold } from "./overdue-hold";
import { recalcShopDebt } from "./shop-debt";
import { recordAudit } from "./audit-log";
import { mergeDuplicateItems, nextOrderNumber, isIdempotencyDuplicate, type Db, type Tx } from "./order-shared";

/*
  Ван-селлинг: курьер берёт товар со склада и продаёт с машины.

  ── Как устроено ────────────────────────────────────────────────────────────

  Машина — склад (warehouses.kind = van) с водителем. Утром в неё грузят
  товар перемещением; днём водитель продаёт: заказ рождается доставленным,
  товар уходит с остатка машины, наличные — «на руках», как у любой доставки.
  Вечером — расчёт (services/van-settlement.ts): остаток на склад, недостача
  товара — долг курьера, наличные — офису.

  Всё на существующих дверях: остаток двигает stock-ledger, перемещение —
  stock-transfer, деньги — payments. Отчёты не знают, что товар ехал в машине.

  Возможность выключена, пока директор не включит её в настройках.

  ── Замок ───────────────────────────────────────────────────────────────────

  Загрузка, продажа и расчёт берут замок на строке машины первым делом. Иначе
  продажа, пришедшая посреди вечернего расчёта, ушла бы с уже сданной машины.
*/

export type Actor = { id: number; name: string; role: string };
export type VanItem = { productId: number; quantity: number };
export const VAN_DRIVER_ROLES = ["courier", "agent", "supervisor"] as const;
export const isOffice = (role: string) => role === "ceo" || role === "operator";
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function planAllowsVan(plan: string): boolean {
  return planHasProTools(plan);
}

export async function vanEnabled(db: Db, tenantId: number): Promise<boolean> {
  const [row] = await db.select({ on: settings.vanSellingEnabled }).from(settings).where(eq(settings.tenantId, tenantId)).limit(1);
  return Boolean(row?.on);
}

/** Включён ли ван-селлинг и позволяет ли тариф; отказ называет причину. */
export async function assertVanSelling(db: Db, tenantId: number, plan: string): Promise<void> {
  if (!planAllowsVan(plan)) throw badRequest("Ван-селлинг доступен на тарифах Стандарт, Pro и Exclusive");
  if (!(await vanEnabled(db, tenantId))) throw badRequest("Ван-селлинг выключен — включите его в Настройках");
}

/** Машина организации. lock — первым запросом сделки (см. «Замок» выше). */
export async function vanOf(db: Db | Tx, tenantId: number, vanId: number, lock = false) {
  const q = db.select({ id: warehouses.id, name: warehouses.name, plate: warehouses.plate, driverId: warehouses.driverId, kind: warehouses.kind, status: warehouses.status })
    .from(warehouses).where(and(eq(warehouses.id, vanId), eq(warehouses.tenantId, tenantId))).limit(1);
  const [van] = lock ? await q.for("update") : await q;
  if (!van || van.kind !== "van") throw badRequest("Машина не найдена");
  return van;
}

/** Чужую машину видит и ведёт только офис; водитель — свою. */
export function assertVanAccess(actor: Actor, van: { driverId: number | null }): void {
  if (!isOffice(actor.role) && van.driverId !== actor.id) throw badRequest("Это не ваша машина");
}

export async function mainWarehouse(db: Db | Tx, tenantId: number) {
  const [wh] = await db.select({ id: warehouses.id, name: warehouses.name }).from(warehouses)
    .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.isDefault, true))).limit(1);
  if (!wh) throw badRequest("Основной склад не найден");
  return wh;
}

/** Продажи машины, по которым деньги ещё не приняты. */
export const openVanOrders = (tenantId: number, vanIds: number[]) =>
  and(eq(orders.tenantId, tenantId), inArray(orders.warehouseId, vanIds), eq(orders.status, "delivered"), isNull(orders.deletedAt), isNull(orders.closedAt));

/** Есть ли за машинами нерассчитанное: товар в кузове или непринятые деньги. */
async function unsettled(db: Db | Tx, tenantId: number, vanIds: number[]): Promise<boolean> {
  if (!vanIds.length) return false;
  const [stock] = await db.select({ id: warehouseStock.id }).from(warehouseStock)
    .where(and(eq(warehouseStock.tenantId, tenantId), inArray(warehouseStock.warehouseId, vanIds), sql`${warehouseStock.currentStock} > 0`)).limit(1);
  if (stock) return true;
  const [order] = await db.select({ id: orders.id }).from(orders).where(openVanOrders(tenantId, vanIds)).limit(1);
  return Boolean(order);
}

export const VanService = {
  async setEnabled(db: Db, tenantId: number, plan: string, actor: Actor, enabled: boolean) {
    if (enabled && !planAllowsVan(plan)) throw badRequest("Ван-селлинг доступен на тарифах Стандарт, Pro и Exclusive");
    if (!enabled) {
      const vans = await db.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.kind, "van")));
      // Экран расчёта исчез бы вместе с тумблером, а товар и деньги остались бы у курьера.
      if (await unsettled(db, tenantId, vans.map(v => v.id))) throw badRequest("Сначала рассчитайте машины: в них есть товар или непринятые деньги");
    }
    await db.update(settings).set({ vanSellingEnabled: enabled }).where(eq(settings.tenantId, tenantId));
    await recordAudit(db, { tenantId, actorId: actor.id, actorName: actor.name, action: enabled ? "van.enabled" : "van.disabled", targetType: "settings", targetId: tenantId, meta: {} });
    return { ok: true };
  },

  /** Машины: водитель и что в кузове. Офису — все, водителю — его. */
  async list(db: Db, tenantId: number, actor: Actor) {
    const vans = await db.select({
      id: warehouses.id, name: warehouses.name, plate: warehouses.plate, driverId: warehouses.driverId, status: warehouses.status, driverName: users.name,
    }).from(warehouses).leftJoin(users, eq(users.id, warehouses.driverId))
      .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.kind, "van"),
        ...(isOffice(actor.role) ? [] : [eq(warehouses.driverId, actor.id), eq(warehouses.status, "active")])))
      .orderBy(warehouses.name);
    if (!vans.length) return [];
    const stock = await db.select({
      warehouseId: warehouseStock.warehouseId,
      items: sql<number>`count(*)`,
      units: sql<number>`coalesce(sum(${warehouseStock.currentStock}), 0)`,
      value: sql<number>`coalesce(sum(${warehouseStock.currentStock} * ${products.unitPrice}), 0)`,
    }).from(warehouseStock).innerJoin(products, eq(products.id, warehouseStock.productId))
      .where(and(eq(warehouseStock.tenantId, tenantId), inArray(warehouseStock.warehouseId, vans.map(v => v.id)), sql`${warehouseStock.currentStock} > 0`))
      .groupBy(warehouseStock.warehouseId);
    const of = new Map(stock.map(s => [Number(s.warehouseId), s]));
    return vans.map(v => ({ ...v, items: Number(of.get(v.id)?.items ?? 0), units: Number(of.get(v.id)?.units ?? 0), value: round2(Number(of.get(v.id)?.value ?? 0)) }));
  },

  /** Завести или поправить машину. */
  async save(db: Db, tenantId: number, actor: Actor, input: { id?: number; name: string; plate?: string | null; driverId: number | null; status?: "active" | "inactive" }) {
    const name = sanitizeString(input.name).trim();
    if (!name) throw badRequest("У машины должно быть название");
    const plate = input.plate ? sanitizeString(input.plate).trim().toUpperCase().slice(0, 20) || null : null;
    const status = input.status ?? "active";
    return db.transaction(async (tx) => {
      const before = input.id ? await vanOf(tx, tenantId, input.id, true) : null;
      if (before && (before.driverId !== input.driverId || (before.status === "active" && status === "inactive")) && await unsettled(tx, tenantId, [before.id])) {
        throw badRequest(`Сначала рассчитайте машину «${before.name}»: в ней есть товар или непринятые деньги водителя`);
      }
      if (input.driverId) {
        // Замок на водителе: две машины, сохранённые разом, не получат одного человека.
        const [d] = await tx.select({ role: users.role, status: users.status }).from(users)
          .where(and(eq(users.id, input.driverId), eq(users.tenantId, tenantId))).for("update").limit(1);
        if (!d || !(VAN_DRIVER_ROLES as readonly string[]).includes(d.role) || d.status !== "active") throw badRequest("Водителем может быть активный курьер, агент или супервайзер");
        const [busy] = await tx.select({ name: warehouses.name }).from(warehouses)
          .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.kind, "van"), eq(warehouses.status, "active"), eq(warehouses.driverId, input.driverId), ...(input.id ? [ne(warehouses.id, input.id)] : []))).limit(1);
        if (busy && status === "active") throw badRequest(`Этот водитель уже на машине «${busy.name}»`);
      }
      let id = input.id ?? 0;
      if (before) {
        await tx.update(warehouses).set({ name, plate, driverId: input.driverId, status }).where(and(eq(warehouses.id, before.id), eq(warehouses.tenantId, tenantId)));
      } else {
        const [r] = await tx.insert(warehouses).values({ tenantId, name, plate, driverId: input.driverId, kind: "van", isDefault: false });
        id = Number(r.insertId);
      }
      await recordAudit(tx as unknown as Db, { tenantId, actorId: actor.id, actorName: actor.name, action: before ? "van.updated" : "van.created", targetType: "warehouse", targetId: id, targetLabel: name, meta: { plate, driverId: input.driverId, status } }, { strict: true });
      return { id };
    });
  },

  /**
   * Загрузка (склад → машина) или сдача части днём (машина → склад). Проводит склад.
   * Повтор с тем же ключом второй раз не грузит: ответ мог потеряться по дороге.
   */
  async move(db: Db, tenantId: number, actor: Actor, input: { vanId: number; direction: "load" | "unload"; items: VanItem[]; note?: string; idempotencyKey?: string }) {
    const load = input.direction === "load";
    const { count, idempotent } = await db.transaction(async (tx) => {
      const van = await vanOf(tx, tenantId, input.vanId, true);
      if (input.idempotencyKey) {
        // Под замком машины: два одинаковых запроса разом встают в очередь.
        const done = await tx.select({ productId: stockTransfers.productId, quantity: stockTransfers.quantity, to: stockTransfers.toWarehouseId }).from(stockTransfers)
          .where(and(eq(stockTransfers.tenantId, tenantId), eq(stockTransfers.idempotencyKey, input.idempotencyKey)));
        if (done.length) {
          if (!sameItems(done, input.items) || done.some(d => (d.to === van.id) !== load)) throw badRequest("Эта загрузка уже проведена с другим количеством — закройте окно и проверьте остаток машины");
          return { count: done.length, idempotent: true };
        }
      }
      if (load && van.status !== "active") throw badRequest(`Машина «${van.name}» выключена`);
      if (load && !van.driverId) throw badRequest("У машины нет водителя — назначьте его в Настройках");
      const main = await mainWarehouse(tx, tenantId);
      if (load) await assertFresh(tx, tenantId, main.id, input.items);
      const note = input.note ? ` · ${sanitizeString(input.note)}` : "";
      const r = await transferStock(tx as unknown as Db, tenantId, actor, {
        fromWarehouseId: load ? main.id : van.id, toWarehouseId: load ? van.id : main.id, items: input.items, van: input.direction, idempotencyKey: input.idempotencyKey,
        notes: `${load ? "Загрузка машины" : "Сдача с машины"} «${van.name}»${note}`,
      });
      await recordAudit(tx as unknown as Db, {
        tenantId, actorId: actor.id, actorName: actor.name, action: load ? "van.loaded" : "van.unloaded", targetType: "warehouse", targetId: van.id, targetLabel: van.name,
        meta: { items: input.items.length, quantity: round2(input.items.reduce((s, i) => s + i.quantity, 0)), driverId: van.driverId },
      }, { strict: true });
      return { count: r.count, idempotent: false };
    });
    await invalidateReports(tenantId, "stock.transfer");
    return { count, idempotent };
  },

  /** Магазины для продажи с машины: справочник агента курьеру закрыт, а продавать ему кому-то надо. */
  async shops(db: Db, tenantId: number, actor: Actor, { search, near }: { search?: string; near?: { lat: number; lng: number } } = {}) {
    if (!isOffice(actor.role) && !(await this.list(db, tenantId, actor)).length) throw badRequest("У вас нет машины — её назначает директор в Настройках");
    const q = search?.trim().replace(/[%_\\]/g, "");
    /*
      Список режется до тридцати, поэтому ближайшие отбирает база: по алфавиту
      магазин, у двери которого стоит машина, в него мог и не попасть. Квадрат
      расстояния — порядок тот же, а градус долготы здесь короче градуса широты.
    */
    const narrow = near ? Math.cos((near.lat * Math.PI) / 180) ** 2 : 1;
    const nearest = near ? [
      sql`(${shops.gpsLat} IS NULL OR ${shops.gpsLng} IS NULL)`,
      sql`(${shops.gpsLat} - ${near.lat}) * (${shops.gpsLat} - ${near.lat}) + (${shops.gpsLng} - ${near.lng}) * (${shops.gpsLng} - ${near.lng}) * ${narrow}`,
    ] : [];
    return db.select({
      id: shops.id, name: shops.name, ownerName: shops.ownerName, address: shops.address, debt: shops.debt, creditLimit: shops.creditLimit,
      photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt), gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
    })
      .from(shops)
      .where(and(eq(shops.tenantId, tenantId), eq(shops.status, "active"), ...(q ? [shopMatches(q, shops, PHONE_TAIL)] : [])))
      .orderBy(...nearest, shops.name).limit(30);
  },

  /**
   * Сколько заплатит этот магазин: у него может быть свой прайс-лист и цена от
   * количества. Телефон показывает эту сумму, а не цену каталога — иначе
   * курьер взял бы одни деньги, а в заказе стояли бы другие.
   */
  async quote(db: Db, tenantId: number, actor: Actor, input: { vanId: number; shopId: number; items: VanItem[] }) {
    assertVanAccess(actor, await vanOf(db, tenantId, input.vanId));
    const p = await priceItems(db, tenantId, input.shopId, input.items);
    return { total: p.total, lines: p.lines.map(l => ({ productId: l.productId, price: l.price })) };
  },

  /** Продажа с машины: заказ рождается доставленным, товар уходит сразу. Повтор с тем же ключом второй раз не продаёт. */
  async sale(db: Db, tenantId: number, actor: Actor, input: {
    vanId: number; shopId: number; items: VanItem[]; paymentMethod: "cash" | "card" | "transfer" | "debt";
    /** Сколько заплатили сейчас; пусто — всё (в долг — ничего). */
    paidAmount?: number;
    /** Сумма, которую курьер видел и назвал магазину. */
    expectedTotal: number;
    notes?: string; idempotencyKey: string;
    /** Когда продали: связь у магазина пропала, и продажа дошла позже (lib/event-time). */
    recordedAt?: string;
  }) {
    const repeat = async () => {
      const [o] = await db.select({ id: orders.id, orderNumber: orders.orderNumber, total: orders.total, shopId: orders.shopId, warehouseId: orders.warehouseId, paymentMethod: orders.paymentMethod }).from(orders)
        .where(and(eq(orders.tenantId, tenantId), eq(orders.idempotencyKey, input.idempotencyKey))).limit(1);
      if (!o) return null;
      /*
        Ключ тот же, а продажа другая: ответ потерялся, курьер поправил
        количество и нажал ещё раз. Молча вернуть прежний заказ — значит
        сказать «продано» про то, чего в учёте нет.
      */
      const [rows, [pay]] = await Promise.all([
        db.select({ productId: orderItems.productId, quantity: orderItems.quantity }).from(orderItems).where(eq(orderItems.orderId, o.id)),
        db.select({ amount: payments.amount }).from(payments)
          .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, o.id), eq(payments.type, "payment"), isNull(payments.reversalOf))).orderBy(payments.id).limit(1),
      ]);
      const paid = round2(input.paidAmount ?? (input.paymentMethod === "debt" ? 0 : input.expectedTotal));
      if (o.shopId !== input.shopId || o.warehouseId !== input.vanId || o.paymentMethod !== input.paymentMethod || !sameItems(rows, input.items) || Math.abs(Number(pay?.amount ?? 0) - paid) >= 0.01) {
        throw badRequest(`Эта продажа уже записана: заказ ${o.orderNumber} на ${Number(o.total).toFixed(0)}. Изменения в него не попали — проверьте заказ и оформите остальное новой продажей`);
      }
      return { id: o.id, orderNumber: o.orderNumber, total: Number(o.total), idempotent: true };
    };
    const done = await repeat();
    if (done) return done;

    let result: { id: number; orderNumber: string; total: number };
    try {
      result = await db.transaction(async (tx) => {
        const van = await vanOf(tx, tenantId, input.vanId, true);
        assertVanAccess(actor, van);
        if (van.status !== "active") throw badRequest(`Машина «${van.name}» выключена`);
        // Офис проводит продажу за водителя: деньги и товар всё равно на водителе.
        const seller = van.driverId;
        if (!seller) throw badRequest("У машины нет водителя — назначьте его в Настройках");

        const { lines, total } = await priceItems(tx, tenantId, input.shopId, input.items);
        if (Math.abs(total - input.expectedTotal) >= 0.01) throw badRequest("Цена изменилась — проверьте сумму и продайте ещё раз");
        const paid = round2(input.paidAmount ?? (input.paymentMethod === "debt" ? 0 : total));
        if (paid > total) throw badRequest("Оплата больше суммы продажи");
        if (input.paymentMethod === "debt" && paid > 0) throw badRequest("Часть заплатили — выберите, чем: наличные, карта или перевод");
        if (input.paymentMethod !== "debt" && paid <= 0) throw badRequest("Укажите, сколько заплатил магазин, или выберите «В долг»");
        const credit = round2(total - paid);

        const ids = lines.map(l => l.productId);
        const stock = await tx.select({ productId: warehouseStock.productId, available: warehouseStock.available }).from(warehouseStock)
          .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, van.id), inArray(warehouseStock.productId, ids))).for("update");
        const inVan = new Map(stock.map(r => [r.productId, Number(r.available)]));
        const expired = await expiredByProduct(tx, tenantId, van.id, ids);
        for (const l of lines) {
          const have = round2((inVan.get(l.productId) ?? 0) - (expired.get(l.productId) ?? 0));
          if (have < l.quantity) throw badRequest(`«${l.name}»: в машине годного ${have}, а в продаже ${l.quantity}`);
        }

        // Магазин — под замком после остатка: тот же порядок, что у оформления и доставки.
        const [shop] = await tx.select({ name: shops.name, status: shops.status, debt: shops.debt, creditLimit: shops.creditLimit }).from(shops)
          .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, tenantId))).for("update").limit(1);
        if (!shop) throw badRequest("Магазин не найден в вашей организации");
        if (shop.status === "inactive") throw badRequest(`Магазин «${shop.name}» в архиве — продать ему нельзя`);
        if (credit > 0) await assertCredit(tx, tenantId, input.shopId, shop, credit);

        const now = new Date();
        const soldAt = eventTime(input.recordedAt, now);
        const orderNumber = await insertOrder(tx, tenantId, (number) => ({
          tenantId, orderNumber: number, shopId: input.shopId, agentId: seller, courierId: seller, warehouseId: van.id,
          status: "delivered" as const, deliveryStatus: "delivered" as const, deliveredAt: soldAt, ...(cameLate(soldAt, now) ? { createdAt: soldAt, receivedAt: now } : {}),
          deliveryResult: credit > 0 ? "partial_paid" : "paid",
          subtotal: total.toFixed(2), discount: "0.00", total: total.toFixed(2),
          notes: input.notes ? sanitizeString(input.notes) : null, idempotencyKey: input.idempotencyKey, paymentMethod: input.paymentMethod,
        }));
        const id = orderNumber.id;
        await tx.insert(orderItems).values(lines.map(l => ({
          orderId: id, productId: l.productId, quantity: String(l.quantity), deliveredQuantity: String(l.quantity),
          unitPrice: l.price.toFixed(2), costPrice: l.costPrice, subtotal: round2(l.price * l.quantity).toFixed(2), priceListId: l.priceListId,
        })));
        // Резерва у продажи с машины нет: товар уходит с остатка сразу.
        await applyStockEffect(tx, {
          tenantId, warehouseId: van.id, items: lines.map(l => ({ productId: l.productId, quantity: l.quantity })),
          shift: { onHand: -1, held: 0 }, reason: "order_delivery", referenceId: id, notes: `Продажа с машины «${van.name}» ${orderNumber.number}`,
        });
        if (paid > 0 && input.paymentMethod !== "debt") {
          await tx.insert(payments).values({
            tenantId, shopId: input.shopId, orderId: id, amount: paid.toFixed(2), type: "payment", paymentMethod: input.paymentMethod,
            status: credit > 0 ? "partially_paid" : "paid", totalOrderAmount: total.toFixed(2), paidAmount: paid.toFixed(2), debtAmount: credit.toFixed(2),
            paidAt: soldAt, notes: `Продажа с машины «${van.name}»`, createdBy: seller,
          });
        }
        await recalcShopDebt(tx, tenantId, input.shopId);
        await recordAudit(tx as unknown as Db, {
          tenantId, actorId: actor.id, actorName: actor.name, action: "van.sale", targetType: "order", targetId: id, targetLabel: `${orderNumber.number} · ${shop.name}`,
          meta: { van: van.name, total, paid, method: input.paymentMethod, driverId: seller },
        }, { strict: true });
        return { id, orderNumber: orderNumber.number, total };
      });
    } catch (err) {
      // Два одинаковых запроса разом (телефон повторил при плохой связи): второй получает заказ первого.
      if (isIdempotencyDuplicate(err)) { const twin = await repeat(); if (twin) return twin; }
      throw err;
    }
    await invalidateReports(tenantId, "order");
    return { ...result, idempotent: false };
  },
};

/** Тот же ли товар в том же количестве — порядок и повтор строк не важны. */
function sameItems(done: Array<{ productId: number; quantity: string | number }>, asked: VanItem[]): boolean {
  const sum = (rows: Array<{ productId: number; quantity: string | number }>) => {
    const m = new Map<number, number>();
    for (const r of rows) m.set(r.productId, round2((m.get(r.productId) ?? 0) + Number(r.quantity)));
    return m;
  };
  const a = sum(done), b = sum(asked);
  return a.size === b.size && [...a].every(([id, q]) => b.get(id) === q);
}

/** Цена строк для магазина: прайс-лист поверх карточки, считает сервер. */
async function priceItems(db: Db | Tx, tenantId: number, shopId: number, input: VanItem[]) {
  const items = mergeDuplicateItems(input.map(i => ({ productId: i.productId, quantity: String(round2(i.quantity)) }))).map(i => ({ productId: i.productId, quantity: Number(i.quantity) }));
  if (!items.length || items.some(i => !(i.quantity > 0))) throw badRequest("В продаже нет ни одного товара");
  const rows = await db.select({ id: products.id, name: products.name, unitPrice: products.unitPrice, costPrice: products.costPrice }).from(products)
    .where(and(inArray(products.id, items.map(i => i.productId)), eq(products.tenantId, tenantId)));
  const byId = new Map(rows.map(p => [p.id, p]));
  if (items.some(i => !byId.has(i.productId))) throw badRequest("Товар не найден в каталоге");
  const resolved = await resolvePrices(db as Tx, tenantId, { shopId, priceListId: null }, items, new Map(rows.map(p => [p.id, p.unitPrice])));
  const lines = items.map(i => {
    const p = byId.get(i.productId)!, r = resolved.get(i.productId);
    return { ...i, name: p.name, costPrice: p.costPrice ?? "0.00", price: Number(r?.price ?? p.unitPrice), priceListId: r?.priceListId ?? null };
  });
  return { lines, total: round2(lines.reduce((s, l) => s + l.price * l.quantity, 0)) };
}

/** Просроченное в машину не грузят: продать его всё равно нельзя. */
async function assertFresh(tx: Tx, tenantId: number, warehouseId: number, items: VanItem[]) {
  const ids = items.map(i => i.productId);
  const rows = await tx.select({ productId: warehouseStock.productId, available: warehouseStock.available, name: products.name })
    .from(warehouseStock).innerJoin(products, eq(products.id, warehouseStock.productId))
    .where(and(eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, warehouseId), inArray(warehouseStock.productId, ids))).for("update");
  const expired = await expiredByProduct(tx, tenantId, warehouseId, ids);
  for (const it of items) {
    const row = rows.find(r => r.productId === it.productId);
    const have = round2(Number(row?.available ?? 0) - (expired.get(it.productId) ?? 0));
    if (have < it.quantity) throw badRequest(`«${row?.name ?? `товар #${it.productId}`}»: на складе годного ${have}, а в загрузке ${it.quantity}`);
  }
}

/**
 * Можно ли этому магазину в долг на эту сумму.
 *
 * Наличные, которые курьеры ещё не сдали, долг магазина не гасят до вечера
 * (services/shop-debt.ts). Для учёта это верно, а для лимита — нет: магазин,
 * заплативший утром наличными, днём получал бы отказ за уже оплаченный товар.
 */
async function assertCredit(tx: Tx, tenantId: number, shopId: number, shop: { name: string; debt: string | null; creditLimit: string | null }, credit: number) {
  const overdue = await overdueHold(tx, tenantId, shopId);
  if (overdue) throw badRequest(`У магазина «${shop.name}» просроченный долг — продажа только с полной оплатой`);
  if (shop.creditLimit == null) return;
  const [cash] = await tx.select({ s: sql<string>`coalesce(sum(${payments.amount}), 0)` }).from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.shopId, shopId), eq(payments.type, "payment"), eq(payments.paymentMethod, "cash"), isNull(payments.receivedAt)));
  const debt = Math.max(0, round2(Number(shop.debt ?? 0) - Math.max(0, Number(cash?.s ?? 0))));
  const limit = Number(shop.creditLimit);
  if (round2(debt + credit) > limit) throw badRequest(`Кредитный лимит магазина «${shop.name}» ${limit.toFixed(0)} превышен: долг ${debt.toFixed(0)} + эта продажа ${credit.toFixed(0)}`);
}

/** Вставить заказ со следующим номером; занятый соседом номер — берём ещё один. */
async function insertOrder(tx: Tx, tenantId: number, values: (number: string) => typeof orders.$inferInsert): Promise<{ id: number; number: string }> {
  let number = await nextOrderNumber(tx, tenantId);
  for (let attempt = 0; ; attempt++) {
    try {
      const [r] = await tx.insert(orders).values(values(number));
      return { id: Number(r.insertId), number };
    } catch (err) {
      if (!isDuplicateEntry(err) || isIdempotencyDuplicate(err) || attempt >= 4) throw err;
      number = `№${Number(number.slice(1)) + 1}`;
    }
  }
}
