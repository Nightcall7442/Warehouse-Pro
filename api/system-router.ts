import { z } from "zod";
import { createRouter, superAdminQuery } from "./middleware";
import { ipOf, recordPlatformAudit } from "./services/platform-audit";
import { getDb } from "./queries/connection";
import { cache } from "./lib/cache";
import { sseBus } from "./lib/sse";
import { getMetricsSummary } from "./lib/metrics";
import { env } from "./lib/env";
import { sql, eq } from "drizzle-orm";
import { getReqStats, getAllSeries, recordRequestPoint } from "./lib/timeseries";
import { getErrors, getErrorById, getErrorStats, getGroupedErrors, getErrorTrend, purgeOldErrors } from "./lib/error-log";
import { orders, products, shops, users } from "@db/schema";
import { observabilityServices, firingAlerts, endpointStats } from "./services/observability";
import { saturation } from "./services/saturation";
import { getStaleAssetHits } from "./lib/deploy-signals";

const APP_VERSION = process.env.APP_VERSION ?? "2.0.0";

// ── Request counter (in-memory) ──────────────────────────────────────────────
let totalRequestCount = 0;
let totalErrorCount = 0;
// Сумма времени ответов здесь копилась и не читалась никем. Среднее время
// приходит из скользящего окна (reqStats.avgResponseTime ниже), то есть это
// был второй счётчик того же, только неиспользуемый. Удалён.

export function recordRequest(responseTimeMs: number, isError: boolean) {
  totalRequestCount++;
  if (isError) totalErrorCount++;
  recordRequestPoint(responseTimeMs, isError);
}

