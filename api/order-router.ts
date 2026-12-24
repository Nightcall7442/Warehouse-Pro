import { COUNTS_FOR_DEBT } from "./services/shop-debt";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { monthlyOrderRoom } from "./lib/plan-limits";
import { createRouter, operatorQuery, fieldSalesQuery, orderReaderQuery, can } from "./middleware";
import { OrderService, assertOrderVisible, assertItemsEditableBy } from "./services/order";
import { OrderCloseService } from "./services/order-close";
import { planClaimed, acceptClaimed } from "./services/order-close-batch";
import { NonCashService } from "./services/noncash";
import { repeatDraft } from "./services/order-repeat";

/** Кто делает правку — для журнала действий службы заказа. */
const actorOf = (ctx: { user: { id: number; role: string; name: string } }) => ({ id: ctx.user.id, role: ctx.user.role, name: ctx.user.name });
/** Язык экрана: причины по заказам пачки приходят в ответе, мимо форматтера отказов. */
const langOf = (ctx: { req: Request }) => parseUiLang(ctx.req.headers.get("x-lang"));
// Погрузочные листы живут своим модулем: с заказом у них общая только ссылка.
import { ordersBeforeRun, tellRun } from "./services/courier-notice";
import { LoadingListService } from "./services/loading-list";
import { getDb } from "./queries/connection";
import { savedFilters, orderComments, shops, payments, users, orders, returns, settings } from "@db/schema";
import { eq, and, or, desc, sql, isNull, inArray } from "drizzle-orm";
import { sanitizeString } from "./lib/sanitize";
import { OPEN_ORDER_STATUSES, CLOSED_ORDER_STATUSES } from "./lib/order-status";
import { NotificationService } from "./services/NotificationService";
import { reportCached, ReportTTL } from "./lib/report-cache";
import { orderMatches, shopMatches } from "./lib/order-search";
import { likeTerm } from "./lib/search-text";
import { ORDER_SORT_KEYS, ORDER_SORT_DIRS } from "@contracts/order-list";
import { holdReasonText } from "@contracts/hold-reason";
import { overdueHold } from "./services/overdue-hold";
import { sinceDay, untilDay } from "./lib/date-range";
import { recordedAtInput } from "./lib/event-time";
import { parseUiLang } from "@contracts/error-messages";

/**
 * Скидка — процент от суммы заказа, от нуля до ста.
 *
 * Стояло `z.union([z.number(), z.string()]).transform(String)` без единой
 * проверки. Диапазон при этом сторожили обе службы — и создание, и
 * обновление, — но обе одинаково слепы к тому, что числом не является:
 *
 *     Number("abc") = NaN,  NaN < 0 → false,  NaN > 100 → false
 *
 * То есть «abc» проходило обе проверки насквозь, дальше subtotal * (NaN/100)
 * давало NaN, и в денежную колонку уезжало «NaN». Ни осмысленной ошибки
 * человеку, ни пригодной записи в базе.
 *
 * Проверка стоит на границе, а не в службе, чтобы отказ был один и понятный
 * для всех, кто дёргает ручку: и веб, и мобильное приложение, и обмен с 1С.
 * Проверки в самих службах остаются — второй рубеж дешевле разбирательства
 * с испорченными суммами.
 */
const discountPercent = z.union([z.number(), z.string()])
  .transform(String)
  .refine(v => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100;
  }, "Скидка — это процент от 0 до 100");

