import { z } from "zod";
import { createRouter, managementQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { orderItems, orders, products } from "@db/schema";
import { eq, and, sql, gte, desc , inArray, isNull } from "drizzle-orm";
import { REVENUE_ORDER_STATUSES, deliveredQty } from "./lib/order-status";
import { withCache, CacheTTL } from "./lib/cache";
import {
  simpleMovingAverage,
  exponentialSmoothing,
  linearTrendForecast,
  weeklySeasonality,
  bestForecastMethod,
} from "./services/forecast-engine";
import {
  getProductDemand,
  predictStockouts,
  getReorderRecommendations,
} from "./services/stock-predictor";

/*
  Прогноз — чтение, и открыт тем же, кто видит команду: директор, оператор,
  супервайзер.

  Стоял supervisorQuery (директор и супервайзер), а вкладка живёт на странице
  «Склад», которую супервайзер не открывает вовсе: она для директора и
  оператора. Оператор, который и заказывает товар, видел «Не удалось построить
  прогноз», и «Повторить» повторял тот же отказ. Нового он здесь не узнаёт:
  остатки, заказы и отчёт «Продажи» ему открыты и так.
*/
export const forecastRouter = createRouter({
  /** Demand forecast for a specific product */
  demandForecast: managementQuery
    .input(z.object({
      productId: z.number(),
      horizon: z.number().min(1).max(90).default(14),
      method: z.enum(["sma", "es", "linear", "auto"]).default("auto"),
      lookbackDays: z.number().min(7).max(365).default(60),
    }))
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      // lookbackDays — в ключе: разный период истории даёт разный прогноз, а
      // без него второй запрос две минуты получал ответ первого.
      const cacheKey = `forecast:${tenantId}:${input.productId}:${input.horizon}:${input.method}:${input.lookbackDays}`;
      return withCache(cacheKey, CacheTTL.kpis, async () => {
      const demand = await getProductDemand(tenantId, input.productId, input.lookbackDays);
      if (demand.length < 7) {
        return { forecast: [], method: "none", message: "Недостаточно данных (мин. 7 дней)" };
      }

      let result: { method: string; forecast: ReturnType<typeof simpleMovingAverage> };

      switch (input.method) {
        case "sma":
          result = { method: "SMA-7", forecast: simpleMovingAverage(demand, 7, input.horizon) };
          break;
        case "es":
          result = { method: "ES-0.3", forecast: exponentialSmoothing(demand, 0.3, input.horizon) };
          break;
        case "linear":
          result = { method: "Linear", forecast: linearTrendForecast(demand, input.horizon) };
          break;
        default:
          result = bestForecastMethod(demand, input.horizon);
      }

      const seasonality = weeklySeasonality(demand);
      return { ...result, seasonality, historicalPoints: demand.length };
      });
    }),

  /** Stockout predictions for all products */
  stockoutPrediction: managementQuery
    .input(z.object({
      lookbackDays: z.number().min(7).max(90).default(30),
    }).optional())
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const lookback = input?.lookbackDays ?? 30;
      return predictStockouts(tenantId, lookback);
    }),

  /** Reorder recommendations */
  reorderRecommendation: managementQuery
    .input(z.object({
      lookbackDays: z.number().min(7).max(90).default(30),
      leadTimeDays: z.number().min(1).max(30).default(3),
    }).optional())
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const lookback = input?.lookbackDays ?? 30;
      const leadTime = input?.leadTimeDays ?? 3;
      return getReorderRecommendations(tenantId, lookback, leadTime);
    }),

  /*
    Тренд ОДНОЙ категории жил здесь и не вызывался ниоткуда. Вопрос, на
    который он отвечает, на складе не задают: там смотрят по товарам, а
    разбивку по категориям уже показывает раздел аналитики.
  */

  /** Top products by demand velocity */
  trendingProducts: managementQuery
    .input(z.object({
      period: z.enum(["7d", "30d"]).default("7d"),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;
      const period = input?.period ?? "7d";
      const days = period === "7d" ? 7 : 30;
      const startDate = new Date();
      startDate.setDate(startDate.getDate() - days);

      const rows = await db.select({
        productId: orderItems.productId,
        productName: products.name,
        productCode: products.code,
        unit: products.unit,
      /*
        Проданное и выручка — по ДОСТАВЛЕННОМУ количеству, а не по заказанному.

        Строки заказов, проведённых курьером через частичный возврат ДО правки
        этого пути, хранят количество и сумму как заказанные: курьерский путь
        писал только deliveredQuantity. Прогноз спроса строился на них — и
        предлагал закупать то, что магазины вернули. Три отчёта в
        analytics-router это уже обходили, прогноз не обходил.

        Сейчас путь курьера строку переписывает, но исторические строки в базе
        остались, и считать по ним надо всё так же.
      */
        totalQty: sql<string>`COALESCE(SUM(${deliveredQty()}), 0)`,
        totalRevenue: sql<string>`COALESCE(SUM(${deliveredQty()} * ${orderItems.unitPrice}), 0)`,
        orderCount: sql<number>`COUNT(DISTINCT ${orders.id})`,
      })
        .from(orderItems)
        .innerJoin(orders, eq(orderItems.orderId, orders.id))
        .innerJoin(products, and(eq(orderItems.productId, products.id), eq(products.tenantId, ctx.tenant.id)))
        .where(and(
          eq(orders.tenantId, tenantId), isNull(orders.deletedAt),
          inArray(orders.status, REVENUE_ORDER_STATUSES),
          gte(orders.createdAt, startDate),
        ))
        .groupBy(orderItems.productId, products.name, products.code, products.unit)
        .orderBy(desc(sql`SUM(${deliveredQty()})`))
        .limit(10);

      return rows.map(r => ({
        productId: r.productId,
        productName: r.productName,
        productCode: r.productCode,
        unit: r.unit,
        totalQuantity: Number(r.totalQty),
        totalRevenue: Number(r.totalRevenue),
        orderCount: r.orderCount,
      }));
    }),
});
