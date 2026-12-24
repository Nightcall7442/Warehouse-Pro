import { z } from "zod";
import { dateColumnDay, monthRange } from "./lib/period";
import { createRouter, authedQuery, supervisorQuery, managementQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { salesTargets, users } from "@db/schema";
import { eq, and, inArray, sql, desc } from "drizzle-orm";
import { cache, CacheKeys } from "./lib/cache";
import { suggestQuotas } from "./services/quota-suggest";
import { actualsForTargets } from "./services/sales-target-actuals";
import { planForecast } from "./services/plan-forecast";
import { isEmptyNorm, normsOf, saveNorm } from "./services/norms";
import { quotaPart, workDaysOf } from "@contracts/plan-forecast";
import { reportCached, ReportTTL, invalidateReports } from "./lib/report-cache";
import { dayKey } from "./lib/period";
import { businessDayStart, businessToday } from "@contracts/business-time";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "День задаётся как ГГГГ-ММ-ДД");
/** Чего нет в запросе — не трогаем, null — снять (services/norms.ts). */
const normFields = {
  orderCountTarget: z.number().int().min(0).nullable().optional(),
  visitTarget: z.number().min(0).max(100).nullable().optional(),
};

export const salesTargetRouter = createRouter({
  // List sales targets for a period
  // Everyone's targets and everyone's progress against them. The mobile app
  // already shows this tab to supervisors only — that was a hidden button, not
  // a closed door, and the procedure answered anyone who asked. myQuota below
  // stays open to all: it returns the caller's own plan and nobody else's.
  list: managementQuery
    .input(z.object({
      periodType: z.enum(["daily", "weekly", "monthly"]).optional(),
      userId: z.number().optional(),
      territoryId: z.number().optional(),
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const conditions = [eq(salesTargets.tenantId, ctx.tenant.id)];

      if (input?.periodType) conditions.push(eq(salesTargets.periodType, input.periodType));
      if (input?.userId) conditions.push(eq(salesTargets.userId, input.userId));
      if (input?.territoryId) conditions.push(eq(salesTargets.territoryId, input.territoryId));
      if (input?.dateFrom) conditions.push(sql`${salesTargets.periodStart} >= ${input.dateFrom}`);
      if (input?.dateTo) conditions.push(sql`${salesTargets.periodEnd} <= ${input.dateTo}`);

      const found = await db.select({
        id: salesTargets.id,
        userId: salesTargets.userId,
        userName: users.name,
        shopId: salesTargets.shopId,
        territoryId: salesTargets.territoryId,
        periodType: salesTargets.periodType,
        periodStart: salesTargets.periodStart,
        periodEnd: salesTargets.periodEnd,
        targetAmount: salesTargets.targetAmount,
        orderCountTarget: salesTargets.orderCountTarget,
        visitTarget: salesTargets.visitTarget,
        notes: salesTargets.notes,
      }).from(salesTargets)
        .leftJoin(users, and(eq(salesTargets.userId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(...conditions))
        .orderBy(desc(salesTargets.periodStart), desc(salesTargets.id));

      // Одна норма на человека и период — заведённая последней; снятые не показываем.
      const seen = new Set<string>();
      const rows = found.filter(r => {
        const key = [r.userId, r.periodType, dateColumnDay(r.periodStart as Date | string), r.shopId, r.territoryId].join();
        return !seen.has(key) && seen.add(key) && !isEmptyNorm(r);
      });

      /*
        Выполнение считается сейчас, а не читается из колонок actual_*.

        Заполнять их было некому: единственная ручка, которая это делала, не
        вызывалась ниоткуда, и её убрали. То есть в колонках стояли умолчания —
        нули. Агент у себя видел «выполнено на 80 %» (myQuota считает вживую),
        начальник в тот же час видел ноль, и ни один экран не сообщал, что
        числа разной свежести.

        Имена полей прежние: мобильное приложение читает их по именам.
      */
      const actuals = await actualsForTargets(db, ctx.tenant.id, rows.map(r => r.id));

      return rows.map(r => {
        const a = actuals.get(r.id);
        return {
          ...r,
          actualAmount: (a?.revenue ?? 0).toFixed(2),
          actualOrderCount: a?.orderCount ?? 0,
          actualVisitPct: (a?.visitPct ?? 0).toFixed(2),
        };
      });
    }),

  /*
    Поставить или исправить норму. Телефон id не шлёт, и правка каждый раз
    заводила вторую норму на тот же месяц — теперь ищется существующая
    (services/norms.ts). Не присланное остаётся как было: телефон не знает про
    норму заказов и раньше стирал её вместе с правкой выручки.
  */
  upsert: supervisorQuery
    .input(z.object({
      id: z.number().optional(),
      userId: z.number(),
      shopId: z.number().optional(),
      territoryId: z.number().optional(),
      periodType: z.enum(["daily", "weekly", "monthly"]),
      periodStart: day,
      periodEnd: day,
      targetAmount: z.number().min(0),
      ...normFields,
      notes: z.string().optional(),
    }))
    .mutation(async ({ input: { id: _ignored, ...norm }, ctx }) => {
      const saved = await getDb().transaction(tx => saveNorm(tx, ctx.tenant.id, norm));
      cache.invalidate(CacheKeys.salesTargets(ctx.tenant.id));
      // Прогноз плана (forecast) живёт в кэше отчётов — новый план виден сразу.
      await invalidateReports(ctx.tenant.id, "план продаж изменён");
      return { success: true, id: saved.id };
    }),

  // Bulk create/update targets (supervisor applies suggestions)
  bulkUpsert: supervisorQuery
    .input(z.object({
      periodStart: day,
      periodEnd: day,
      targets: z.array(z.object({
        userId: z.number(),
        targetAmount: z.number().min(0).optional(),
        ...normFields,
      })).max(500),
    }))
    .mutation(async ({ input: { periodStart, periodEnd, targets }, ctx }) => {
      // Одной транзакцией: оборвалось на середине — не остаётся полкоманды с новой нормой.
      const saved = await getDb().transaction(async tx => {
        const done = [];
        for (const t of targets) done.push(await saveNorm(tx, ctx.tenant.id, { ...t, periodType: "monthly", periodStart, periodEnd }));
        return done;
      });
      const created = saved.filter(r => r.created).length;

      cache.invalidate(CacheKeys.salesTargets(ctx.tenant.id));
      // Прогноз плана (forecast) живёт в кэше отчётов — новый план виден сразу.
      await invalidateReports(ctx.tenant.id, "план продаж изменён");
      return { success: true, created, updated: saved.length - created };
    }),

  // Recalculate actual amounts from orders + visits
  /*
    Здесь была salesTarget.recalculateActuals — она переписывала снимок
    выполнения в колонках `actual_*`. Её не звал никто, и читать эти колонки
    тоже перестали: list, summary и myQuota считают выполнение вживую одним
    общим счётом (services/sales-target-actuals.ts).

    Снимок оставался «следом, на какой момент сходилось». След, который никто
    не пишет и никто не читает, — это просто устаревающие числа в базе, и
    первый, кто их прочтёт, получит своё, четвёртое значение. Ровно из-за
    этого расхождения счёт и свели в одно место.
  */

  /*
    Подсказка норм по трёхмесячной истории.

    Была уровня оператора — то есть директору и оператору, но НЕ супервайзеру.
    Нормы при этом ставит именно супервайзер (upsert и bulkUpsert открыты ему),
    и на его экране кнопка «подсказать» отвечала бы отказом. Здесь читается
    только сводная история агентов, которую он и так видит в KPI.
  */
  autoSuggest: managementQuery
    .input(z.object({ targetMonth: z.string() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      return suggestQuotas(db, ctx.tenant.id, input.targetMonth);
    }),

  // Agent's own quota for current month
  myQuota: authedQuery
    .input(z.object({ month: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const month = monthRange(input?.month ? new Date(input.month) : new Date());
      const norm = (await normsOf(db, ctx.tenant.id, month.end, ctx.user.id)).get(ctx.user.id);
      if (!norm) return null;

      /*
        Выполнение считается тем же счётом, что и на экранах начальника.

        Здесь стоял свой расчёт: свои границы периода, свой разбор визитов,
        свои два запроса. Начальник читал колонки actual_*, которые никто не
        заполняет, — и видел ноль там, где агент видел восемьдесят процентов.
        Пока расчётов было два, спорить об этом можно было бесконечно.
      */
      const a = (await actualsForTargets(db, ctx.tenant.id, [norm.id], month)).get(norm.id);
      const today = businessToday();

      return {
        revenue: quotaPart(a?.revenue ?? 0, norm.amount),
        orders: quotaPart(a?.orderCount ?? 0, norm.orders ?? 0),
        visits: quotaPart(a?.visitPct ?? 0, norm.visitPct ?? 0),
        // С какого дня действует: декабрьскую не завели — действует ноябрьская,
        // и прогноз директора считает от неё же.
        since: norm.since,
        month: month.start,
        // How far into the month we are. A bare percentage doesn't tell an
        // agent whether they are on course — 60% is comfortable on day 25 and
        // alarming on day 5 — and the client can't derive this safely, since
        // the device clock and timezone need not agree with the server's.
        // Дни — по ташкентскому календарю (monthRange, businessToday): по
        // часам сервера (UTC) первое число наступало в 05:00.
        ...monthPace(month.start),
        // Рабочие дни (Пн–Сб) — «нужно в день» у агента делится на них же, что
        // и в прогнозе директора.
        workDays: workDaysOf(today < month.start ? month.start : today < month.end ? today : month.end),
      };
    }),

  /*
    Прогноз выполнения месячного плана: факт на сегодня, темп, прогноз в сумах
    и в % плана, сколько нужно в день до конца месяца — по каждому агенту и
    по компании (services/plan-forecast.ts, формула — contracts/plan-forecast).

    managementQuery — тот же круг, что видит планы всех (summary ниже).
    Деньги — только выручка, себестоимости здесь нет. Кэш — минута, ключ —
    сегодняшний день: в полночь прогноз считает новый день сам; новые
    заказы, оплаты, возвраты и сами планы сбрасывают его раньше.
  */
  forecast: managementQuery
    .query(({ ctx }) => {
      const now = new Date();
      return reportCached(ctx.tenant.id, "salesTarget.forecast", { today: dayKey(now) }, ReportTTL.minute,
        () => planForecast(getDb(), ctx.tenant.id, now));
    }),

  /** Действующие нормы команды и их выполнение за месяц («ГГГГ-ММ», по умолчанию — этот). */
  summary: managementQuery
    .input(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Месяц задаётся как ГГГГ-ММ") }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const month = monthRange(input?.month ? businessDayStart(`${input.month}-01`) : new Date());
      const norms = await normsOf(db, ctx.tenant.id, month.end);
      // Уволенного в команде нет: его норма висела в сводке и тянула её вниз.
      const people = norms.size === 0 ? [] : await db.select({ id: users.id, name: users.name }).from(users)
        .where(and(inArray(users.id, [...norms.keys()]), eq(users.tenantId, ctx.tenant.id), eq(users.status, "active")))
        .orderBy(users.name);

      // Те же живые числа, что и в list, и по той же причине — см. там.
      const actuals = await actualsForTargets(db, ctx.tenant.id, people.map(p => norms.get(Number(p.id))!.id), month);

      return people.map(p => {
        const norm = norms.get(Number(p.id))!;
        const a = actuals.get(norm.id);
        const revenue = a?.revenue ?? 0, orderCount = a?.orderCount ?? 0, visitPct = a?.visitPct ?? 0;
        return {
          id: norm.id, userId: norm.userId, userName: p.name, since: norm.since,
          targetAmount: norm.amount.toFixed(2), orderCountTarget: norm.orders, visitTarget: norm.visitPct == null ? null : norm.visitPct.toFixed(2),
          actualAmount: revenue.toFixed(2), actualOrderCount: orderCount, actualVisitPct: visitPct.toFixed(2),
          revenueCompletion: norm.amount > 0 ? Math.round((revenue / norm.amount) * 100) : 0,
          orderCompletion: norm.orders ? Math.round((orderCount / norm.orders) * 100) : null,
          visitCompletion: norm.visitPct ? Math.round((visitPct / norm.visitPct) * 100) : null,
        };
      });
    }),
});

/** Сколько дней в месяце и сколько из них прошло — по Ташкенту. */
function monthPace(monthStart: string): { daysTotal: number; daysElapsed: number } {
  const daysTotal = Number(monthRange(businessDayStart(monthStart)).end.slice(8));
  const today = businessToday();
  const daysElapsed = today.slice(0, 7) === monthStart.slice(0, 7) ? Number(today.slice(8)) : daysTotal;
  return { daysTotal, daysElapsed: Math.min(daysTotal, daysElapsed) };
}