export const orderRouter = createRouter({
  // ── Server-side KPI stats (all orders, not just current page) ──────────────
  stats: fieldSalesQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      status: z.string().optional(),
      agentId: z.number().optional(),
      agentIds: z.array(z.number().int().positive()).max(200).optional(),
      // Курьер — тот же срез, что у таблицы: плитки считают его заказы.
      courierId: z.number().int().positive().optional(),
      paymentMethod: z.string().optional(),
      search: z.string().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;
      // Было: плитки над таблицей заказов считались двумя проходами по месяцу
      // на каждое монтирование страницы каждым оператором (после своей же
      // мутации клиент перезапрашивает их вместе с ещё десятью роутерами).
      // Теперь: для управленческих ролей — один пересчёт на организацию и
      // набор фильтров, 20 секунд; запись заказа сбрасывает его через
      // invalidateReports в сервисах записи, TTL — только страховка.
      // Агент и мерчандайзер кэш минуют: их срез сужен до своих заказов, и
      // ключей было бы столько же, сколько людей, — попаданий почти ноль, а
      // цена ошибки в ключе — чужая выручка на чужом телефоне.
      const isManager = ["ceo", "operator", "supervisor", "superadmin"].includes(ctx.user.role);
      const compute = async () => {
      const conditions = [eq(orders.tenantId, tenantId), isNull(orders.deletedAt)];

      // The same narrowing OrderService.list applies. Without it the tiles above
      // the Orders table counted the whole company while the table below them
      // listed only the agent's own work — both a leak of company revenue to a
      // field agent and a visible disagreement between two numbers on one
      // screen. A caller-supplied agentId cannot widen this: it is pushed after.
      if (!isManager) {
        conditions.push(eq(orders.agentId, ctx.user.id));
      }

      if (input?.status) conditions.push(eq(orders.status, input.status as "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned"));
      if (input?.agentIds?.length) conditions.push(inArray(orders.agentId, input.agentIds));
      else if (input?.agentId) conditions.push(eq(orders.agentId, input.agentId));
      if (input?.courierId) conditions.push(eq(orders.courierId, input.courierId));
      if (input?.paymentMethod) conditions.push(eq(orders.paymentMethod, input.paymentMethod as "cash" | "card" | "transfer" | "debt"));
      if (input?.dateFrom) conditions.push(sinceDay(orders.createdAt, input.dateFrom));
      if (input?.dateTo) conditions.push(untilDay(orders.createdAt, input.dateTo));
      // То же правило, что у таблицы: плитки считают ровно найденное (lib/order-search).
      if (input?.search?.trim()) conditions.push(orderMatches(input.search, orders.orderNumber, shops));

      const [result] = await db.select({
        total: sql<number>`count(*)`,
        // Без отменённых: по ним денег не будет. Когда их и просят — их сумма.
        totalRevenue: input?.status
          ? sql<number>`COALESCE(SUM(${orders.total}), 0)`
          : sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} = 'cancelled' THEN 0 ELSE ${orders.total} END), 0)`,
      }).from(orders)
        .leftJoin(shops, and(eq(orders.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .where(and(...conditions));

      // Get counts per status (WITH same filters as total)
      const statusCounts = await db.select({
        status: orders.status,
        count: sql<number>`count(*)`,
        sum: sql<string>`COALESCE(SUM(${orders.total}), 0)`,
      }).from(orders)
        .leftJoin(shops, and(eq(orders.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .where(and(...conditions))
        .groupBy(orders.status);

      const statusMap: Record<string, number> = {};
      const sumByStatus: Record<string, number> = {};
      for (const row of statusCounts) {
        statusMap[row.status] = Number(row.count);
        sumByStatus[row.status] = Number(row.sum ?? 0);
      }

      // Ждут расчёта — очередь оператора на вечер (services/order-close.ts).
      const [awaiting] = await db.select({ n: sql<number>`count(*)`, sum: sql<string>`COALESCE(SUM(${orders.total}), 0)` }).from(orders)
        .leftJoin(shops, and(eq(orders.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .where(and(...conditions, eq(orders.status, "delivered"), isNull(orders.closedAt)));

      return {
        total: Number(result?.total ?? 0),
        totalRevenue: Number(result?.totalRevenue ?? 0),
        awaitingMoneyCount: Number(awaiting?.n ?? 0),
        newCount: statusMap["new"] ?? 0,
        processingCount: statusMap["processing"] ?? 0,
        shippedCount: statusMap["shipped"] ?? 0,
        pendingCount: statusMap["pending"] ?? 0,
        deliveredCount: statusMap["delivered"] ?? 0,
        cancelledCount: statusMap["cancelled"] ?? 0,
        returnedCount: statusMap["returned"] ?? 0,
        // Сумма рядом с числом: «87 в работе на …» — это 87 заказов в работе, а
        // не выручка месяца. Из этих двух строк экран складывает ровно то, что в таблице.
        sumByStatus,
        awaitingMoneySum: Number(awaiting?.sum ?? 0),
      };
      };
      if (!isManager) return compute();
      return reportCached(tenantId, "order.stats", input ?? {}, ReportTTL.live, compute);
    }),

  /**
   * One row per agent for the Orders page's "by agent" view.
   *
   * An operator's actual job here is triage: they want to see, at a glance,
   * which agent has work waiting on them and how much money is tied up in it,
   * then open that agent and act on the whole batch. So this returns the same
   * numbers the summary row shows — not a generic group-by that the client
   * would then have to add up itself.
   *
   * `openCount` is the one that matters operationally: orders still in play
   * (new/processing/shipped/pending) are what an operator can still act on.
   * `debt` is what those orders have not been paid for, computed the same way
   * shop debt is — total minus payments booked against that order — so the
   * figure agrees with what the shop's balance says.
   *
   * Agents with no orders in the window are included with zeroes rather than
   * omitted: "this agent brought in nothing today" is exactly the thing a
   * supervisor is looking for, and dropping the row hides it.
   *
   * The row set is "every active agent, plus anyone else who actually placed
   * an order in this window". Restricting it to role='agent' alone would
   * silently drop orders an operator or CEO entered directly — they'd be
   * counted in the page's totals but findable in no group, which is worse
   * than an extra row.
   */
  agentSummary: operatorQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      archived: z.boolean().optional(),
      search: z.string().optional(),
      // Те же отборы, что у таблицы: нажатая плитка «Новые» или курьер в
      // фильтрах меняли таблицу и не меняли «По агентам» — на одном экране
      // под одними нажатыми кнопками стояли разные заказы.
      status: z.enum(["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"]).optional(),
      paymentMethod: z.enum(["cash", "card", "transfer", "debt"]).optional(),
      courierId: z.number().int().positive().optional(),
      awaitingMoney: z.boolean().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;

      // Было: два коррелированных SUM (платежи, возвраты) на каждый заказ
      // периода — и это грузилось при каждом открытии «Заказов» всеми
      // операторами, потому что кормит ещё и выпадашку фильтра по агентам.
      // Теперь: один пересчёт на организацию и фильтры, 20 секунд; запись
      // заказа или платежа сбрасывает через invalidateReports.
      return reportCached(tenantId, "order.agentSummary", input ?? {}, ReportTTL.live, async () => {
      const conditions = [eq(orders.tenantId, tenantId), isNull(orders.deletedAt)];
      if (input?.dateFrom) conditions.push(sinceDay(orders.createdAt, input.dateFrom));
      if (input?.dateTo)   conditions.push(untilDay(orders.createdAt, input.dateTo));
      // «Ждут расчёта» — поперёк вкладок, как у таблицы (order-read.list).
      if (input?.awaitingMoney) conditions.push(eq(orders.status, "delivered"), isNull(orders.closedAt));
      else if (input?.archived !== undefined) {
        conditions.push(input.archived
          ? inArray(orders.status, CLOSED_ORDER_STATUSES)
          : inArray(orders.status, OPEN_ORDER_STATUSES));
      }
      if (input?.status) conditions.push(eq(orders.status, input.status));
      if (input?.paymentMethod) conditions.push(eq(orders.paymentMethod, input.paymentMethod));
      if (input?.courierId) conditions.push(eq(orders.courierId, input.courierId));
      if (input?.search?.trim()) {
        // The shop name lives on a table joined *after* orders below, and a
        // JOIN condition cannot reference a table that hasn't been joined yet
        // — written as `${shops.name} LIKE ...` here it produced "Unknown
        // column 'shops.name' in 'on clause'" and the whole endpoint failed
        // (silently, since the agent filter just rendered empty) the moment
        // anyone typed in the Orders search box. A correlated subquery gets
        // at the shop without depending on join order.
        //
        // Столбцы подзапроса названы буквально (s2.name): ${shops.name}
        // внутри него указал бы на внешнюю таблицу, которой здесь нет.
        conditions.push(sql`(${orders.orderNumber} LIKE ${likeTerm(input.search)} OR EXISTS (
          SELECT 1 FROM ${shops} s2 WHERE s2.id = ${orders.shopId} AND s2.tenant_id = ${tenantId}
            AND ${shopMatches(input.search, { name: sql.raw("s2.name"), ownerName: sql.raw("s2.owner_name"), phone: sql.raw("s2.phone") })}
        ))`);
      }

      const rows = await db.select({
        agentId:   users.id,
        agentName: users.name,
        orderCount: sql<number>`COUNT(${orders.id})`,
        // Без отменённых — тем же правилом, что итог над таблицей (stats):
        // по ним денег не будет. Когда их и просят — их сумма.
        totalValue: input?.status
          ? sql<string>`COALESCE(SUM(CAST(${orders.total} AS DECIMAL(15,2))), 0)`
          : sql<string>`COALESCE(SUM(CASE WHEN ${orders.status} = 'cancelled' THEN 0 ELSE CAST(${orders.total} AS DECIMAL(15,2)) END), 0)`,
        openCount: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} IN ('new','processing','shipped','pending') THEN 1 ELSE 0 END), 0)`,
        deliveredCount: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} = 'delivered' THEN 1 ELSE 0 END), 0)`,
        /*
          Незакрытая сумма по заказам этого агента.

          Повторяет правило recalcShopDebt (services/shop-debt.ts): долговой
          заказ должен с оформления, любой другой — с момента доставки, и в
          обоих случаях за вычетом платежей по нему И проведённых возвратов.

          Возвратов здесь не было вовсе. Магазин вернул половину доставленного
          заказа: shops.debt падал (там возвраты учтены), а эта колонка —
          нет. Оператор видел на экране заказов один долг агента, а в карточке
          магазина по тем же заказам другой, и разница ничем не объяснялась.

          Возврат вычитается ВНУТРИ той же ветки, что и начисление, — то есть
          только пока заказ ещё должен. Иначе отменённый заказ, по которому
          провели возврат, вычитал бы его из чужих заказов: сам он даёт ноль,
          его сумма уже списана целиком.

          Нижняя граница — на всей сумме агента, а не на каждом заказе:
          переплаченный и потом возвращённый заказ оставляет магазину право на
          деньги, и это право гасит другие его заказы. Ровно так же устроен
          пересчёт долга магазина.
        */
        debt: sql<string>`GREATEST(0, COALESCE(SUM(
          CASE
            WHEN ${orders.status} IN ('cancelled','returned') THEN 0
            WHEN ${orders.paymentMethod} = 'debt' OR ${orders.status} = 'delivered'
              THEN CAST(${orders.total} AS DECIMAL(15,2)) - COALESCE((
                SELECT SUM(CAST(p.amount AS DECIMAL(15,2))) FROM ${payments} p
                WHERE p.order_id = ${orders.id} AND p.type = 'payment' AND ${COUNTS_FOR_DEBT}
              ), 0) - COALESCE((
                SELECT SUM(CAST(r.total_amount AS DECIMAL(15,2))) FROM ${returns} r
                WHERE r.order_id = ${orders.id} AND r.status = 'completed'
              ), 0)
            ELSE 0
          END
        ), 0))`,
        lastOrderAt: sql<string | null>`MAX(${orders.createdAt})`,
        role: users.role, status: users.status,
      })
        .from(users)
        // LEFT so an agent with nothing in this window still gets a row.
        .leftJoin(orders, and(eq(orders.agentId, users.id), ...conditions))
        .where(and(
          eq(users.tenantId, tenantId),
          or(
            and(eq(users.role, "agent"), eq(users.status, "active")),
            // Anyone who actually has an order in this window, whatever their
            // role or current status — a deactivated agent's orders still need
            // a home.
            sql`EXISTS (SELECT 1 FROM ${orders} o2 WHERE o2.agent_id = ${users.id} AND o2.tenant_id = ${tenantId} AND o2.deleted_at IS NULL)`,
          )!,
        ))
        .groupBy(users.id, users.name, users.role, users.status)
        .orderBy(desc(sql`COUNT(${orders.id})`));

      return rows.map(({ role, status, ...r }) => ({
        ...r,
        // Работает агентом сейчас. «За период — ничего» важно о нём, а не об
        // уволенном и не о курьере, который однажды завёл заказ: их нулевые
        // строки экран прячет.
        current: role === "agent" && status === "active",
        orderCount: Number(r.orderCount),
        openCount: Number(r.openCount),
        deliveredCount: Number(r.deliveredCount),
      }));
      });
    }),

  list: fieldSalesQuery
    .input(z.object({
      page:        z.number().int().min(1).default(1),
      pageSize:    z.number().int().min(1).max(5000).default(25),
      search:      z.string().max(200).optional(),
      status:      z.enum(["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"]).optional(),
      // Несколько состояний сразу: «В работе» у агента — это и собирают, и везут.
      statuses:    z.array(z.enum(["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"])).max(7).optional(),
      archived:    z.boolean().optional(),
      agentId:     z.number().int().positive().optional(),
      // Plural form for the toolbar filter, which compares several agents at
      // once. Capped so a crafted request can't turn the IN list into a way to
      // make the database chew through an unbounded set.
      agentIds:    z.array(z.number().int().positive()).max(200).optional(),
      // Заказы одного магазина: «Оформить возврат» в карточке магазина
      // выбирает из его доставленных заказов.
      shopId:      z.number().int().positive().optional(),
      // Заказы одного курьера: вечерняя сдача — «Контроль» → «На руках» ведёт
      // сюда вместе с очередью «Ждут расчёта».
      courierId:   z.number().int().positive().optional(),
      // Отмеченные строки: выгрузка и вопрос о долге берут их по номерам, а не
      // ищут в срезе дат — отмеченное на другой странице туда не попадало.
      ids:         z.array(z.number().int().positive()).max(5000).optional(),
      dateFrom:    z.string().optional(),
      dateTo:      z.string().optional(),
      showDeleted: z.boolean().optional(),
      paymentMethod: z.enum(["cash", "card", "transfer", "debt"]).optional(),
      awaitingMoney: z.boolean().optional(),
      // Столбец и направление — белым списком: в ORDER BY уходит только
      // известное. Без них — как было: новые сверху. Необязательны, чтобы
      // прежние вызовы (мобилка, палитра, поиск) не заметили перемены.
      sortBy:      z.enum(ORDER_SORT_KEYS).optional(),
      sortDir:     z.enum(ORDER_SORT_DIRS).optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      return OrderService.list(ctx.db, ctx.tenant.id, input ?? {}, {
        userId:   ctx.user.id,
        userRole: ctx.user.role as string,
      });
    }),

  // Курьер — тоже: телефон читает заказ перед «Оформить подробно» (см. orderReaderQuery).
  getById: orderReaderQuery
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      return OrderService.getById(ctx.db, ctx.tenant.id, input.id, {
        userId:   ctx.user.id,
        userRole: ctx.user.role as string,
      });
    }),

  /** Чек по заказу: HTML для печати/PDF и подписанная ссылка для QR. Кто видит заказ — видит и чек. */
  receipt: orderReaderQuery
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const { receiptData, receiptHtml } = await import("./services/receipt");
      const d = await receiptData(ctx.db, ctx.tenant.id, input.id, { userId: ctx.user.id, userRole: ctx.user.role as string });
      if (!d) throw new TRPCError({ code: "NOT_FOUND", message: "Заказ не найден" });
      return { url: d.url, number: d.number, total: d.total, html: await receiptHtml(d) };
    }),

  myOrders: fieldSalesQuery.query(async ({ ctx }) => {
    return OrderService.myOrders(ctx.db, ctx.tenant.id, ctx.user.id);
  }),

  create: fieldSalesQuery
    .input(z.object({
      shopId:         z.number().int().positive(),
      agentId:        z.number().int().positive().optional(),
      warehouseId:    z.number().int().positive().optional(),
      idempotencyKey: z.string().uuid().optional(),
      items:          z.array(z.object({
        productId: z.number().int().positive(),
        quantity:  z.union([z.number(), z.string()]).transform(String).refine(v => Number(v) > 0, "Количество должно быть положительным"),
      })).min(1).max(100),
      notes:          z.string().max(500).optional(),
      discount:       discountPercent.default("0.00"),
      paymentMethod:  z.enum(["cash", "card", "transfer", "debt"]).default("cash"),
      // Прайс-лист заказа: спрашивается при оформлении; пусто — списки магазина.
      priceListId:    z.number().int().positive().nullable().optional(),
      /*
        Когда обещали привезти. Ставит АГЕНТ, стоя в магазине, — он это и
        говорит вслух. Не назвал — пусто, и это законно: «не обещали» и
        «обещали на сегодня» разные вещи, а подставленный срок был бы чужим
        обещанием от его лица.
      */
      promisedDeliveryAt: z.string().datetime().optional(),
      // Когда оформлен на самом деле — из очереди телефона, ждавшей связи.
      recordedAt: recordedAtInput,
    }))
    .mutation(async ({ input, ctx }) => {
      try {
        /*
          Чей это заказ.

          Поле agentId принималось на входе с самого начала — и не
          использовалось: заказ всегда приписывался ТОМУ, КТО ЕГО СОЗДАЛ.
          Интерфейс даже слал сюда `agentId: user.id`, то есть себя же.

          Для арендатора, где заказы оформляет директор или оператор, это
          означало, что весь KPI агентов пуст: продажи есть, а числятся они за
          тем, кто нажал кнопку. Комиссия при этом считается процентом от
          заказов, которые человек оформил, — значит и зарплата у агентов
          выходила нулём.

          Назначать чужого может только тот, кто распоряжается работой: агент и
          мерчандайзер оформляют заказ на себя, и передать его коллеге не могут.
        */
        const canAssign = ["ceo", "operator", "supervisor"].includes(ctx.user.role);
        const agentId = canAssign && input.agentId ? input.agentId : ctx.user.id;

        /*
          Чужого проверяем, себя — нет.

          Себя проверять нечего: создающий только что прошёл вход, он свой и
          действующий. А число из запроса на веру брать нельзя — иначе заказ
          уедет на сотрудника чужой организации или на уволенного.

          Проверка стоит здесь, а не в службе: именно здесь решается, чей это
          заказ. В службе она была бы лишним запросом на КАЖДОМ создании, в том
          числе на «оформил сам себе», а таких — почти все.
        */
        if (agentId !== ctx.user.id) {
          const [agent] = await ctx.db.select({ id: users.id }).from(users)
            .where(and(
              eq(users.id, agentId),
              eq(users.tenantId, ctx.tenant.id),
              eq(users.status, "active"),
            )).limit(1);
          if (!agent) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Сотрудник не найден в вашей организации" });
          }
        }

        /*
          Порог скидки для полевых ролей — настройка организации. Проверка
          здесь, а не в службе: только у роутера есть роль, и офису (ceo,
          operator) порог не мешает — их скидка остаётся в журнале ниже.
        */
        const discountPct = Number(input.discount ?? 0);
        let holdReason: string | null = null;
        if (discountPct > 0 && !["ceo", "operator"].includes(ctx.user.role)) {
          const [cfg] = await ctx.db.select({ max: settings.maxFieldDiscountPct }).from(settings)
            .where(eq(settings.tenantId, ctx.tenant.id)).limit(1);
          // Запас в полсотой процента: скидку назвали суммой, и ровно 7%
          // приходят с телефона как 7.000000000000001 — заказ вставал на
          // утверждение офиса, хотя скидка разрешена (order-items — так же).
          if (cfg?.max != null && discountPct > Number(cfg.max) + 0.005) {
            /*
              Не отказ, а ожидание. Отказ у прилавка означал: агент либо
              торгуется заново, либо звонит в офис и ждёт. Теперь заказ
              оформляется как есть, держит резерв и стоит в «ожидает» с
              причиной; офис подтверждает переводом в «новый» или отменяет.
              Снять ожидание могут только ceo/operator (updateStatus).
            */
            holdReason = `Скидка ${Number(discountPct.toFixed(2))}% выше порога ${Number(cfg.max)}% для полевых сотрудников`;
          }
        }

        /*
          Предел тарифа по заказам за месяц (пробный — 50). Считался и
          рисовался на странице биллинга, но при создании не проверялся
          нигде: пробная организация оформляла тысячи заказов (аудит
          20.09.2026). Отказ называет числа — как у товаров.
        */
        const limits = await monthlyOrderRoom(ctx.db, ctx.tenant.id, ctx.tenant.plan);
        if (!limits.allowed) {
          // Повтор уже созданного заказа — не новый заказ: он сам и занял последнее место.
          const known = input.idempotencyKey ? await OrderService.findByKey(ctx.db, ctx.tenant.id, input.idempotencyKey) : null;
          if (known) return known;
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `Достигнут предел тарифа по заказам за месяц (${limits.current} из ${limits.limit}). Перейдите на старший тариф.`,
          });
        }
        const created = await OrderService.create(ctx.db, ctx.tenant.id, agentId, {
          ...input,
          promisedDeliveryAt: input.promisedDeliveryAt ? new Date(input.promisedDeliveryAt) : null,
          holdReason,
          /*
            Просроченный долг магазина (настройка организации) держит заказ
            полевого сотрудника до решения офиса. Сам офис — тот, кто решает:
            его заказ не ждёт сам себя, как и со скидкой выше порога.
            Проверка — в службе, под замком строки магазина.
          */
          checkOverdueDebt: !["ceo", "operator"].includes(ctx.user.role),
          // Прайс-лист полевому — только магазина; офис выбирает любой.
          shopPriceListsOnly: !["ceo", "operator"].includes(ctx.user.role),
        });
        // Итоговая причина — от службы: к скидке могла добавиться просрочка.
        const heldFor = created.holdReason;

        // Офису — уведомление: заказ ждёт решения, и без него не поедет.
        if (heldFor && !created.idempotent) {
          const office = await ctx.db.select({ id: users.id }).from(users)
            .where(and(eq(users.tenantId, ctx.tenant.id), eq(users.status, "active"), sql`${users.role} IN ('ceo', 'operator')`));
          await NotificationService.createBulk(ctx.db, {
            tenantId: ctx.tenant.id,
            userIds: office.map(u => u.id),
            type: "order",
            title: { ru: `Заказ ${created.orderNumber} ждёт подтверждения`, uz: `Buyurtma ${created.orderNumber} tasdiqlashni kutmoqda` },
            message: {
              ru: `${ctx.user.name}: ${heldFor}. Подтвердите переводом в «новый» или отмените.`,
              uz: `${ctx.user.name}: ${holdReasonText(heldFor, "uz")}. «Yangi»ga o'tkazib tasdiqlang yoki bekor qiling.`,
            },
            link: `/orders/${created.id}`,
          });
        }

        // След оформления: создание заказа не попадало в журнал вовсе, а
        // именно здесь решается скидка. Повтор по ключу след не задваивает.
        if (!created.idempotent) {
          const { recordAudit } = await import("./services/audit-log");
          await recordAudit(ctx.db, {
            tenantId: ctx.tenant.id, actorId: ctx.user.id, actorName: ctx.user.name,
            action: "order.create", targetType: "order", targetId: created.id,
            meta: { orderNumber: created.orderNumber, shopId: input.shopId, agentId, discountPct, paymentMethod: input.paymentMethod ?? "cash", actorRole: ctx.user.role, ...(input.recordedAt ? { recordedAt: input.recordedAt } : {}) },
          });
        }
        return created;
      } catch (err) {
        const cause = err instanceof Error ? err.cause : undefined;
        console.error("[order.create FAILED]", {
          message: err instanceof Error ? err.message : String(err),
          code: err && typeof err === "object" && "code" in err ? (err as Record<string, unknown>).code : undefined,
          errno: err && typeof err === "object" && "errno" in err ? (err as Record<string, unknown>).errno : undefined,
          sqlMessage: err && typeof err === "object" && "sqlMessage" in err ? (err as Record<string, unknown>).sqlMessage : undefined,
          causeCode: cause && typeof cause === "object" && "code" in cause ? (cause as Record<string, unknown>).code : undefined,
          causeErrno: cause && typeof cause === "object" && "errno" in cause ? (cause as Record<string, unknown>).errno : undefined,
          causeSqlMessage: cause && typeof cause === "object" && "sqlMessage" in cause ? (cause as Record<string, unknown>).sqlMessage : undefined,
          causeMessage: cause instanceof Error ? cause.message : String(cause),
          input: { shopId: input.shopId, itemCount: input.items.length, paymentMethod: input.paymentMethod },
        });
        throw err;
      }
    }),

  /**
   * Черновик повтора: состав заказа или последнего заказа магазина по
   * текущим ценам и остатку основного склада, пропущенные товары по именам и
   * «в прошлый раз» — среднее по трём последним заказам.
   *
   * Процедура та же, что у create: повторить может тот, кто может оформить.
   * Сам заказ отсюда не создаётся — только через create со всеми проверками
   * (services/order-repeat.ts).
   */
  repeatDraft: fieldSalesQuery
    .input(z.object({
      orderId: z.number().int().positive().optional(),
      shopId:  z.number().int().positive().optional(),
    }).refine(v => (v.orderId == null) !== (v.shopId == null), "Укажите заказ или магазин — одно из двух"))
    .query(async ({ input, ctx }) => {
      return repeatDraft(ctx.db, ctx.tenant.id, input, { userId: ctx.user.id, userRole: ctx.user.role as string });
    }),

  /*
    Просрочка магазина — заранее, на шаге выбора магазина: агент узнаёт у
    прилавка, что заказ встанет на решение офиса, а не после отправки.
    Тот же расчёт, что при создании (services/overdue-hold.ts), только без
    замка. null — проверка у организации выключена или просрочки нет.
  */
  shopOverdue: fieldSalesQuery
    .input(z.object({ shopId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const hold = await overdueHold(ctx.db, ctx.tenant.id, input.shopId);
      return hold ? { amount: hold.amount, oldestDays: hold.oldestDays, graceDays: hold.graceDays } : null;
    }),

  cancel: fieldSalesQuery
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.cancel(ctx.db, ctx.tenant.id, input.id, {
        userId:   ctx.user.id,
        userRole: ctx.user.role as string,
      });
    }),

  // Смена статуса — самый частый денежный переход (доставка списывает склад
  // и считает долг): под той же настройкой, что правка состава.
  updateStatus: operatorQuery.use(can("orders.edit"))
    .input(z.object({ id: z.number().int().positive(), status: z.enum(["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"]) }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.updateStatus(ctx.db, ctx.tenant.id, input.id, input.status, { id: ctx.user.id, role: ctx.user.role });
    }),

  update: operatorQuery.use(can("orders.edit"))
    .input(z.object({
      id: z.number().int().positive(),
      notes: z.string().max(500).optional(),
      discount: discountPercent.optional(),
      paymentMethod: z.enum(["cash", "card", "transfer", "debt"]).optional(),
      /*
        null — «обещание снято», отсутствие поля — «не трогали». Свести их в
        одно нельзя: без различия убрать ошибочно поставленный срок нечем.
      */
      promisedDeliveryAt: z.string().datetime().nullable().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const { id, promisedDeliveryAt, ...rest } = input;
      return OrderService.update(ctx.db, ctx.tenant.id, id, {
        ...rest,
        ...(promisedDeliveryAt === undefined
          ? {}
          : { promisedDeliveryAt: promisedDeliveryAt === null ? null : new Date(promisedDeliveryAt) }),
      }, actorOf(ctx));
    }),

  /*
    ── Перенести обещанный срок ──────────────────────────────────────────────

    Обещание даёт агент, и переносит его тоже он: «привезём в пятницу» и
    «перенесли на понедельник» он слышит в одной и той же точке. Через
    order.update это было бы нельзя — та открыта только офису и заодно правит
    скидку с оплатой, то есть даёт куда больше, чем нужно.

    Границы те же, что у правки состава: свой заказ (assertOrderVisible) и
    пока он не закрыт. По доставленному, отменённому и возвращённому обещание
    менять нечего — срок уже наступил или отменился, и переписать его значило
    бы задним числом стереть срыв.
  */
  setPromisedDelivery: fieldSalesQuery
    .input(z.object({
      orderId: z.number().int().positive(),
      promisedDeliveryAt: z.string().datetime().nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      const actor = { id: ctx.user.id, role: ctx.user.role };
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, actor, "Менять срок");

      const [row] = await ctx.db.select({ status: orders.status }).from(orders)
        .where(and(eq(orders.id, input.orderId), eq(orders.tenantId, ctx.tenant.id), isNull(orders.deletedAt)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Заказ не найден" });
      if ((CLOSED_ORDER_STATUSES as readonly string[]).includes(row.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Заказ уже закрыт — обещанный срок по нему не меняют.",
        });
      }

      return OrderService.update(ctx.db, ctx.tenant.id, input.orderId, {
        promisedDeliveryAt: input.promisedDeliveryAt === null ? null : new Date(input.promisedDeliveryAt),
      }, actorOf(ctx));
    }),

  /*
    ── Состав заказа правит и АГЕНТ ──────────────────────────────────────────

    Просьба владельца: агент должен добавлять товары, убирать их и менять
    количество. Раньше здесь стоял operatorQuery, то есть директор с
    оператором, — а заказ оформляет агент, и стоя́ в магазине он же слышит
    «добавьте ещё две коробки, а вот это уберите». Единственным выходом был
    звонок в офис.

    Открыто не всем и не навсегда, и обе границы стоят ниже отдельными
    проверками:

      • assertOrderVisible — СВОЙ заказ. Без неё агент, подставив чужой номер,
        переписывал бы состав чужой продажи;
      • assertItemsEditableBy — пока заказ НЕ УЕХАЛ. У курьера в машине
        конкретный набор коробок, а по доставленному уже посчитан долг
        магазина.

    can("orders.edit") остаётся: он ограничивает ОПЕРАТОРА по настройке
    директора и никого больше не трогает.
  */
  updateItems: fieldSalesQuery.use(can("orders.edit"))
    .input(z.object({
      id: z.number().int().positive(),
      items: z.array(z.object({
        // Existing line: pass itemId. New line: pass productId instead.
        itemId: z.number().int().positive().optional(),
        productId: z.number().int().positive().optional(),
        quantity: z.number().min(0),
        unitPrice: z.union([z.number(), z.string()]).transform(String).optional(),
      }).refine(i => i.itemId !== undefined || i.productId !== undefined, "Нужен itemId или productId"))
        .min(1),
    }))
    .mutation(async ({ input, ctx }) => {
      const actor = { id: ctx.user.id, role: ctx.user.role };
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.id, actor, "Менять состав");
      await assertItemsEditableBy(ctx.db, ctx.tenant.id, input.id, actor);
      /*
        Цену назначает сервер, а не поле (аудит 20.09.2026, критично):
        unitPrice с клиента записывался как есть любой ролью — агент правил
        свой заказ 1 000 000 → 10, минуя порог скидки и кредитный лимит.
        Полевые роли меняют только количество: существующая строка держит
        свою цену, новая берёт цену магазина (прайс-лист) или карточки.
        Офис (руководитель, оператор) цену задаёт — как на бумаге.
      */
      const office = ctx.user.role === "ceo" || ctx.user.role === "operator";
      const items = office ? input.items : input.items.map(({ unitPrice: _fromField, ...rest }) => rest);
      return OrderService.updateItems(ctx.db, ctx.tenant.id, input.id, { items }, actorOf(ctx));
    }),

  delete: operatorQuery.use(can("orders.delete"))
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.delete(ctx.db, ctx.tenant.id, input.id, actorOf(ctx));
    }),

  restore: operatorQuery.use(can("orders.delete"))
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.restore(ctx.db, ctx.tenant.id, input.id, actorOf(ctx));
    }),

  // ── Batch Print Invoices ────────────────────────────────────────────────────
  batchPrintInvoices: operatorQuery
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1).max(50),
      format: z.enum(["a4", "a5", "thermal"]).default("a4"),
      options: z.object({
        includeQrCode: z.boolean().default(true),
        includeBarcodes: z.boolean().default(false),
        includeCostPrice: z.boolean().default(false),
        includeSignature: z.boolean().default(true),
        includeNotes: z.boolean().default(true),
        pageBreakPerOrder: z.boolean().default(true),
        sortBy: z.enum(["orderNumber", "shop", "agentRoute"]).default("orderNumber"),
        // `prefault`, not `default`: zod 4's `default` hands the literal `{}`
        // straight back without running the schema, so an omitted `options`
        // arrived with every flag undefined instead of the defaults above.
      }).prefault({}),
    }))
    .mutation(async ({ input, ctx }) => {
      const result = await OrderService.batchGetOrdersForPrint(ctx.db, ctx.tenant.id, input.orderIds);
      // Mark invoices as printed
      await OrderService.markInvoicesPrinted(ctx.db, ctx.tenant.id, input.orderIds);
      // Audit log
      try {
        const { recordAudit } = await import("./services/audit-log");
        await recordAudit(ctx.db, {
          tenantId: ctx.tenant.id, actorId: ctx.user.id,
          action: "order.invoices_printed", targetType: "order",
          meta: { orderIds: input.orderIds, count: result.length },
        });
      } catch { /* non-blocking */ }
      return { orders: result, format: input.format, options: input.options };
    }),

  // ── Bulk Status Update ──────────────────────────────────────────────────────
  bulkUpdateStatus: operatorQuery.use(can("orders.edit"))
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1).max(100),
      status: z.enum(["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"]),
      comment: z.string().max(500).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.bulkUpdateStatus(
        ctx.db, ctx.tenant.id, input.orderIds, input.status,
        actorOf(ctx), langOf(ctx), input.comment,
      );
    }),

  // ── Bulk Complete + Full Payment ────────────────────────────────────────────
  bulkCompleteWithPayment: operatorQuery.use(can("payments.accept"))
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1).max(100),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.bulkCompleteWithPayment(ctx.db, ctx.tenant.id, { id: ctx.user.id, role: ctx.user.role }, input.orderIds, langOf(ctx));
    }),

  // ── Позиции нескольких заказов: для окна массового завершения ──────────────
  getManyForCompletion: fieldSalesQuery
    .input(z.object({ orderIds: z.array(z.number().int().positive()).min(1).max(50) }))
    .query(async ({ input, ctx }) => {
      return OrderService.getManyForCompletion(ctx.db, ctx.tenant.id, input.orderIds,
        { userId: ctx.user.id, userRole: ctx.user.role });
    }),

  // ── Массовое завершение: у каждого заказа своя оплата и свой возврат ───────
  bulkCompleteDetailed: operatorQuery.use(can("payments.accept"))
    .input(z.object({
      entries: z.array(z.object({
        orderId: z.number().int().positive(),
        deliveredItems: z.array(z.object({
          itemId: z.number().int().positive(),
          deliveredQuantity: z.number().min(0),
          returnReason: z.string().max(100).optional(),
        })).min(1),
        paidAmount: z.string().refine(v => Number.isFinite(Number(v)) && Number(v) >= 0, "Сумма не может быть отрицательной"),
        paymentMethod: z.enum(["cash", "card", "transfer"]).default("cash"),
        notes: z.string().max(500).optional(),
      })).min(1).max(50),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.bulkCompleteDetailed(ctx.db, ctx.tenant.id,
        { id: ctx.user.id, role: ctx.user.role }, input.entries, langOf(ctx));
    }),

  // ── Bulk Assign Agent ───────────────────────────────────────────────────────
  bulkAssignAgent: operatorQuery
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1).max(500),
      agentId: z.number().int().positive(),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.bulkAssignAgent(ctx.db, ctx.tenant.id, input.orderIds, input.agentId, actorOf(ctx));
    }),

  bulkAssignCourier: operatorQuery
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1).max(500),
      courierId: z.number().int().positive(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      /*
        Те же две проверки, что у одиночного назначения (courier-router,
        assignCourier), и по тем же причинам.

        Здесь не было ни одной. Роль не проверялась — «курьером» назначался
        любой сотрудник организации, включая агента и директора. Статус и
        удаление не проверялись тоже, а UPDATE шёл по списку номеров как есть:
        доставленный, отменённый и даже удалённый заказ получал
        delivery_status='assigned' и курьера — то есть возвращался в работу
        и всплывал у курьера в списке. Дальше курьер жал «Доставлено» на
        заказе, чей резерв давно снят.

        Отбор по статусу стоит в самом UPDATE, а не отдельной выборкой перед
        ним: между чтением и записью заказ может успеть закрыться, и тогда
        проверка была бы украшением.
      */
      const [courier] = await db.select({ id: users.id }).from(users)
        .where(and(
          eq(users.id, input.courierId),
          eq(users.tenantId, ctx.tenant.id),
          eq(users.role, "courier"),
        )).limit(1);
      if (!courier) throw new Error("Курьер не найден");

      const before = await ordersBeforeRun(db, ctx.tenant.id, input.orderIds);
      const [result] = await db.update(orders)
        .set({ courierId: input.courierId, deliveryStatus: "assigned" })
        .where(and(
          eq(orders.tenantId, ctx.tenant.id),
          inArray(orders.id, input.orderIds),
          inArray(orders.status, OPEN_ORDER_STATUSES),
          isNull(orders.deletedAt),
        ));

      /*
        Возвращается число ИЗМЕНЁННЫХ заказов, а не запрошенных. Раньше
        отвечало `input.orderIds.length` — то есть «обновлено 20» даже когда
        не обновилось ни одного, и оператор уходил в уверенности, что развёз
        назначен.
      */
      const updated = (result as { affectedRows?: number }).affectedRows ?? 0;
      if (updated > 0) await tellRun(db, ctx.tenant.id, input.courierId, before);
      return { updated, skipped: input.orderIds.length - updated };
    }),

  // ── Loading Lists ──────────────────────────────────────────────────────────
  createLoadingList: operatorQuery
    .input(z.object({
      orderIds: z.array(z.number().int().positive()).min(1),
      format: z.enum(["aggregated", "byRoute"]).default("aggregated"),
      warehouseId: z.number().int().positive().optional(),
      options: z.object({
        includeBarcodes: z.boolean().default(true),
        includeWeight: z.boolean().default(true),
        includeTotalWeight: z.boolean().default(true),
        includeRouteMap: z.boolean().default(false),
      }).prefault({}),
    }))
    .mutation(async ({ input, ctx }) => {
      return LoadingListService.createLoadingList(ctx.db, ctx.tenant.id, ctx.user.id, input);
    }),

  loadingListLines: operatorQuery
    .input(z.object({ listId: z.number().int().positive() }))
    .query(({ input, ctx }) => LoadingListService.pickingLines(ctx.db, ctx.tenant.id, input.listId)),

  /** Лист для повторной печати — из «Погрузочных листов», а не только из окна создания. */
  loadingListPrintData: operatorQuery
    .input(z.object({ listId: z.number().int().positive() }))
    .query(({ input, ctx }) => LoadingListService.getForPrint(ctx.db, ctx.tenant.id, input.listId)),

  confirmPicking: operatorQuery
    .input(z.object({
      listId: z.number().int().positive(),
      lines: z.array(z.object({
        productId: z.number().int().positive(),
        pickedQty: z.string().regex(/^\d+(\.\d{1,2})?$/, "Количество — число с двумя знаками после точки"),
      })).max(500),
    }))
    .mutation(({ input, ctx }) => LoadingListService.confirmPicking(ctx.db, ctx.tenant.id, ctx.user.id, input.listId, input.lines)),

  listLoadingLists: operatorQuery
    .input(z.object({
      page: z.number().int().min(1).default(1),
      pageSize: z.number().int().min(1).max(100).default(25),
      status: z.string().optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      return LoadingListService.listLoadingLists(ctx.db, ctx.tenant.id, input ?? {});
    }),

  /**
   * Отдать рейс курьеру.
   *
   * Погрузочный лист — это и есть рейс: заказы, собранные вместе, чтобы их
   * отвёз один человек. Курьера при этом назначали не на лист, а на каждый
   * заказ по отдельности; собрать лист из двадцати заказов и потом двадцать
   * раз указать одного и того же курьера — работа ни для кого.
   */
  assignCourierToList: operatorQuery
    .input(z.object({
      listId: z.number().int().positive(),
      courierId: z.number().int().positive(),
    }))
    .mutation(async ({ input, ctx }) => {
      return LoadingListService.assignCourierToList(ctx.db, ctx.tenant.id, input.listId, input.courierId);
    }),

  updateLoadingListStatus: operatorQuery
    .input(z.object({
      listId: z.number().int().positive(),
      status: z.string(),
    }))
    .mutation(async ({ input, ctx }) => {
      return LoadingListService.updateLoadingListStatus(ctx.db, ctx.tenant.id, input.listId, input.status);
    }),

  /**
   * Удалить лист, собранный по ошибке.
   *
   * Пока лист не отгружен, он держит свои заказы. Выйти из этого можно было
   * только доведя лист до «доставлен» — то есть записав доставку, которой не
   * было. Удаление честнее.
   */
  deleteLoadingList: operatorQuery
    .input(z.object({ listId: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      return LoadingListService.deleteLoadingList(ctx.db, ctx.tenant.id, input.listId);
    }),

  // ── Saved Filters ──────────────────────────────────────────────────────────
  saveFilter: fieldSalesQuery
    .input(z.object({
      name: z.string().min(1).max(100),
      config: z.record(z.string(), z.unknown()),
      isDefault: z.boolean().default(false),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      // If setting as default, unset other defaults for this user
      if (input.isDefault) {
        await db.update(savedFilters)
          .set({ isDefault: false })
          .where(and(eq(savedFilters.userId, ctx.user.id), eq(savedFilters.tenantId, ctx.tenant.id)));
      }
      const [result] = await db.insert(savedFilters).values({
        tenantId: ctx.tenant.id,
        userId: ctx.user.id,
        name: sanitizeString(input.name),
        filterConfig: input.config,
        isDefault: input.isDefault,
      });
      return { id: Number(result.insertId) };
    }),

  listFilters: fieldSalesQuery.query(async ({ ctx }) => {
    const db = getDb();
    return db.select({
      id: savedFilters.id,
      name: savedFilters.name,
      filterConfig: savedFilters.filterConfig,
      isDefault: savedFilters.isDefault,
      createdAt: savedFilters.createdAt,
    }).from(savedFilters)
      .where(and(eq(savedFilters.userId, ctx.user.id), eq(savedFilters.tenantId, ctx.tenant.id)))
      .orderBy(desc(savedFilters.createdAt));
  }),

  deleteFilter: fieldSalesQuery
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await db.delete(savedFilters)
        .where(and(eq(savedFilters.id, input.id), eq(savedFilters.userId, ctx.user.id)));
      return { success: true };
    }),

  // ── Order Comments ─────────────────────────────────────────────────────────
  addComment: fieldSalesQuery
    .input(z.object({
      orderId: z.number().int().positive(),
      content: z.string().min(1).max(2000),
      parentId: z.number().int().positive().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      // И писать в чужой заказ тоже.
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, { id: ctx.user.id, role: ctx.user.role }, "Комментировать");
      const db = getDb();
      const [result] = await db.insert(orderComments).values({
        tenantId: ctx.tenant.id,
        orderId: input.orderId,
        userId: ctx.user.id,
        content: sanitizeString(input.content),
        parentId: input.parentId ?? null,
      });
      return { id: Number(result.insertId) };
    }),

  listComments: fieldSalesQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      // Переписка по заказу — часть заказа: чужую читать нечего.
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, { id: ctx.user.id, role: ctx.user.role });
      const db = getDb();
      const comments = await db.select({
        id: orderComments.id,
        orderId: orderComments.orderId,
        userId: orderComments.userId,
        content: orderComments.content,
        parentId: orderComments.parentId,
        createdAt: orderComments.createdAt,
        userName: users.name,
        userAvatar: users.avatar,
      }).from(orderComments)
        .leftJoin(users, and(eq(orderComments.userId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(eq(orderComments.orderId, input.orderId), eq(orderComments.tenantId, ctx.tenant.id)))
        .orderBy(orderComments.createdAt);

      // Build threaded structure
      const byId = new Map(comments.map(c => [c.id, { ...c, replies: [] as typeof comments }]));
      const roots: typeof comments = [];
      for (const c of comments) {
        const node = byId.get(c.id)!;
        if (c.parentId && byId.has(c.parentId)) {
          byId.get(c.parentId)!.replies.push(node);
        } else {
          roots.push(node);
        }
      }
      return roots;
    }),

  // ── Partial Payment ────────────────────────────────────────────────────────
  /*
    Право «Принимать оплату» — на всех трёх денежных ручках, а не только на
    shop.addPayment и order.close: аудит 20.09.2026 — оператор с выключенной
    настройкой записывал платёж через окно завершения и «Мои долги».
    Отметка доставки без денег — правка состава (orders.edit). can()
    ограничивает только оператора; полевые роли — свои границы внутри.
  */
  recordPartialPayment: fieldSalesQuery.use(can("payments.accept"))
    .input(z.object({
      orderId: z.number().int().positive(),
      paidAmount: z.string().refine(v => Number(v) > 0, "Сумма должна быть положительной"),
      method: z.enum(["cash", "card", "transfer"]),
      debtDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД").optional(),
      notes: z.string().max(500).optional(),
      idempotencyKey: z.string().min(8).max(100).optional(),
      recordedAt: recordedAtInput,
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.recordPartialPayment(ctx.db, ctx.tenant.id, { id: ctx.user.id, role: ctx.user.role }, input);
    }),

  // ── Partial Delivery ───────────────────────────────────────────────────────
  recordPartialDelivery: fieldSalesQuery.use(can("orders.edit"))
    .input(z.object({
      orderId: z.number().int().positive(),
      items: z.array(z.object({
        itemId: z.number().int().positive(),
        deliveredQuantity: z.number().min(0),
        returnReason: z.string().max(100).optional(),
      })).min(1),
      photos: z.array(z.string()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.recordPartialDelivery(ctx.db, ctx.tenant.id, { id: ctx.user.id, role: ctx.user.role }, input);
    }),

  // ── Combined Delivery + Payment ────────────────────────────────────────────
  recordDeliveryAndPayment: fieldSalesQuery.use(can("payments.accept"))
    .input(z.object({
      orderId: z.number().int().positive(),
      deliveredItems: z.array(z.object({
        itemId: z.number().int().positive(),
        deliveredQuantity: z.number().min(0),
        returnReason: z.string().max(100).optional(),
      })).min(1),
      payment: z.object({
        paidAmount: z.string().refine(v => Number(v) >= 0, "Сумма не может быть отрицательной"),
        method: z.enum(["cash", "card", "transfer"]),
        debtDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата в формате ГГГГ-ММ-ДД").optional(),
        notes: z.string().max(500).optional(),
        idempotencyKey: z.string().min(8).max(100).optional(),
      }),
      photos: z.array(z.string()).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return OrderService.recordDeliveryAndPayment(ctx.db, ctx.tenant.id, { id: ctx.user.id, role: ctx.user.role }, input);
    }),

  // ── Get Adjustments ────────────────────────────────────────────────────────
  getAdjustments: fieldSalesQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      // Правки состава — часть карточки заказа, и видны они тем же, кому
      // видна сама карточка.
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, { id: ctx.user.id, role: ctx.user.role });
      return OrderService.getAdjustments(ctx.db, ctx.tenant.id, input.orderId);
    }),

  // ── Расчёт по заказу ──────────────────────────────────────────────────────
  // Деньги по заказу — тем же, кому видна карточка.
  money: orderReaderQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, { id: ctx.user.id, role: ctx.user.role });
      return OrderCloseService.money(getDb(), ctx.tenant.id, input.orderId);
    }),
  // Мои наличные на руках — телефону курьера и агента: сколько сдать офису.
  myCash: orderReaderQuery.query(({ ctx }) => OrderCloseService.mine(getDb(), ctx.tenant.id, ctx.user.id)),
  // Закрыть расчёт — офис, тем же правом, что приём денег.
  close: operatorQuery.use(can("payments.accept"))
    .input(z.object({
      orderId: z.number().int().positive(),
      cashReceived: z.number().min(0).max(1e12),
      extra: z.array(z.object({ method: z.enum(["cash", "card", "transfer"]), amount: z.number().min(0).max(1e12) })).max(5).optional(),
      acceptDebt: z.boolean().optional(),
      debtDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      note: z.string().max(300).optional(),
    }))
    .mutation(({ input, ctx }) => OrderCloseService.close(getDb(), ctx.tenant.id, { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role }, input)),
  // Излишек по уже рассчитанному заказу — тем же правом, что «Закрыть расчёт».
  acceptExcess: operatorQuery.use(can("payments.accept"))
    .input(z.object({ orderId: z.number().int().positive() }))
    .mutation(({ input, ctx }) => OrderCloseService.acceptExcess(getDb(), ctx.tenant.id, { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role }, input.orderId)),
  /*
    Вечерняя сдача курьера пачкой (services/order-close-batch.ts): итог до
    нажатия и «Принять по заявленному». Право — то же, что у одиночного
    «Закрыть расчёт»: офис, и у оператора — «Принимать оплату». Пятьдесят за
    раз — предел панели выбранных заказов.
  */
  claimPlan: operatorQuery.use(can("payments.accept"))
    .input(z.object({ orderIds: z.array(z.number().int().positive()).min(1).max(50) }))
    .query(({ input, ctx }) => planClaimed(getDb(), ctx.tenant.id, input.orderIds)),
  acceptClaimed: operatorQuery.use(can("payments.accept"))
    .input(z.object({
      items: z.array(z.object({ orderId: z.number().int().positive(), claimed: z.number().positive().max(1e12) })).min(1).max(50),
    }))
    .mutation(({ input, ctx }) => acceptClaimed(getDb(), ctx.tenant.id, { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role }, input.items)),
  // Безнал «пришло на счёт» — по строкам платежей из карточки заказа.
  confirmBank: operatorQuery.use(can("payments.accept"))
    .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200), bankRef: z.string().max(64).optional() }))
    .mutation(({ input, ctx }) => NonCashService.confirm(getDb(), ctx.tenant.id, { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role }, { ids: input.ids, bankRef: input.bankRef ? sanitizeString(input.bankRef) : null })),

  // ── Get Order Payments ─────────────────────────────────────────────────────
  getOrderPayments: fieldSalesQuery
    .input(z.object({ orderId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      // Платежи по чужому заказу — это деньги чужого магазина.
      await assertOrderVisible(ctx.db, ctx.tenant.id, input.orderId, { id: ctx.user.id, role: ctx.user.role });
      return OrderService.getOrderPayments(ctx.db, ctx.tenant.id, input.orderId);
    }),
});
