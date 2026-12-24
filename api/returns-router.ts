import { z } from "zod";
import { receiveStock } from "./services/stock-ledger";
import { monthRange } from "./lib/period";
import { createRouter, fieldSalesQuery, operatorQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { assertProductsBelongToTenant } from "./lib/tenant-refs";
import { returns, returnItems, orderItems, shops, users, products, orders, warehouseStock, warehouses } from "@db/schema";
import { ORDER_STATUS_LABELS, RETURN_STATUS_LABELS } from "./lib/order-status";

/** Офис видит все возвраты организации, поле — только свои. */
const isOffice = (role: string) => role === "ceo" || role === "operator";
import { eq, and, desc, sql, inArray, notInArray, isNull } from "drizzle-orm";
import { reportCached, invalidateReports, ReportTTL } from "./lib/report-cache";
import { sanitizeString } from "./lib/sanitize";
import { recalcShopDebt } from "./services/shop-debt";
import { returnDoneAt } from "./services/revenue-returns";
import { newReturnNumber, returnableLines, exceedsReturnable } from "./services/returnable";
import { productLabel } from "./services/order";
import { tiyin } from "./services/payment";

import { affectedRows } from "./lib/db-rows";
import { recordAudit, auditActor } from "./services/audit-log";
import { sinceDay } from "./lib/date-range";
/**
 * Цена товара для возврата без заказа: последняя продажа этому магазину
 * (по ней он платил), а без продаж — карточка. Нет ни того, ни другого —
 * товара нет в Map, и вызывающий отказывает.
 */
async function serverPricesForShop(db: ReturnType<typeof getDb>, tenantId: number, shopId: number, productIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(productIds)];
  const price = new Map<number, number>();
  const cards = await db.select({ id: products.id, unitPrice: products.unitPrice }).from(products)
    .where(and(eq(products.tenantId, tenantId), inArray(products.id, ids)));
  for (const c of cards) price.set(Number(c.id), Number(c.unitPrice));
  // Последняя продажа — по наибольшему id заказа; выбор в коде, чтобы не
  // зависеть от порядка строк. 500 строк с запасом покрывают историю
  // магазина по нескольким товарам; старше — цена карточки.
  const sales = await db.select({ productId: orderItems.productId, unitPrice: orderItems.unitPrice, orderId: orders.id }).from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(and(eq(orders.tenantId, tenantId), eq(orders.shopId, shopId), inArray(orderItems.productId, ids),
      notInArray(orders.status, ["cancelled", "returned"]), isNull(orders.deletedAt)))
    .orderBy(desc(orders.id)).limit(500);
  const latest = new Map<number, number>();
  for (const r of sales) {
    const pid = Number(r.productId);
    if ((latest.get(pid) ?? -1) < Number(r.orderId)) { latest.set(pid, Number(r.orderId)); price.set(pid, Number(r.unitPrice)); }
  }
  return price;
}

/**
 * Куда девать вернувшийся товар, если оператор не сказал. Брак, просрочка и
 * порча — списать: они и вернулись потому, что продавать их нельзя. Пересорт
 * и «другое» — на склад.
 */
export function defaultDisposition(reason: string): "restock" | "write_off" {
  return reason === "defect" || reason === "expired" || reason === "damaged" ? "write_off" : "restock";
}

