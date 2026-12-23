import { z } from "zod";
import { createRouter, reportsQuery, financeQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { orders, orderItems, products, shops, users, dailyPlans, arrivals, agentTerritories, salaryPayouts } from "@db/schema";
import { eq, and, sql, desc , inArray, isNull } from "drizzle-orm";
import { REVENUE_ORDER_STATUSES, revenueOrderConditions, deliveredQty } from "./lib/order-status";
import { MS_PER_DAY } from "./lib/constants";
import { returnsInPeriod, groupReturned, type ReturnRow } from "./services/revenue-returns";
import { agentProductSales, productSales, ALL_TIME_FROM, ALL_TIME_TO } from "./services/agent-product-sales";
import { reportCached, ReportTTL } from "./lib/report-cache";
import { periodGross } from "./services/period-gross";
import { bucketSeries, monthBounds, seriesGranularity, type SeriesPoint } from "./services/pnl-series";
import { bizClock, sinceDay, untilDay } from "./lib/date-range";
import { businessDaysAgo } from "@contracts/business-time";

/*
  Кэш отчётов.

  Что было: каждая ручка считала заново при каждом открытии экрана. Тридцать
  директоров, открывших P&L в 9:00 первого числа, — тридцать одинаковых
  проходов по order_items за год, по четыре ручки на экран (pnl, cogsByProduct,
  pnlByPaymentMethod, paymentMethodTrend); «Отчёты» — семь ручек разом.

  Что теперь: ответ живёт в report-cache под ключом «организация + имя ручки +
  вход». Повтор с тем же входом — без базы; одновременные промахи ждут один
  пересчёт (склейка внутри reportCached). Сброс report:{tenant}:* зовут
  сервисы записи — заказы, платежи, возвраты, приходы, выплаты; здесь его нет.

  Почему ключ без userId: reportsQuery и financeQuery не сужают выборку по
  ctx.user — супервайзер территориями на сервере не ограничен (связи
  супервайзер → территория в схеме нет), мерчендайзер видит те же строки.
  Директор, оператор и супервайзер одной организации делят один пересчёт;
  userId в ключе резал бы попадания ровно в то число раз, с которым боремся.

  TTL — потолок между сбросами, по стоимости пересчёта:
    minute  — агрегаты только по orders (M): salesByShop, agentPerformance,
              agentEfficiency;
    fiveMin — соединение с order_items или веер запросов (L/XL): topProducts,
              cogsByProduct, pnl, pnlByPaymentMethod, agentProductSales,
              paymentMethodTrend. Это итоги периода, их читают, а не следят.
  Числа не округляются и не пересчитываются — в кэше лежит тот же ответ, что
  ушёл бы клиенту на промахе.

  Не кэшируются shopRevenueTrend и debtReport — см. у самих ручек.
*/
/*
  Прошлый период — той же длины в днях, вплотную перед текущим.

  Обе границы включительны, поэтому дней (to − from) + 1. Стояло
  prevFrom = from − (to − from): неделя 07–13 сравнивалась с 01–06 — на день
  короче, и неизменные продажи показывали «+16,7%»; один день сравнивался с
  пустым периодом (бизнес-аудит 19.11.2026).
*/
export function previousPeriod(from: string, to: string): { prevFrom: string; prevTo: string } {
  const fromMs = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
  const days = Math.round((toMs - fromMs) / MS_PER_DAY) + 1;
  return {
    prevFrom: new Date(fromMs - days * MS_PER_DAY).toISOString().slice(0, 10),
    prevTo: new Date(fromMs - MS_PER_DAY).toISOString().slice(0, 10),
  };
}

export const analyticsRouter = createRouter({
  salesByShop: reportsQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      agentId: z.number().int().positive().optional(),
      territoryId: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(10000).optional(),
    }).optional())
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.salesByShop", input ?? {}, ReportTTL.minute, async () => {
      const db = getDb();
      const conditions = revenueOrderConditions(ctx.tenant.id);
      if (input?.dateFrom) conditions.push(sinceDay(orders.createdAt, input.dateFrom));
      // P1-15 FIX: Include full last day by adding 23:59:59
      if (input?.dateTo)   conditions.push(untilDay(orders.createdAt, input.dateTo));
      if (input?.agentId)     conditions.push(eq(orders.agentId, input.agentId));
      if (input?.territoryId) conditions.push(eq(shops.territoryId, input.territoryId));

      const sold = await db.select({
        shopId:       shops.id,
        shopName:     shops.name,
        salesRevenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
        orderCount:   sql<number>`count(*)`,
      })
        .from(orders).leftJoin(shops, and(eq(orders.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .where(and(...conditions)).groupBy(shops.id);

      /*
        Выручка магазина — заказы минус возвраты, проведённые в периоде
        (services/revenue-returns.ts): та же основа, что у P&L, «Агентов» и
        «Агент × Товар» (09.10.2026). Здесь стояла голая SUM(orders.total), и
        «Топ магазинов» в «Обзоре» стоял рядом с плиткой «Выручка» в других
        деньгах. Магазин и агент возврата — из заказа, как и у самой выручки.
        Ниже нуля не обрезается, а магазин, у которого в периоде только
        возвраты, стоит строкой с минусом — иначе сумма по магазинам не
        сходится с P&L.
      */
      const territoryShops = input?.territoryId
        ? (await db.select({ id: shops.id }).from(shops)
          .where(and(eq(shops.tenantId, ctx.tenant.id), eq(shops.territoryId, input.territoryId)))).map(r => Number(r.id))
        : undefined;
      const heads = (await returnsInPeriod(
        db, ctx.tenant.id, input?.dateFrom || ALL_TIME_FROM, input?.dateTo || ALL_TIME_TO, { shopIds: territoryShops },
      )).filter(h => !input?.agentId || h.agentId === input.agentId);
      const returnedBy = new Map<number, number>();
      for (const h of heads) returnedBy.set(h.shopId, (returnedBy.get(h.shopId) ?? 0) + h.amount);

      const seen = new Set(sold.map(r => (r.shopId == null ? null : Number(r.shopId))));
      const onlyReturns = [...returnedBy.keys()].filter(id => !seen.has(id));
      const names = new Map<number, string>();
      if (onlyReturns.length > 0) {
        const found = await db.select({ id: shops.id, name: shops.name }).from(shops)
          .where(and(eq(shops.tenantId, ctx.tenant.id), inArray(shops.id, onlyReturns)));
        for (const s of found) names.set(Number(s.id), s.name);
      }
      const all = [
        ...sold,
        ...onlyReturns.map(id => ({ shopId: id, shopName: names.get(id) ?? null, salesRevenue: "0", orderCount: 0 })),
      ];

      // The dashboard wants a top-N chart; an export wants every row. Left at
      // the chart default so existing callers are untouched, and raised only
      // when the reports hub explicitly asks — an export that silently drops
      // the tail is worse than no export, because nothing on the sheet says
      // anything is missing.
      return all.map(r => {
        const shopId = r.shopId == null ? null : Number(r.shopId);
        const sales = Number(r.salesRevenue) || 0;
        const returned = shopId == null ? 0 : returnedBy.get(shopId) ?? 0;
        return {
          shopId,
          shopName: r.shopName,
          orderCount: Number(r.orderCount) || 0,
          salesRevenue: Math.round(sales * 100) / 100,
          returnedAmount: Math.round(returned * 100) / 100,
          // Чистыми — то, что показывают «Обзор», график и выгрузка.
          revenue: Math.round((sales - returned) * 100) / 100,
        };
      }).sort((a, b) => b.revenue - a.revenue).slice(0, input?.limit ?? 20);
    })),

  topProducts: reportsQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      agentId: z.number().int().positive().optional(),
      // Category is a varchar on the product, not a foreign key — there is no
      // categories table — so this filters by the name itself.
      category: z.string().max(100).optional(),
      limit: z.number().int().min(1).max(10000).optional(),
    }).optional())
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.topProducts", input ?? {}, ReportTTL.fiveMin, async () => {
      // Деньги — как в P&L: после скидки заказа и за вычетом возвратов
      // периода; количество — доставленное; порядок — по деньгам
      // (services/agent-product-sales.ts, productSales).
      const rows = await productSales(getDb(), ctx.tenant.id, {
        dateFrom: input?.dateFrom, dateTo: input?.dateTo, agentId: input?.agentId, category: input?.category,
      });
      return rows.slice(0, input?.limit ?? 10);
    })),

  agentPerformance: reportsQuery
    .input(z.object({ dateFrom: z.string().optional(), dateTo: z.string().optional() }).optional())
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.agentPerformance", input ?? {}, ReportTTL.minute, async () => {
      // Выручкой считаются только доставленные заказы — как в соседних
      // salesByShop и agentProductSales. Здесь стоял liveOrderConditions, то
      // есть «любой статус, кроме удалённых»: отменённый заказ на пять
      // миллионов попадал в выручку агента, и отчёт «Эффективность агентов»
      // расходился с «Продажами по магазинам» кратно.
      const conditions = revenueOrderConditions(ctx.tenant.id);
      if (input?.dateFrom) conditions.push(sinceDay(orders.createdAt, input.dateFrom));
      if (input?.dateTo)   conditions.push(untilDay(orders.createdAt, input.dateTo));

      const db = getDb();
      const rows = await db.select({
        agentName:     users.name,
        agentId:       users.id,
        orderCount:    sql<number>`count(*)`,
        salesRevenue:  sql<string>`COALESCE(SUM(${orders.total}), 0)`,
      })
        .from(orders).leftJoin(users, and(eq(orders.agentId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(...conditions)).groupBy(users.id);

      /*
        Выручка агента — заказы минус возвраты, проведённые в периоде, у агента
        ЗАКАЗА (services/revenue-returns.ts). Здесь стояла голая
        SUM(orders.total): блок «Агент × Товар» под этой таблицей перешёл на «за
        вычетом возвратов» (09.10.2026), и одна вкладка показывала бы одному
        агенту две выручки.

        Ниже нуля НЕ обрезается — как в P&L и в «Агент × Товар»: сумма строк
        обязана сходиться с выручкой P&L. Обрезка по нулю — правило оплаты
        (KPI и зарплата, services/kpi.ts), а не отчёта: у агента, чьи возвраты
        прошлых продаж больше продаж периода, здесь минус, а в KPI — ноль.
        По той же причине в таблице есть агент, у которого в периоде только
        возвраты, и строка заказов без агента со своими возвратами.
      */
      const heads = await returnsInPeriod(db, ctx.tenant.id, input?.dateFrom || ALL_TIME_FROM, input?.dateTo || ALL_TIME_TO);
      const returnedBy = new Map<number | null, number>();
      for (const h of heads) returnedBy.set(h.agentId, (returnedBy.get(h.agentId) ?? 0) + h.amount);

      const seen = new Set(rows.map(r => r.agentId));
      const onlyReturns = [...returnedBy.keys()].filter(k => !seen.has(k));
      const ids = onlyReturns.filter((k): k is number => k != null);
      const names = new Map<number, string>();
      if (ids.length > 0) {
        const found = await db.select({ id: users.id, name: users.name }).from(users)
          .where(and(eq(users.tenantId, ctx.tenant.id), inArray(users.id, ids)));
        for (const u of found) names.set(Number(u.id), u.name);
      }
      const all = [
        ...rows,
        ...onlyReturns.map(k => ({ agentName: k == null ? null : names.get(k) ?? null, agentId: k, orderCount: 0, salesRevenue: "0" })),
      ];
      return all.map(r => {
        const sales = Number(r.salesRevenue) || 0;
        const returned = returnedBy.get(r.agentId) ?? 0;
        const revenue = sales - returned;
        const orderCount = Number(r.orderCount) || 0;
        return {
          agentName: r.agentName,
          agentId: r.agentId,
          orderCount,
          salesRevenue: sales,
          returnedAmount: Math.round(returned * 100) / 100,
          totalRevenue: Math.round(revenue * 100) / 100,
          avgOrderValue: orderCount > 0 ? Math.round(revenue / orderCount) : 0,
        };
      }).sort((a, b) => b.totalRevenue - a.totalRevenue);
    })),

  // ── COGS + Margins ──────────────────────────────────────────────────────────
  // NOTE: COGS uses current `products.costPrice`, not historical. If product costs
  // change over time, historical P&L and COGS reports will be inaccurate.
  // Consider adding `costPrice` to `orderItems` to snapshot the cost at order time.
  cogsByProduct: financeQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      category: z.string().max(100).optional(),
      // Экран P&L показывает двадцать лучших и так и подписан; каталог
      // выгрузок просит все — файл, молча обрезанный на 20-м товаре, ничего
      // не говорит о том, чего в нём нет (аудит 09.10.2026, П7).
      limit: z.number().int().min(1).max(10000).optional(),
    }).optional())
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.cogsByProduct", input ?? {}, ReportTTL.fiveMin, async () => {
      const conditions = revenueOrderConditions(ctx.tenant.id);
      if (input?.dateFrom) conditions.push(sinceDay(orders.createdAt, input.dateFrom));
      if (input?.dateTo)   conditions.push(untilDay(orders.createdAt, input.dateTo));
      if (input?.category) conditions.push(eq(products.category, input.category));

      return getDb().select({
        productName:  products.name,
        productCode:  products.code,
        // Единица — чтобы «Объём» не печатался голым числом: 25,5 кг
        // округлялось до «26», а штуки и килограммы выглядели одинаково.
        unit:         products.unit,
        // Доставленное, а не заказанное: частичная доставка оставляет
        // quantity заказанным, и «Объём» 10 рядом с выручкой за 7 давал цену
        // в 70% настоящей (аудит 09.10.2026, П7).
        totalQty:     sql<string>`COALESCE(SUM(${deliveredQty()}), 0)`,
        // Выручка и себестоимость считаются из ОДНОГО количества.
        //
        // Взяв выручку из subtotal, а себестоимость из доставленного, отчёт
        // показывал бы прибыль, которой не было: курьерский путь частичного
        // возврата subtotal не переписывал. Путь исправлен, но исторические
        // строки остались — вычисляем обе величины из доставленного.
        totalRevenue: sql<string>`COALESCE(SUM(${deliveredQty()} * ${orderItems.unitPrice}), 0)`,
        totalCost:    sql<string>`COALESCE(SUM(${deliveredQty()} * ${orderItems.costPrice}), 0)`,
      })
        .from(orderItems)
        .leftJoin(products, and(eq(orderItems.productId, products.id), eq(products.tenantId, ctx.tenant.id)))
        .leftJoin(orders, eq(orderItems.orderId, orders.id))
        .where(and(...conditions)).groupBy(products.id).orderBy(desc(sql`SUM(${deliveredQty()} * ${orderItems.unitPrice})`)).limit(input?.limit ?? 20);
    })),

  /*
    Здесь была analytics.cogsSummary — выручка, себестоимость и скидки за
    период одним числом каждая. Её никто не звал, и звать её было опасно: те
    же величины отдаёт pnl ниже, но У НЕЁ вычтены проведённые возвраты, а
    здесь — нет. Два ответа на один вопрос, и меньший из них правильный.

    Так уже было со скрытыми заказами: одна цифра на экране считала по ним,
    другая нет. Удалено, а не исправлено: правильный ответ уже есть, и второй
    источник той же правды рано или поздно снова с ней разойдётся.
  */

  // ── Per-Shop Revenue Trend ──────────────────────────────────────────────────
  // Без кэша намеренно: карточка одного магазина, запрос S по idx_orders_shop;
  // ключей было бы по числу магазинов, читает каждый один человек.
  shopRevenueTrend: reportsQuery
    .input(z.object({ shopId: z.number(), days: z.number().default(30) }).optional())
    .query(async ({ input, ctx }) => {
      if (!input?.shopId) return [];
      return getDb().select({
        date: sql<string>`DATE(${bizClock(orders.createdAt)})`,
        revenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
        orderCount: sql<number>`count(*)`,
      })
        .from(orders)
        .where(and(eq(orders.tenantId, ctx.tenant.id), eq(orders.shopId, input.shopId), inArray(orders.status, REVENUE_ORDER_STATUSES), isNull(orders.deletedAt),
          // С полуночи по Ташкенту: «30 суток назад от этой минуты» обрезало первый день.
          sinceDay(orders.createdAt, businessDaysAgo(input.days))))
        .groupBy(sql`DATE(${bizClock(orders.createdAt)})`).orderBy(sql`DATE(${bizClock(orders.createdAt)})`);
    }),

  // ── Debt Report ─────────────────────────────────────────────────────────────
  // Debt is a balance as of now, not a flow over a range, so there is no period
  // here on purpose.
  // Без кэша намеренно: остаток «на сейчас», S по shops(debt > 0); долг меняет
  // каждый платёж, а ложь на минуту про то, кто сколько должен, дороже запроса.
  debtReport: reportsQuery
    .input(z.object({
      agentId: z.number().int().positive().optional(),
      territoryId: z.number().int().positive().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const conditions = [eq(shops.tenantId, ctx.tenant.id), sql`${shops.debt} > 0`];
      // The agent who holds the shop, not the one who took the last order —
      // the question this report answers is whose round the debt sits on.
      if (input?.agentId)     conditions.push(eq(shops.agentId, input.agentId));
      if (input?.territoryId) conditions.push(eq(shops.territoryId, input.territoryId));

      return getDb().select({
        shopName: shops.name,
        city: shops.city,
        debt: shops.debt,
        agentName: users.name,
      })
        .from(shops).leftJoin(users, and(eq(shops.agentId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(...conditions))
        .orderBy(desc(sql`CAST(${shops.debt} AS DECIMAL(15,2))`));
    }),

  // ── Agent Efficiency ────────────────────────────────────────────────────────
  // Ключ — {days, territoryId}, а cutoff считается от «сейчас»: за минуту TTL
  // граница «30 дней назад» уезжает не больше чем на минуту — это и есть
  // договор о свежести. Визиты (daily_plans) кэш не сбрасывают — держит TTL.
  agentEfficiency: reportsQuery
    .input(z.object({
      // «Последние N дней от сейчас» — для старых вызовов. Каталог выгрузок
      // передаёт выбранные даты (dateFrom/dateTo): он считал их в дни, и
      // файл за «сентябрь», скачанный 9 октября, нёс 9 сентября — 9 октября
      // с октябрьскими заказами и визитами, а имя файла говорило «сентябрь»
      // (аудит 09.10.2026, П3).
      days: z.number().default(30),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      territoryId: z.number().int().positive().optional(),
    }).optional())
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.agentEfficiency", input ?? {}, ReportTTL.minute, async () => {
      const days = input?.days ?? 30;
      const ranged = Boolean(input?.dateFrom || input?.dateTo);
      /*
        Старый путь «N дней» — с НАЧАЛА дня отсечки, одной границей на заказы,
        визиты и возвраты. Было: заказы — с момента отсечки (15:00), визиты —
        сравнением DATE с ISO-строкой, а возвраты — с полуночи того же дня:
        возврат утром дня отсечки вычитался, а заказ того же утра в строку не
        попадал.
      */
      // День отсечки — ташкентский: «30 дней» начинаются с полуночи по Ташкенту.
      const cutoffDay = businessDaysAgo(days);
      // Границы — одни на заказы, визиты и возвраты. Верх — конец дня, как у
      // всех отчётов (revenuePeriodConditions).
      const orderBounds = ranged
        ? [
          ...(input?.dateFrom ? [sinceDay(orders.createdAt, input.dateFrom)] : []),
          ...(input?.dateTo ? [untilDay(orders.createdAt, input.dateTo)] : []),
        ]
        : [sinceDay(orders.createdAt, cutoffDay)];
      const planBounds = ranged
        ? [
          ...(input?.dateFrom ? [sql`${dailyPlans.planDate} >= ${input.dateFrom}`] : []),
          ...(input?.dateTo ? [sql`${dailyPlans.planDate} <= ${input.dateTo}`] : []),
        ]
        : [sql`${dailyPlans.planDate} >= ${cutoffDay}`];

      // Визиты и деньги — двумя запросами, сшиваются по агенту.
      //
      // Здесь фан-аут был обиднее, чем в отчёте по агентам: присоединение
      // daily_plans идёт БЕЗ фильтра статуса, поэтому выручку умножал каждый
      // ЗАПЛАНИРОВАННЫЙ визит, а не только состоявшийся — за месяц это десятки
      // и сотни крат. Причём avgOrderValue при этом оставался верным (среднее
      // от продублированных значений то же самое), и conversionRate тоже — он
      // считается от DISTINCT-счётчиков. Две соседние колонки в одной строке,
      // одна врёт, другая нет: заметить глазом почти невозможно.
      //
      // Ирония в том, что для agent_territories фан-аут ниже уже осознан — там
      // стоит EXISTS вместо джойна ровно с этим объяснением.
      const agentRows = await getDb().select({
        agentId: users.id,
        agentName: users.name,
        visits: sql<number>`count(DISTINCT ${dailyPlans.id})`,
      })
        .from(users)
        .leftJoin(dailyPlans, and(eq(dailyPlans.agentId, users.id), ...planBounds))
        .where(and(
          eq(users.tenantId, ctx.tenant.id),
          eq(users.role, "agent"),
          // An agent can work several territories, so this is a membership
          // test rather than a column comparison. EXISTS rather than a join:
          // joining agent_territories would multiply the rows an agent
          // contributes and quietly inflate every aggregate above.
          ...(input?.territoryId ? [sql`EXISTS (
            SELECT 1 FROM ${agentTerritories}
            WHERE ${agentTerritories.agentId} = ${users.id}
              AND ${agentTerritories.tenantId} = ${ctx.tenant.id}
              AND ${agentTerritories.territoryId} = ${input.territoryId})`] : []),
        ))
        .groupBy(users.id);

      if (agentRows.length === 0) return [];

      const moneyRows = await getDb().select({
        agentId: orders.agentId,
        orders: sql<number>`count(DISTINCT ${orders.id})`,
        revenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
      })
        .from(orders)
        .where(and(
          ...revenueOrderConditions(ctx.tenant.id),
          ...orderBounds,
          inArray(orders.agentId, agentRows.map(r => r.agentId)),
        ))
        .groupBy(orders.agentId);

      const moneyByAgent = new Map(moneyRows.map(r => [r.agentId, r]));

      /*
        Выручка — за вычетом возвратов, проведённых в периоде, у агента
        заказа: то же правило, что у таблицы «Агенты» и «Агент × Товар»
        (09.10.2026). Без этого файл «Эффективность» в той же группе каталога
        расходился с «Агент × Товар» на сумму возвратов. Ниже нуля не
        обрезается — как в P&L; обрезка — правило оплаты (KPI, зарплата).
      */
      const returnedBy = new Map<number | null, number>();
      for (const h of await returnsInPeriod(
        getDb(), ctx.tenant.id,
        ranged ? (input?.dateFrom || ALL_TIME_FROM) : cutoffDay,
        ranged ? (input?.dateTo || ALL_TIME_TO) : ALL_TIME_TO,
      )) returnedBy.set(h.agentId, (returnedBy.get(h.agentId) ?? 0) + h.amount);

      return agentRows
        .map(r => {
          const money = moneyByAgent.get(r.agentId);
          const ordersCount = Number(money?.orders ?? 0);
          const sales = Number(money?.revenue ?? 0) || 0;
          const returned = returnedBy.get(r.agentId) ?? 0;
          const revenue = Math.round((sales - returned) * 100) / 100;
          return {
            agentId: r.agentId,
            agentName: r.agentName,
            visits: r.visits,
            orders: ordersCount,
            salesRevenue: sales,
            returnedAmount: Math.round(returned * 100) / 100,
            revenue,
            avgOrderValue: ordersCount > 0 ? Math.round(revenue / ordersCount) : 0,
            conversionRate: Number(r.visits) > 0 ? ((ordersCount / Number(r.visits)) * 100).toFixed(1) : "0",
          };
        })
        // Порядок сохранён прежний — по выручке убыванию; раньше это делал
        // ORDER BY по той же (завышенной) сумме, то есть список фактически
        // сортировался по числу визитов.
        .sort((a, b) => Number(b.revenue) - Number(a.revenue));
    })),

  // ── Full P&L Report ─────────────────────────────────────────────────────────
  pnl: financeQuery
    .input(z.object({
      from: z.string(),
      to: z.string(),
      compareWithPrev: z.boolean().default(true),
    }))
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.pnl", input, ReportTTL.fiveMin, async () => {
      const tid = ctx.tenant.id;
      const db = getDb();
      const from = input.from;
      const to = input.to;

      const { prevFrom, prevTo } = previousPeriod(from, to);

      async function calcPeriod(dateFrom: string, dateTo: string) {
        // Выручка и себестоимость — общим расчётом (services/period-gross.ts):
        // отчёт «Прибыль» раскладывает ту же валовую прибыль по товарам,
        // магазинам и агентам и сверяется с ней, а не с копией этих запросов.
        // Там же — почему наборы условий у выручки и COGS обязаны совпадать.
        const expenseRowP = db.select({
          totalExpenses: sql<string>`COALESCE(SUM(${arrivals.totalExpense}), 0)`,
          arrivalCount: sql<number>`count(*)`,
        })
          .from(arrivals)
          .where(and(
            eq(arrivals.tenantId, tid),
            eq(arrivals.status, "completed"),
            sql`${arrivals.arrivalDate} >= ${dateFrom}`,
            sql`${arrivals.arrivalDate} <= ${dateTo}`,
          ));

        /*
          ── Зарплата — тоже расход ────────────────────────────────────────

          Жалоба арендатора одним предложением: «зарплаты не считаются в
          P&L». Расходами здесь считались ТОЛЬКО сопутствующие траты по
          приходам (доставка, растаможка), а фонд оплаты труда — оклады,
          комиссии агентов, оплата курьеров, обед и дорожные — в прибыль не
          входил вовсе. У организации, где зарплата обычно вторая по
          величине статья после закупки, чистая прибыль была завышена на всю
          её сумму, и «прибыль» на экране означала не то, что человек читал.

          Берётся ВЫДАННОЕ (salary_payouts), а не начисленное. Начисление —
          намерение: оно пересчитывается при каждом открытии экрана зарплат,
          меняется вместе с продажами и возвратами и до конца месяца не
          является числом вовсе. Выданное — свершившийся факт с датой, и
          прибыль периода должна считаться по фактам, как и всё остальное на
          этом экране.

          По дате ВЫДАЧИ (paid_at), а не по периоду начисления: деньги ушли
          из кассы в этот день. Тем же правилом, что и приходы выше, — и
          именно поэтому аванс попадает в свой месяц, а не в тот, за который
          выдан.

          Отрицательные суммы складываются как есть: ошибочную выдачу здесь
          гасят встречной записью, и вычесть её из расходов — ровно то, что
          нужно.
        */
        const payrollRowP = db.select({
          totalPayroll: sql<string>`COALESCE(SUM(${salaryPayouts.amount}), 0)`,
          payoutCount: sql<number>`count(*)`,
        })
          .from(salaryPayouts)
          .where(and(
            eq(salaryPayouts.tenantId, tid),
            sinceDay(salaryPayouts.paidAt, dateFrom),
            untilDay(salaryPayouts.paidAt, dateTo),
          ));

        /*
          Проведённые возвраты уменьшают и выручку, и себестоимость.

          Слова «возврат» в этом расчёте не было вовсе: товар возвращался на
          склад, долг магазина падал, а прибыль оставалась такой, будто
          продажа состоялась целиком. У организации с регулярными возвратами
          она была завышена ровно на их сумму — и узнать об этом было
          неоткуда.

          Себестоимость вычитается вместе с выручкой: вернуть первое, забыв
          второе, значит показать убыток там, где его нет.
        */
        // Независимые чтения — разом, а не друг за другом: страница
        // прибыли ждала сумму задержек базы, теперь — самую долгую из них.
        const [gross, expenseRow, payrollRow] = await Promise.all([
          periodGross(db, tid, dateFrom, dateTo), expenseRowP, payrollRowP,
        ]);
        const { revenue, discount, orderCount, cogs } = gross;
        /*
          Закупочные траты и фонд оплаты труда — раздельными числами, а
          сумма из них. Одним числом директор видел бы «расходы выросли» и не
          знал, выросла закупка или зарплата, — а это два разных решения.
        */
        const purchaseExpenses = Number(expenseRow[0]?.totalExpenses ?? 0);
        const payrollExpenses = Number(payrollRow[0]?.totalPayroll ?? 0);
        const payoutCount = Number(payrollRow[0]?.payoutCount ?? 0);
        const operatingExpenses = purchaseExpenses + payrollExpenses;
        const arrivalCount = Number(expenseRow[0]?.arrivalCount ?? 0);
        const grossProfit = revenue - cogs;
        const grossMarginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
        const netProfit = grossProfit - operatingExpenses;
        const netMarginPct = revenue > 0 ? (netProfit / revenue) * 100 : 0;

        return {
          revenue, discount, orderCount, cogs, operatingExpenses,
          purchaseExpenses, payrollExpenses, payoutCount,
          arrivalCount, grossProfit, grossMarginPct, netProfit, netMarginPct,
        };
      }

      // Текущий и прошлый период — тоже разом.
      const [current, previousRaw] = await Promise.all([
        calcPeriod(from, to),
        input.compareWithPrev ? calcPeriod(prevFrom, prevTo) : Promise.resolve(null),
      ]);
      // Пустой прошлый период — это «не с чем сравнивать», а не «было ноль»:
      // с нулём маржа давала «+26.7 п.п.» и «было: 0 сум» под каждым числом,
      // хотя над ними же написано, что данных за прошлый период нет.
      const previous = previousRaw && (previousRaw.orderCount > 0 || previousRaw.operatingExpenses > 0 || previousRaw.purchaseExpenses > 0 || previousRaw.payrollExpenses > 0)
        ? previousRaw
        : null;

      const delta = (curr: number, prev: number | null) => {
        if (prev === null || prev === 0) return null;
        return ((curr - prev) / Math.abs(prev)) * 100;
      };

      // Ряды по отрезкам. Выручка и себестоимость берутся ДВУМЯ запросами и
      // сшиваются по отрезку в JS.
      //
      // Одним запросом было нельзя: присоединение order_items размножает строку
      // заказа по числу позиций, и SUM(orders.total) поверх такого набора
      // считает заказ столько раз, сколько в нём товаров. orderCount от этого
      // защищён через COUNT(DISTINCT), а revenue — нет, поэтому на одном и том
      // же экране P&L карточки показывали 5 520 500, а график под ними —
      // 29 673 500. И grossProfit, и маржа считаются от выручки, то есть весь
      // график был выдумкой, растущей вместе со средним размером корзины.
      //
      // Шаг — месяц или день, и запросы одни для обоих: помесячный ряд и
      // дневной обязаны считать выручку одинаково.
      async function sumsBy(step: "%Y-%m" | "%Y-%m-%d", returnKey: (r: ReturnRow) => string, returnRows: ReturnRow[]) {
        // Формат — текстом запроса, а не параметром: с «?» на его месте MySQL
        // не узнаёт в GROUP BY выражение из SELECT (ONLY_FULL_GROUP_BY).
        const fmt = sql.raw(`'${step}'`);
        const orderKey = sql<string>`DATE_FORMAT(${bizClock(orders.createdAt)}, ${fmt})`;
        const window = [
          ...revenueOrderConditions(tid),
          sinceDay(orders.createdAt, from),
          untilDay(orders.createdAt, to),
        ];
        const revenueRows = await db.select({
          key: orderKey,
          revenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
          orderCount: sql<number>`count(DISTINCT ${orders.id})`,
        })
          .from(orders)
          .where(and(...window))
          .groupBy(orderKey)
          .orderBy(orderKey);

        const cogsRows = await db.select({
          key: orderKey,
          cogs: sql<string>`COALESCE(SUM(${deliveredQty()} * ${orderItems.costPrice}), 0)`,
        })
          .from(orders)
          .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
          .where(and(...window))
          .groupBy(orderKey);

        const arrivalKey = sql<string>`DATE_FORMAT(${arrivals.arrivalDate}, ${fmt})`;
        const expenseRows = await db.select({
          key: arrivalKey,
          expenses: sql<string>`COALESCE(SUM(${arrivals.totalExpense}), 0)`,
        })
          .from(arrivals)
          .where(and(
            eq(arrivals.tenantId, tid),
            eq(arrivals.status, "completed"),
            sql`${arrivals.arrivalDate} >= ${from}`,
            sql`${arrivals.arrivalDate} <= ${to}`,
          ))
          .groupBy(arrivalKey);

        /*
          Зарплата — тем же правилом, что в итоге периода выше (payrollRowP):
          выданное, по дню выдачи. Без неё линия «Чистая прибыль» шла выше
          итога над графиком ровно на фонд оплаты труда, и сумма точек не
          сходилась с числом в шапке.
        */
        const payrollKey = sql<string>`DATE_FORMAT(${bizClock(salaryPayouts.paidAt)}, ${fmt})`;
        const payrollRows = await db.select({
          key: payrollKey,
          payroll: sql<string>`COALESCE(SUM(${salaryPayouts.amount}), 0)`,
        })
          .from(salaryPayouts)
          .where(and(
            eq(salaryPayouts.tenantId, tid),
            sinceDay(salaryPayouts.paidAt, from),
            untilDay(salaryPayouts.paidAt, to),
          ))
          .groupBy(payrollKey);

        // Расходы отрезка — закупочные траты и зарплата вместе, как
        // operatingExpenses в итоге периода.
        const expensesBy = new Map<string, number>();
        for (const r of expenseRows) expensesBy.set(r.key, Number(r.expenses));
        for (const r of payrollRows) expensesBy.set(r.key, (expensesBy.get(r.key) ?? 0) + Number(r.payroll));

        return {
          revenueRows,
          cogsBy: new Map(cogsRows.map(r => [r.key, Number(r.cogs)])),
          expensesBy,
          /*
            Возвраты вычитаются и здесь — тем же помощником, что и в карточке
            прибыли выше. Посчитай график иначе, и на одном экране снова
            окажутся два несогласных числа: карточка «заработали за период» и
            линия под ней. Так уже было с удалёнными заказами, и правило с тех
            пор одно — определение выручки живёт в одном месте.

            Возврат ложится в отрезок, когда он ПРОВЕДЁН, а не когда продали:
            иначе закрытый месяц менялся бы задним числом при каждом возврате.
          */
          returnsBy: groupReturned(returnRows, returnKey),
        };
      }

      const returnRows = await returnsInPeriod(db, tid, from, to);
      const monthly = await sumsBy("%Y-%m", r => r.month, returnRows);

      /*
        Месяц без продаж, но с выплатой или возвратом — тоже строка ряда:
        иначе зарплата, выданная в месяц без заказов, пропадала из графика и
        выгрузки «P&L по месяцам», и сумма строк снова не сходилась с итогом.
      */
      const revenueByMonth = new Map(monthly.revenueRows.map(r => [r.key, r]));
      const months = [...new Set([...revenueByMonth.keys(), ...monthly.expensesBy.keys(), ...monthly.returnsBy.keys()])].sort();
      const trend = months.map(month => {
        const r = revenueByMonth.get(month);
        const back = monthly.returnsBy.get(month);
        const rev = Number(r?.revenue ?? 0) - (back?.amount ?? 0);
        const cost = (monthly.cogsBy.get(month) ?? 0) - (back?.cost ?? 0);
        const gp = rev - cost;
        const exp = monthly.expensesBy.get(month) ?? 0;
        return {
          month,
          revenue: rev,
          cogs: cost,
          grossProfit: gp,
          operatingExpenses: exp,
          netProfit: gp - exp,
          orderCount: Number(r?.orderCount ?? 0),
        };
      });

      // Ряд для графика — шагом под длину периода (services/pnl-series.ts).
      // Для длинного периода это тот же помесячный ряд, второй раз в базу не
      // ходим.
      const granularity = seriesGranularity(from, to);
      let points: SeriesPoint[];
      if (granularity === "month") {
        points = trend.map(r => ({
          ...monthBounds(r.month, from, to),
          revenue: r.revenue, cogs: r.cogs, grossProfit: r.grossProfit,
          operatingExpenses: r.operatingExpenses, netProfit: r.netProfit, orderCount: r.orderCount,
        }));
      } else {
        const daily = await sumsBy("%Y-%m-%d", r => r.day, returnRows);
        const revenueBy = new Map(daily.revenueRows.map(r => [r.key, r]));
        // День только с расходом (приход, зарплата) или только с возвратом —
        // тоже день графика.
        const days = new Set([...revenueBy.keys(), ...daily.expensesBy.keys(), ...daily.returnsBy.keys()]);
        points = bucketSeries([...days].map(key => {
          const back = daily.returnsBy.get(key);
          const row = revenueBy.get(key);
          return {
            key,
            revenue: Number(row?.revenue ?? 0) - (back?.amount ?? 0),
            cogs: (daily.cogsBy.get(key) ?? 0) - (back?.cost ?? 0),
            operatingExpenses: daily.expensesBy.get(key) ?? 0,
            orderCount: Number(row?.orderCount ?? 0),
          };
        }), from, to, granularity);
      }

      return {
        current,
        previous,
        deltas: {
          revenue: delta(current.revenue, previous?.revenue ?? null),
          cogs: delta(current.cogs, previous?.cogs ?? null),
          grossProfit: delta(current.grossProfit, previous?.grossProfit ?? null),
          grossMarginPct: previous !== null
            ? current.grossMarginPct - previous.grossMarginPct
            : null,
          operatingExpenses: delta(current.operatingExpenses, previous?.operatingExpenses ?? null),
          netProfit: delta(current.netProfit, previous?.netProfit ?? null),
          netMarginPct: previous !== null
            ? current.netMarginPct - previous.netMarginPct
            : null,
        },
        trend,
        series: { granularity, points },
        period: { from, to },
        prevPeriod: input.compareWithPrev ? { from: prevFrom, to: prevTo } : null,
      };
    })),

  // ── P&L by Payment Method ──────────────────────────────────────────────────
  pnlByPaymentMethod: financeQuery
    .input(z.object({
      from: z.string(),
      to: z.string(),
      agentId: z.number().int().positive().optional(),
    }))
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.pnlByPaymentMethod", input, ReportTTL.fiveMin, async () => {
      const db = getDb();
      const tid = ctx.tenant.id;

      // Выручка и себестоимость — раздельно, как и в помесячном ряду выше.
      // Здесь присоединение позиций завышало ОБЕ колонки сразу: и SUM(total), и
      // count(*) без DISTINCT, — то есть маржа по способу оплаты, по которой
      // решают, продавать ли в долг, была выдумкой в разы.
      const periodConditions = [
        ...revenueOrderConditions(tid),
        sinceDay(orders.createdAt, input.from),
        untilDay(orders.createdAt, input.to),
        ...(input.agentId ? [eq(orders.agentId, input.agentId)] : []),
      ];

      const revenueRows = await db.select({
        paymentMethod: orders.paymentMethod,
        revenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
        orderCount: sql<number>`count(*)`,
      })
        .from(orders)
        .where(and(...periodConditions))
        .groupBy(orders.paymentMethod);

      const cogsRows = await db.select({
        paymentMethod: orders.paymentMethod,
        cogs: sql<string>`COALESCE(SUM(${deliveredQty()} * ${orderItems.costPrice}), 0)`,
      })
        .from(orders)
        .leftJoin(orderItems, eq(orderItems.orderId, orders.id))
        .where(and(...periodConditions))
        .groupBy(orders.paymentMethod);

      // И здесь тот же вычет: карточка «чем платят» стоит на том же экране,
      // что и прибыль за период, и сумма её долей обязана сходиться с ней.
      // С фильтром агента — только возвраты по ЕГО заказам: стоял вычет
      // возвратов всех агентов, и у агента с продажами 2 млн и чужими
      // возвратами 1,5 млн выручка выходила 0,5 млн (бизнес-аудит 19.11.2026).
      const returnsByMethod = groupReturned(
        (await returnsInPeriod(db, tid, input.from, input.to)).filter(r => !input.agentId || r.agentId === input.agentId),
        (r: ReturnRow) => r.paymentMethod);

      const cogsByMethod = new Map<string, string>(cogsRows.map(r => [r.paymentMethod, r.cogs]));
      // Способ, по которому в периоде были одни возвраты, — тоже строка: без
      // неё доли не сходились с прибылью за период ровно на эти возвраты.
      const known = new Set<string>(revenueRows.map(r => r.paymentMethod ?? "unknown"));
      const onlyBack = [...returnsByMethod.keys()].filter(m => !known.has(m))
        .map(paymentMethod => ({ paymentMethod, revenue: "0", orderCount: 0 }));
      const rows = [...revenueRows, ...onlyBack].map(r => {
        const back = returnsByMethod.get(r.paymentMethod ?? "unknown");
        return {
          ...r,
          revenue: String(Number(r.revenue) - (back?.amount ?? 0)),
          cogs: String(Number(cogsByMethod.get(r.paymentMethod) ?? "0") - (back?.cost ?? 0)),
        };
      });

      return rows.map(r => {
        const revenue = Number(r.revenue);
        const cogs = Number(r.cogs);
        const grossProfit = revenue - cogs;
        const grossMarginPct = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
        return {
          paymentMethod: r.paymentMethod ?? "unknown",
          revenue,
          cogs,
          grossProfit,
          grossMarginPct,
          orderCount: Number(r.orderCount),
        };
      });
    })),

  // ── Sales by Agent × Product ────────────────────────────────────────────────
  agentProductSales: reportsQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      agentId: z.number().int().positive().optional(),
      category: z.string().max(100).optional(),
    }).optional())
    // Деньги — после скидки заказа и за вычетом возвратов, как в KPI и P&L;
    // почему и как — в шапке services/agent-product-sales.ts.
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.agentProductSales", input ?? {}, ReportTTL.fiveMin,
      () => agentProductSales(getDb(), ctx.tenant.id, input ?? {}))),

  // ── Payment Method Trend ──────────────────────────────────────────────────
  paymentMethodTrend: reportsQuery
    .input(z.object({ from: z.string(), to: z.string() }))
    .query(({ input, ctx }) => reportCached(ctx.tenant.id, "analytics.paymentMethodTrend", input, ReportTTL.fiveMin, async () => {
      const db = getDb();
      const tid = ctx.tenant.id;

      const rows = await db.select({
        month: sql<string>`DATE_FORMAT(${bizClock(orders.createdAt)}, '%Y-%m')`,
        paymentMethod: orders.paymentMethod,
        revenue: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
      })
        .from(orders)
        .where(and(
          eq(orders.tenantId, tid),
          inArray(orders.status, REVENUE_ORDER_STATUSES), isNull(orders.deletedAt),
          sinceDay(orders.createdAt, input.from),
          untilDay(orders.createdAt, input.to),
        ))
        .groupBy(sql`DATE_FORMAT(${bizClock(orders.createdAt)}, '%Y-%m')`, orders.paymentMethod)
        .orderBy(sql`DATE_FORMAT(${bizClock(orders.createdAt)}, '%Y-%m')`);

      /*
        За вычетом возвратов — как в карточке «чем платят» рядом: по месяцам
        оставалась выручка до возвратов, и сумма месяцев с ней не сходилась.
      */
      const back = (await returnsInPeriod(db, tid, input.from, input.to))
        .map(r => ({ month: r.month, paymentMethod: r.paymentMethod, revenue: -r.amount }));

      // Pivot: group by month, columns per payment method
      const pivot: Record<string, { month: string; cash: number; transfer: number; debt: number; card: number }> = {};
      for (const r of [...rows, ...back]) {
        const m = r.month;
        if (!pivot[m]) pivot[m] = { month: m, cash: 0, transfer: 0, debt: 0, card: 0 };
        const method = (r.paymentMethod ?? "unknown").toLowerCase();
        const key = method === "cash" || method === "naqd" ? "cash"
          : method === "transfer" || method === "perevod" ? "transfer"
          : method === "debt" || method === "qarz" ? "debt"
          : method === "card" || method === "plastic" ? "card"
          : "cash";
        pivot[m][key] += Number(r.revenue);
      }

      return Object.values(pivot).sort((a, b) => a.month.localeCompare(b.month));
    })),
});