export const systemRouter = createRouter({
  /** Full system status — health, DB, cache, SSE, memory, metrics */
  status: superAdminQuery.query(async () => {
    const uptime = Math.floor(process.uptime());
    const mem = process.memoryUsage();

    // DB health + response time + connection pool
    let dbHealthy = false;
    let dbResponseMs = 0;
    const dbConnections = { active: 0, idle: 0, total: 0 };
    try {
      const dbStart = Date.now();
      const db = getDb();
      await db.execute(sql`SELECT 1`);
      dbResponseMs = Date.now() - dbStart;
      dbHealthy = true;

      // Connection pool stats (MySQL SHOW STATUS)
      try {
        // db.execute hands back mysql2's [rows, fields]; rows is what SHOW STATUS listed.
        const [rows] = await db.execute(sql`SHOW STATUS WHERE Variable_name IN ('Threads_connected', 'Threads_running')`) as unknown as [Array<{ Variable_name: string; Value: string }>, unknown];
        if (rows) {
          for (const row of rows) {
            if (row.Variable_name === "Threads_connected") dbConnections.total = Number(row.Value);
            if (row.Variable_name === "Threads_running") dbConnections.active = Number(row.Value);
          }
          dbConnections.idle = dbConnections.total - dbConnections.active;
        }
      } catch { /* SHOW STATUS may not be available */ }
    } catch {
      dbHealthy = false;
    }

    // Business metrics (last 24h)
    const businessMetrics = { orders24h: 0, revenue24h: "0", newProducts: 0, activeUsers: 0, totalShops: 0 };
    try {
      const db = getDb();
      const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const [orderCount] = await db.select({ count: sql<number>`count(*)` })
        .from(orders).where(sql`${orders.createdAt} >= ${dayAgo}`);
      businessMetrics.orders24h = Number(orderCount?.count ?? 0);

      const [revenue] = await db.select({ total: sql<string>`COALESCE(SUM(CAST(total AS DECIMAL(15,2))), 0)` })
        .from(orders).where(sql`${orders.createdAt} >= ${dayAgo} AND status = 'delivered'`);
      businessMetrics.revenue24h = String(revenue?.total ?? "0");

      const [prodCount] = await db.select({ count: sql<number>`count(*)` })
        .from(products).where(sql`${products.createdAt} >= ${dayAgo}`);
      businessMetrics.newProducts = Number(prodCount?.count ?? 0);

      const [userCount] = await db.select({ count: sql<number>`count(*)` })
        .from(users).where(sql`${users.lastSignInAt} >= ${dayAgo}`);
      businessMetrics.activeUsers = Number(userCount?.count ?? 0);

      const [shopCount] = await db.select({ count: sql<number>`count(*)` })
        .from(shops).where(eq(shops.status, "active"));
      businessMetrics.totalShops = Number(shopCount?.count ?? 0);
    } catch { /* business metrics are optional */ }

    // Cache stats
    const cacheStats = cache.getStats();

    // SSE stats
    const sseStats = sseBus.getStats();

    // Metrics summary
    const metricsSummary = getMetricsSummary();

    // Request stats (with percentiles)
    const reqStats = getReqStats();

    // Time-series data for charts
    const series = getAllSeries();

    return {
      server: {
        status: dbHealthy ? "ok" : "degraded",
        version: APP_VERSION,
        uptime,
        uptimeFormatted: formatUptime(uptime),
        environment: env.isProduction ? "production" : "development",
        nodeVersion: process.version,
        pid: process.pid,
      },
      database: {
        connected: dbHealthy,
        responseTimeMs: dbResponseMs,
        connections: dbConnections,
      },
      cache: {
        hits: cacheStats.hits,
        misses: cacheStats.misses,
        size: cacheStats.size,
        hitRate: cacheStats.hitRate,
      },
      sse: {
        channels: sseStats.channels,
        totalListeners: sseStats.totalListeners,
      },
      memory: {
        rss: formatBytes(mem.rss),
        heapUsed: formatBytes(mem.heapUsed),
        heapTotal: formatBytes(mem.heapTotal),
        external: formatBytes(mem.external),
        rssBytes: mem.rss,
        heapUsedBytes: mem.heapUsed,
        heapTotalBytes: mem.heapTotal,
        rssMB: Math.round(mem.rss / (1024 * 1024)),
        heapUsedMB: Math.round(mem.heapUsed / (1024 * 1024)),
        heapTotalMB: Math.round(mem.heapTotal / (1024 * 1024)),
      },
      requests: {
        total: totalRequestCount,
        errors: totalErrorCount,
        avgResponseTime: reqStats.avgResponseTime,
        errorRate: reqStats.errorRate,
        rps: reqStats.rps,
        p50: reqStats.p50,
        p95: reqStats.p95,
        p99: reqStats.p99,
        windowTotal: reqStats.total,
        windowErrors: reqStats.errors,
      },
      metrics: metricsSummary,
      business: businessMetrics,
      series,
      timestamp: new Date().toISOString(),
    };
  }),

  /** List errors with filtering */
  /*
    Служебные приборы, тревоги и разрез по ручкам — одним запросом.

    Тремя запросами страница просила бы трижды на каждое обновление, а данные
    эти всегда читают вместе: «что горит», «где болит», «куда идти смотреть».
    Проверки служб идут параллельно и с коротким тайм-аутом — страница
    мониторинга не должна ждать ту самую службу, которая как раз и легла.
  */
  observability: superAdminQuery.query(async () => {
    const [services, alerts, endpoints, limits] = await Promise.all([
      observabilityServices(),
      firingAlerts(),
      endpointStats(),
      saturation(),
    ]);
    return {
      services,
      alerts: alerts.alerts,
      /*
        Пустой список тревог и недоступный AlertManager — разные вещи. Без
        этого признака экран писал «Ничего не горит» именно тогда, когда
        спросить было не у кого.
      */
      alertsReachable: alerts.reachable,
      endpoints,
      /*
        Четвёртый сигнал здоровья. Трафик, время и ошибки говорят, что
        происходит сейчас; насыщение — сколько осталось до того, как станет
        плохо. Упёршийся в потолок пул виден в остальных трёх только
        последствием, и причину ищут не там.
      */
      saturation: limits,
      /*
        Вкладки на прежней сборке. Не ошибка, а событие выкладки: после каждой
        люди какое-то время держат открытым старое приложение, оно просит свои
        куски по прежним именам и получает 404. Приложение чинит это само, но
        знать число полезно — по нему видно, что выкладка прошла.
      */
      staleAssetHits: getStaleAssetHits(),
      grafana: {
        url: env.grafanaUrl || null,
        lokiDatasource: env.grafanaLokiDatasource,
      },
    };
  }),

  errors: superAdminQuery
    .input(z.object({
      limit: z.number().int().min(1).max(1000).optional(),
      offset: z.number().optional(),
      code: z.string().optional(),
      path: z.string().optional(),
      since: z.number().optional(),
    }).optional())
    .query(({ input }) => {
      return getErrors(input);
    }),

  /** Get single error detail */
  errorDetail: superAdminQuery
    .input(z.object({ id: z.string() }))
    .query(({ input }) => {
      return getErrorById(input.id) ?? null;
    }),

  /** Error statistics */
  errorStats: superAdminQuery.query(() => {
    return getErrorStats();
  }),

  /** Check and send alerts if thresholds exceeded */
  checkAlerts: superAdminQuery.query(async () => {
    const reqStats = getReqStats();
    const alerts: Array<{ mark: string; text: string }> = [];

    // Error rate alert (> 5%). errorRate is already formatted ("3.2%"), so it
    // needs parseFloat — Number() reads the trailing sign as NaN.
    if (parseFloat(reqStats.errorRate) > 5) {
      alerts.push({ mark: "🔴", text: `доля ошибок ${reqStats.errorRate} — ${reqStats.errors} за минуту` });
    }

    // P95 latency alert (> 500ms)
    if (reqStats.p95 > 500) {
      alerts.push({ mark: "🟡", text: `медленный ответ ${reqStats.p95} мс при пороге 500 мс` });
    }

    // Send Telegram alert if any
    if (alerts.length > 0) {
      try {
        const { notifyAdmin } = await import("./telegram-router");
        const msg = `⚠️ <b>System Alert</b>\n\n${alerts.map(a => `${a.mark} ${a.text}`).join("\n")}`;
        await notifyAdmin(msg);
      } catch { /* Telegram not configured */ }
    }

    // Цветной кружок нужен ленте Telegram, а на экране состояние показывает сам экран.
    return { alerts: alerts.map(a => a.text), checked: new Date().toISOString() };
  }),

  /** Grouped errors — deduplicated by message+path with count and severity */
  groupedErrors: superAdminQuery
    .input(z.object({ minutes: z.number().optional() }).optional())
    .query(({ input }) => {
      return getGroupedErrors({ since: Date.now() - (input?.minutes ?? 60) * 60_000 });
    }),

  /** Error trend — error counts per minute for the last N minutes */
  errorTrend: superAdminQuery
    .input(z.object({ minutes: z.number().optional() }).optional())
    .query(({ input }) => {
      return getErrorTrend(input?.minutes ?? 60);
    }),

  /*
    Фоновые задачи — для раздела «Система» консоли платформы.

    Расписание (api/cron/scheduler.ts) плюс журнал cron_runs: когда работа
    удалась в последний раз, когда упала и с какой ошибкой. Раньше узнать, идёт
    ли ночная копия базы, можно было только по тревоге через 26 часов или по
    логам. Только чтение и только суперадмину: текст ошибки бывает с адресами
    и именами хранилищ.

    Итог считается на сервере (services/cron-jobs.ts, describeJobs), а не на
    экране: «упала», «просрочена», «не запускалась» — одно правило для всех,
    кто откроет раздел.
  */
  jobs: superAdminQuery.query(async () => {
    const { jobsSnapshot } = await import("./cron/scheduler");
    const { describeJobs } = await import("./services/cron-jobs");
    const { cronRuns } = await import("@db/schema");
    const now = new Date();
    const rows = await getDb().select().from(cronRuns);
    return { generatedAt: now, jobs: describeJobs(jobsSnapshot(now), rows, now) };
  }),

  /** Quick action: clear cache */
  clearCache: superAdminQuery.mutation(() => {
    cache.clear();
    return { success: true, message: "Cache cleared" };
  }),

  /** Quick action: purge old errors from memory */
  purgeErrors: superAdminQuery.mutation(async ({ ctx }) => {
    const r = purgeOldErrors(100);
    await recordPlatformAudit(getDb(), { actor: ctx.user, action: "system.errors_purged", ip: ipOf(ctx) });
    return r;
  }),

  /** Quick action: DB health check */
  /*
    Отдельная проверка живости базы жила здесь и не вызывалась ниоткуда: тот
    же отклик — и вдобавок число соединений — отдаёт system.status, а страница
    мониторинга показывает именно его. Две ручки на один ответ однажды
    разойдутся, и человек не будет знать, какой верить.
  */
});

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}д`);
  if (h > 0) parts.push(`${h}ч`);
  if (m > 0) parts.push(`${m}м`);
  parts.push(`${s}с`);
  return parts.join(" ");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}