export const returnsRouter = createRouter({
  // List returns
  list: fieldSalesQuery
    .input(z.object({
      status: z.enum(["pending", "approved", "rejected", "completed"]).optional(),
      shopId: z.number().optional(),
      orderId: z.number().optional(),
      page: z.number().default(1),
      pageSize: z.number().int().min(1).max(10000).default(25),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const conditions = [eq(returns.tenantId, ctx.tenant.id)];
      // Полю — только свои возвраты: агент видел все возвраты организации с
      // ценами и чужими именами (аудит 20.09.2026). Офису — все.
      if (!isOffice(ctx.user.role)) conditions.push(eq(returns.agentId, ctx.user.id));
      if (input?.status) conditions.push(eq(returns.status, input.status));
      if (input?.shopId) conditions.push(eq(returns.shopId, input.shopId));
      if (input?.orderId) conditions.push(eq(returns.orderId, input.orderId));

      const [data, countResult] = await Promise.all([
        db.select({
          id: returns.id,
          returnNumber: returns.returnNumber,
          orderId: returns.orderId,
          shopId: returns.shopId,
          shopName: shops.name,
          status: returns.status,
          reason: returns.reason,
          disposition: returns.disposition,
          notes: returns.notes,
          totalAmount: returns.totalAmount,
          createdAt: returns.createdAt,
          completedAt: returns.completedAt,
          // Кто завёл: источник у возврата не хранится, а человек и его роль
          // говорят офису то же самое — агент с телефона или оператор из веба.
          createdByName: users.name,
          createdByRole: users.role,
        }).from(returns)
          .leftJoin(shops, and(eq(returns.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
          .leftJoin(users, and(eq(returns.createdBy, users.id), eq(users.tenantId, ctx.tenant.id)))
          .where(and(...conditions))
          .orderBy(desc(returns.createdAt))
          .limit(input?.pageSize ?? 25)
          .offset(((input?.page ?? 1) - 1) * (input?.pageSize ?? 25)),
        db.select({ count: sql<number>`count(*)` }).from(returns).where(and(...conditions)),
      ]);

      return { data, total: Number(countResult[0]?.count ?? 0) };
    }),

  // Get return by ID with items
  getById: fieldSalesQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const [ret] = await db.select({
        id: returns.id,
        returnNumber: returns.returnNumber,
        orderId: returns.orderId,
        shopId: returns.shopId,
        shopName: shops.name,
        agentId: returns.agentId,
        agentName: users.name,
        status: returns.status,
        reason: returns.reason,
        disposition: returns.disposition,
        notes: returns.notes,
        totalAmount: returns.totalAmount,
        createdAt: returns.createdAt,
        completedAt: returns.completedAt,
      }).from(returns)
        .leftJoin(shops, and(eq(returns.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .leftJoin(users, and(eq(returns.agentId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(eq(returns.id, input.id), eq(returns.tenantId, ctx.tenant.id), ...(isOffice(ctx.user.role) ? [] : [eq(returns.agentId, ctx.user.id)])))
        .limit(1);

      if (!ret) return null;

      const items = await db.select({
        id: returnItems.id,
        productId: returnItems.productId,
        productName: products.name,
        productCode: products.code,
        quantity: returnItems.quantity,
        unitPrice: returnItems.unitPrice,
        subtotal: returnItems.subtotal,
        requestedPrice: returnItems.requestedPrice,
        reason: returnItems.reason,
        condition: returnItems.condition,
      }).from(returnItems)
        .innerJoin(returns, eq(returnItems.returnId, returns.id))
        .leftJoin(products, and(eq(returnItems.productId, products.id), eq(products.tenantId, ctx.tenant.id)))
        .where(and(eq(returnItems.returnId, input.id), eq(returns.tenantId, ctx.tenant.id)));

      return { ...ret, items };
    }),

  /**
   * Сколько по заказу ещё можно вернуть — для окна «Оформить возврат» в вебе.
   * Правило то же, по которому create отвергает лишнее (services/returnable.ts):
   * экран не считает сам и потому не расходится с сервером. Вид процедуры тот
   * же, что у create — кто может оформить возврат, тот может и спросить остаток.
   */
  returnable: fieldSalesQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const [order] = await db.select({ id: orders.id }).from(orders)
        .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id))).limit(1);
      if (!order) throw new Error(`Заказ #${input.orderId} не найден`);
      return [...(await returnableLines(db, ctx.tenant.id, input.orderId)).values()];
    }),

  // Create return
  create: fieldSalesQuery
    .input(z.object({
      orderId: z.number().optional(),
      shopId: z.number().int().positive(),
      reason: z.enum(["defect", "wrong_item", "expired", "damaged", "other"]),
      notes: z.string().optional(),
      items: z.array(z.object({
        productId: z.number(),
        quantity: z.number().positive(),
        unitPrice: z.number().positive(),
        reason: z.string().optional(),
        condition: z.string().optional(),
      })).min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();

      // Validate shop belongs to tenant
      const [shop] = await db.select({ id: shops.id }).from(shops)
        .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, ctx.tenant.id))).limit(1);
      if (!shop) throw new Error("Магазин не найден");

      // Товары проверяются ВСЕГДА, а не только когда указан заказ. Возврат без
      // заказа — обычный путь (брак, пересорт), и раньше он принимал любой
      // product_id, а чтение соединялось с products без границы организации и
      // отдавало чужие название и код. Причём путь открыт рядовому агенту, и
      // одобрение оператора для утечки не требовалось: хватало возврата в
      // статусе «на рассмотрении».
      await assertProductsBelongToTenant(db, ctx.tenant.id, input.items.map(i => i.productId));

      const returnNumber = newReturnNumber();

      // Validate items against original order if provided
      if (input.orderId) {
        const [order] = await db.select({ tenantId: orders.tenantId, shopId: orders.shopId, orderNumber: orders.orderNumber })
          .from(orders).where(eq(orders.id, input.orderId)).limit(1);
        if (!order || order.tenantId !== ctx.tenant.id) {
          throw new Error(`Заказ #${input.orderId} не найден`);
        }
        // Возврат по заказу уменьшает долг того магазина, что указан в
        // возврате (services/shop-debt.ts считает по returns.shop_id). Заказ
        // одного магазина с возвратом на другой снимал бы долг не с того, кто
        // получил товар.
        if (Number(order.shopId) !== input.shopId) {
          throw new Error(`Заказ ${order.orderNumber} другого магазина — возврат по нему оформляют на его магазин`);
        }

        // Остаток к возврату — одно правило с окном в вебе (services/returnable.ts):
        // доставленное минус уже возвращённое, отклонённые не в счёт.
        const lines = await returnableLines(db, ctx.tenant.id, input.orderId);
        // Один товар двумя строками в одном запросе складывается: иначе каждая
        // строка по отдельности проходила бы проверку, а вместе — сверх доставленного.
        const asked = new Map<number, number>();
        for (const item of input.items) {
          const line = lines.get(item.productId);
          if (!line) {
            throw new Error(`«${await productLabel(db, ctx.tenant.id, item.productId)}» нет в этом заказе — вернуть его по нему нельзя`);
          }
          const total = (asked.get(item.productId) ?? 0) + Number(item.quantity);
          asked.set(item.productId, total);
          if (exceedsReturnable(line, total)) {
            throw new Error(`«${await productLabel(db, ctx.tenant.id, item.productId)}»: возвращают больше, чем доставили — уже возвращено ${line.returned} из ${line.shipped}`);
          }
        }
        // Use original order unit prices, not client-supplied
        input.items = input.items.map(item => ({ ...item, unitPrice: lines.get(item.productId)!.unitPrice }));
      }

      /*
        Возврат БЕЗ заказа: цену тоже называет сервер, а не клиент. Раньше
        агент присылал любую цену, и она сразу ложилась в сумму возврата — а
        сумма после одобрения уменьшает долг магазина. Берётся цена последней
        продажи этому магазину (по ней он и платил), без продаж — карточка.
        Названная агентом цена, если разошлась, хранится рядом
        (requestedPrice): оператор видит обе при одобрении, в сумму до
        одобрения она не входит.
      */
      const requested = new Map<number, number | null>();
      if (!input.orderId) {
        const serverPrice = await serverPricesForShop(db, ctx.tenant.id, input.shopId, input.items.map(i => i.productId));
        for (const item of input.items) {
          const price = serverPrice.get(item.productId);
          if (price === undefined) throw new Error(`«${await productLabel(db, ctx.tenant.id, item.productId)}»: у товара нет цены — возврат без заказа оформить нельзя`);
          requested.set(item.productId, tiyin(item.unitPrice) === tiyin(price) ? null : item.unitPrice);
          item.unitPrice = price;
        }
      }

      const totalAmount = input.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

      // Use transaction for atomicity
      const returnId = await db.transaction(async (tx) => {
        const [result] = await tx.insert(returns).values({
          tenantId: ctx.tenant.id,
          orderId: input.orderId ?? null,
          shopId: input.shopId,
          agentId: ctx.user.id,
          returnNumber,
          reason: input.reason,
          notes: input.notes ? sanitizeString(input.notes) : null,
          totalAmount: totalAmount.toFixed(2),
          createdBy: ctx.user.id,
        });

        const id = Number(result.insertId);

        // Insert return items
        await tx.insert(returnItems).values(input.items.map(item => ({
          returnId: id,
          productId: item.productId,
          quantity: item.quantity.toFixed(2),
          unitPrice: item.unitPrice.toFixed(2),
          subtotal: (item.unitPrice * item.quantity).toFixed(2),
          requestedPrice: requested.get(item.productId)?.toFixed(2) ?? null,
          reason: item.reason ? sanitizeString(item.reason) : null,
          condition: item.condition ? sanitizeString(item.condition) : null,
        })));

        return id;
      });

      // Сброса кэша здесь больше нет: ключ CacheKeys.returns никто не читал
      // (мёртвый), а новая заявка — pending — ни в один отчёт не входит.
      return { id: returnId, returnNumber };
    }),

  // Update return status (operator only)
  updateStatus: operatorQuery
    .input(z.object({
      id: z.number(),
      status: z.enum(["pending", "approved", "rejected", "completed"]),
      // Только при проведении. Пусто — по причине возврата (defaultDisposition).
      disposition: z.enum(["restock", "write_off"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;

      // Всё решение — чтение статуса, проверка связанного заказа, проверка
      // допустимости перехода и сама запись — происходит ВНУТРИ транзакции, под
      // блокировкой строки возврата.
      //
      // Раньше статус читался здесь, снаружи и без блокировки, транзакция
      // открывалась только ради движения остатка, а UPDATE статуса не имел
      // условия по прежнему значению. Поэтому двойной щелчок по «Завершить»
      // (или повтор запроса по таймауту) проходил дважды: оба вызова видели
      // approved, оба входили внутрь, оба выполняли прибавляющий UPDATE
      // остатка и оба писали completed. Возврат на 10 единиц против полки в 100
      // оставлял current_stock = 120: товар возникал из воздуха, и две записи в
      // журнале движений делали историю согласованной с испорченной цифрой.
      // Склад потом продавал 10 единиц, которых нет.
      //
      // Блокировка склада, что стояла ниже, помочь не могла: она запирает
      // warehouse_stock, а не строку возврата, и к моменту её взятия решение
      // «переводим в completed» уже было принято обоими вызовами.
      await db.transaction(async (tx) => {
      const [ret] = await tx.select({ status: returns.status, totalAmount: returns.totalAmount, shopId: returns.shopId, orderId: returns.orderId, reason: returns.reason })
        .from(returns).where(and(eq(returns.id, input.id), eq(returns.tenantId, tenantId)))
        .for("update")
        .limit(1);
      if (!ret) throw new Error("Возврат не найден");

      // The order this return belongs to may itself already have been marked
      // cancelled/returned, which credits every one of its units back to stock
      // on its own. Completing the document too would put the same goods on
      // the shelf twice. Both return routes stay available — they just can't
      // both be applied to the same order.
      if (input.status === "completed" && ret.orderId) {
        const [linkedOrder] = await tx.select({ status: orders.status, orderNumber: orders.orderNumber })
          .from(orders)
          .where(and(eq(orders.id, ret.orderId), eq(orders.tenantId, tenantId)))
          .limit(1);
        if (linkedOrder && (linkedOrder.status === "cancelled" || linkedOrder.status === "returned")) {
          const label = linkedOrder.status === "cancelled" ? "отменён" : "возвращён";
          throw new Error(
            `Заказ ${linkedOrder.orderNumber} уже ${label} — товар по нему возвращён на склад целиком. ` +
            `Проведение этого возврата зачислило бы тот же товар второй раз.`);
        }
        // Обратная сторона той же ошибки: возврат по заказу, который со склада
        // ещё не уезжал. Товар в этом случае лежит в резерве, а не у магазина,
        // и зачисление на склад создало бы единицы из воздуха.
        if (linkedOrder && !["delivered", "completed"].includes(linkedOrder.status)) {
          throw new Error(
            `Заказ ${linkedOrder.orderNumber} ещё не доставлен (статус «${ORDER_STATUS_LABELS[linkedOrder.status]}») — ` +
            `возвращать с него нечего. Если заказ не нужен, его отменяют, а не возвращают.`);
        }
      }

      const validTransitions: Record<string, string[]> = {
        pending: ["approved", "rejected"],
        approved: ["completed"],
        rejected: [],
        completed: [],
      };
      const allowed = validTransitions[ret.status];
      if (!allowed || !allowed.includes(input.status)) {
        throw new Error(`Невозможно перевести из «${RETURN_STATUS_LABELS[ret.status]}» в «${RETURN_STATUS_LABELS[input.status as keyof typeof RETURN_STATUS_LABELS] ?? input.status}»`);
      }

      // Only add stock on "completed" — never before approval
      if (input.status === "completed") {
        const disposition = input.disposition ?? defaultDisposition(ret.reason);
        // Списание: товар вернулся, но на полку не ложится — в остаток и
        // журнал движений не попадает, у магазина долг всё равно уменьшается.
        if (disposition === "restock") {
          // Returned goods land in one warehouse. Without this filter the quantity
          // was added to every warehouse holding the product, inflating stock by a
          // multiple of the return for multi-warehouse tenants.
          /*
            Склад — тот, с которого уехал заказ (orders.warehouse_id), а не
            склад по умолчанию. Заказ со склада B, возврат на 10 штук ложился
            на A: свой остаток сходился, а поскладской учёт — нет (на B
            недостача 10, на A излишек 10; бизнес-аудит 19.11.2026). Возврат без
            заказа и старые заказы без склада — на склад по умолчанию, как раньше.
          */
          let whId: number | undefined;
          if (ret.orderId) {
            const [o] = await tx.select({ warehouseId: orders.warehouseId, kind: warehouses.kind }).from(orders)
              .leftJoin(warehouses, eq(warehouses.id, orders.warehouseId))
              .where(and(eq(orders.id, ret.orderId), eq(orders.tenantId, tenantId))).limit(1);
            // Продажа с машины: возврат принимает офис, товар ложится на основной
            // склад. В машине он стал бы недостачей курьера в ближайший вечер.
            whId = o?.kind === "van" ? undefined : o?.warehouseId ?? undefined;
          }
          if (!whId) {
            const [defaultWh] = await tx.select({ id: warehouses.id }).from(warehouses)
              .where(and(eq(warehouses.tenantId, tenantId), eq(warehouses.isDefault, true))).limit(1);
            whId = defaultWh?.id;
          }
          if (!whId) throw new Error("Склад по умолчанию не найден");

          // Lock stock rows and add items back to inventory
          const items = await tx.select().from(returnItems).where(eq(returnItems.returnId, input.id));
          for (const item of items) {
            await tx.select({ id: warehouseStock.id }).from(warehouseStock)
              .where(and(eq(warehouseStock.productId, item.productId), eq(warehouseStock.tenantId, tenantId), eq(warehouseStock.warehouseId, whId)))
              .for("update");
          }
          /*
            Возврат ложится на склад той же дверью, что и приход.

            Здесь стоял голый UPDATE по списку товаров — и у него была тихая
            дыра: строки остатка на этом складе может не быть вовсе (товар
            уехал в магазин с другого склада, товар завели позже, склад новый).
            Тогда UPDATE не совпадал НИ С ОДНОЙ строкой, возврат при этом
            принимали и с магазина списывали, а на склад он не попадал. Ни
            ошибки, ни записи — просто пропавший товар.

            Дверь заводит строку, если её нет. Цикл вместо одного запроса с
            CASE: в возврате единицы строк, а читаемость и общий журнал важнее
            экономии одного обращения.
          */
          for (const item of items) {
            await receiveStock(tx, {
              tenantId, warehouseId: whId, productId: item.productId,
              quantity: Number(item.quantity),
              reason: "return_completed", referenceId: input.id,
              notes: "Возврат принят на склад",
            });
          }
        }
        {

          // Условие по прежнему статусу — вторая половина защиты. Даже если
          // блокировка выше почему-то не сработала, перевести возврат в
          // completed сможет только тот вызов, который застал его approved;
          // второй увидит ноль изменённых строк и откатит свою транзакцию
          // вместе с уже начисленным остатком.
          const done = affectedRows(await tx.update(returns).set({ status: input.status, disposition, completedAt: new Date() })
            .where(and(
              eq(returns.id, input.id),
              eq(returns.tenantId, tenantId),
              eq(returns.status, "approved"),
            )));
          if (done !== undefined && done !== 1) {
            throw new Error("Возврат уже проведён — повторное зачисление на склад отменено");
          }

          // A completed return is no longer owed for; re-derive the balance
          // now that the return's status is written.
          await recalcShopDebt(tx, tenantId, ret.shopId);
        }
      } else {
        // Прочие переходы тоже защищены прежним значением: два одновременных
        // вызова не должны, например, оба перевести pending в разные статусы.
        const done = affectedRows(await tx.update(returns)
          .set({ status: input.status })
          .where(and(
            eq(returns.id, input.id),
            eq(returns.tenantId, tenantId),
            eq(returns.status, ret.status),
          )));
        if (done !== undefined && done !== 1) {
          throw new Error("Статус возврата изменился — повторите операцию");
        }
      }
      // Возврат меняет долг магазина и остаток; переход статуса — со следом
      // в той же транзакции, включая решение «на склад / списать».
      await recordAudit(tx as unknown as typeof db, {
        ...auditActor(ctx), action: "return.status", targetType: "return", targetId: input.id,
        meta: { from: ret.status, to: input.status, disposition: input.status === "completed" ? (input.disposition ?? defaultDisposition(ret.reason)) : undefined },
      }, { strict: true });
      });

      // Было: сбрасывался ключ CacheKeys.returns, который никто не читал.
      // Теперь: проведённый или отклонённый возврат меняет долг магазина,
      // дебиторку, журнал долга, свод возвратов и остаток — сброс всех
      // отчётов арендатора. Строго ПОСЛЕ commit: сброс внутри транзакции дал
      // бы читателю положить в кэш докоммитные числа на весь TTL.
      // Записи возврата живут в роутере (сервиса нет), поэтому точка здесь.
      await invalidateReports(tenantId, "return.status");
      return { success: true };
    }),

  // Returns summary by reason
  summary: operatorQuery.query(async ({ ctx }) => {
    // Тот же ключ месяца, что у зарплат и норм: свод возвратов за «этот месяц»
    // обязан начинаться там же, где месяц у всех остальных экранов.
    const monthStart = monthRange().start;

    // Плитки на «Возвратах»: месяц — в ключе, иначе первого числа пять минут
    // показывался бы прошлый месяц. Проведение возврата сбрасывает (updateStatus).
    return reportCached(ctx.tenant.id, "returns.summary", { month: monthStart }, ReportTTL.fiveMin, () => {
    const db = getDb();
    return db.select({
      reason: returns.reason,
      count: sql<number>`COUNT(*)`,
      totalAmount: sql<string>`COALESCE(SUM(${returns.totalAmount}), 0)`,
    }).from(returns)
      .where(and(
        eq(returns.tenantId, ctx.tenant.id),
        // Только проведённые. Отбора по состоянию здесь не было вовсе, и в
        // «сумму возвратов за месяц» складывались заявки, по которым товар
        // никуда не двигался: поданные и — хуже — ОТКЛОНЁННЫЕ. Отказать в
        // возврате и увидеть его сумму в отчёте о возвратах.
        eq(returns.status, "completed"),
        sinceDay(returnDoneAt, monthStart),
      ))
      .groupBy(returns.reason);
    });
  }),
});
