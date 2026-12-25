import { z } from "zod";
import { isSafePhotoValue, PHOTO_VALUE_ERROR } from "./lib/photo-value";
import { TRPCError } from "@trpc/server";
import { createRouter, fieldSalesQuery, merchVisitQuery, pointsQuery, supervisorQuery, reportsQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { dailyPlans, shops, users, agentTerritories, territories } from "@db/schema";
import { eq, and, sql, inArray, type SQL } from "drizzle-orm";
import { sanitizeString } from "./lib/sanitize";
import { shopMatches } from "./lib/order-search";
import { likeTerm, PHONE_TAIL } from "./lib/search-text";
import { cache, withTenantDataCache, CacheTTL } from "./lib/cache";
import { verifyVisit } from "./services/anti-fraud";
import { agentDebts } from "./services/agent-debts";
import { teamStanding } from "./services/team-standing";
import { auditActor, recordAudit } from "./services/audit-log";
import { createVisitPlans, type Assigned } from "./services/visit-planning";
import { movePlans, removePlans, requireVisitor, tellAssigned, visitorsOf } from "./services/visit-changes";
import { latestPoints, MAX_POINTS, pointInput, savePoints, sentAtInput, trailOf } from "./services/agent-points";
import { haversineKm } from "./lib/geo";
import { onDate } from "./lib/date-range";
import { photoRef } from "./lib/photo-url";
import { assertWholePoint, latitudeField, longitudeField } from "./lib/coords";
import { shopName, shopTexts } from "./lib/shop-fields";
import { isDuplicateEntry } from "./lib/db-errors";
import { affectedRows } from "./lib/db-rows";
import { recordedAtInput, eventTime } from "./lib/event-time";
import { NO_ORDER_REASONS } from "@contracts/no-order-reason";
import { visitHasOrderSql, noOrderFields } from "./services/no-order-visits";
import { businessToday } from "@contracts/business-time";


/** День визита — строкой «ГГГГ-ММ-ДД», какой его видит человек: в plan_date времени нет. */
const planDayInput = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "День задаётся как ГГГГ-ММ-ДД");

/**
 * Проверить, что территории из запроса принадлежат этой организации.
 *
 * territories общая для всей платформы, а territoryId приходит от клиента и
 * записывался как есть. Супервайзер организации A звал setWorkZones с
 * диапазоном идентификаторов — строки ложились с его tenant_id и чужими
 * territory_id, — а затем listWorkZones (или сам агент через myWorkZones)
 * возвращал name и color этих территорий: перебором выгружалась структура
 * районов и названия филиалов всех клиентов платформы. Тем же путём чужой
 * territoryId попадал в магазин через createShop и updateMyShop и всплывал
 * названием чужой компании в строке заказа.
 *
 * Одним запросом на весь список, а не по запросу на территорию: в рабочие зоны
 * приходят десятки идентификаторов, и цикл с отдельным SELECT сделал бы защиту
 * самой медленной частью операции — то есть первым кандидатом на удаление при
 * жалобе на скорость.
 *
 * Это половина защиты. Вторая — условие по организации в соединениях на чтении:
 * в базе уже лежат ссылки, записанные до этой правки. Идентификаторов чужих
 * территорий в тексте ошибки нет: иначе сообщение само стало бы каналом утечки.
 */
async function assertTenantOwnsTerritories(
  db: ReturnType<typeof getDb>,
  tenantId: number,
  territoryIds: number[],
): Promise<void> {
  const unique = [...new Set(territoryIds)];
  if (unique.length === 0) return;

  const found = await db.select({ id: territories.id }).from(territories)
    .where(and(inArray(territories.id, unique), eq(territories.tenantId, tenantId)));

  if (found.length !== unique.length) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: unique.length === 1
        ? "Территория не найдена в вашей организации"
        : "Часть территорий не найдена в вашей организации",
    });
  }
}

/**
 * Проверить, что сотрудник из запроса принадлежит этой организации.
 *
 * Тот же изъян, что и с территориями: agentId приходит от клиента, users общая
 * для платформы. Без проверки рабочие зоны навешивались на чужого сотрудника —
 * и он же оказывался в выдаче listWorkZones этой организации.
 */
async function assertTenantOwnsUser(
  db: ReturnType<typeof getDb>,
  tenantId: number,
  userId: number,
): Promise<void> {
  const [row] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.id, userId), eq(users.tenantId, tenantId)))
    .limit(1);
  if (!row) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Сотрудник не найден в вашей организации" });
  }
}

/**
 * Справочник магазинов для пикеров: поиск и окно на сервере.
 *
 * Раньше и availableShops, и listAllShops отдавали ВСЕ активные магазины
 * организации — у крупного клиента это около трёх тысяч строк — без окна и без
 * кэша. Агент открывал экран создания заказа в поле, на медленном канале ждал
 * десятки секунд, и после каждой правки любого магазина react-query сбрасывал
 * ключ и всё повторялось; несколько агентов одновременно давали один и тот же
 * полный запрос снова и снова.
 *
 * Поля необязательные, потому что оба маршрута зовёт мобильное приложение без
 * аргументов: подпись сохранена, ответ по-прежнему массив.
 *
 * Умолчания limit нет намеренно. Молча обрезанный справочник в пикере заказа —
 * это магазин, для которого агент физически не может оформить заказ, и такую
 * поломку в поле не с чем связать. Клиент сужает выборку через search, а
 * повторные запросы снимает кэш ниже.
 */
const shopDirectoryInput = z.object({
  search: z.string().max(255).optional(),
  limit: z.number().int().min(1).max(5000).optional(),
  offset: z.number().int().min(0).optional(),
}).optional();

type ShopDirectoryInput = z.infer<typeof shopDirectoryInput>;

/**
 * Одна выборка активных магазинов на два маршрута.
 *
 * Ключ кэша начинается с `shops:<tenantId>` не случайно: shop-router и
 * import-router уже сбрасывают весь этот префикс после любой правки магазина,
 * поэтому справочник инвалидируется вместе с постраничным списком, и заводить
 * второй, забываемый механизм не пришлось.
 */
async function listActiveShops(tenantId: number, input: ShopDirectoryInput) {
  const search = input?.search?.trim();
  const cacheKey = `shops:${tenantId}:directory:${search ?? ""}:${input?.limit ?? ""}:${input?.offset ?? ""}`;

  return withTenantDataCache(tenantId, cacheKey, CacheTTL.shops, async () => {
    const conditions = [eq(shops.tenantId, tenantId), eq(shops.status, "active")];
    if (search) {
      const pattern = likeTerm(search);
      // Район и город — потому что по ним искали пикеры веба, пока фильтровали
      // загруженный список у себя («Поиск магазина по названию, владельцу, району…»).
      conditions.push(sql`(${shopMatches(search, shops, PHONE_TAIL)} OR ${shops.district} LIKE ${pattern} OR ${shops.city} LIKE ${pattern})`);
    }

    const query = getDb().select({
      id: shops.id, name: shops.name, ownerName: shops.ownerName,
      phone: shops.phone, address: shops.address, city: shops.city,
      district: shops.district, status: shops.status,
      photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt),
      debt: shops.debt, gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
      // Кто ведёт магазин: оформляя заказ за агента, директор видит, чей он.
      agentId: shops.agentId,
    })
      .from(shops)
      .where(and(...conditions))
      // Порядок задан явно: без него limit/offset выбирали бы каждый раз
      // случайное подмножество, и вторая страница могла повторить первую.
      .orderBy(shops.name);

    if (input?.limit !== undefined) return query.limit(input.limit).offset(input.offset ?? 0);
    return query;
  });
}

/** Роли, которым положено видеть планы всей команды, а не только свои. */
const PLAN_SUPERVISORS = ["ceo", "supervisor", "superadmin"];

/**
 * Чьи планы визитов показывать.
 *
 * Здесь стояло:
 *
 *     const agentId = input?.agentId ?? (isPrivileged ? undefined : ctx.user.id);
 *
 * Оператор `??` подставляет своё значение только когда agentId НЕ прислан.
 * Прислали — берётся присланное, кем бы ни был спрашивающий. То есть агент,
 * мерчандайзер или курьер, подставив чужой agentId, получал его план визитов
 * целиком: названия магазинов, адреса, города и поле shops.debt — сумму долга
 * торговой точки. Идентификаторы идут по порядку, так что за десяток запросов
 * выгружалась коммерческая карта всей компании.
 *
 * Отказ, а не тихая подмена на свой идентификатор. Подмена скрыла бы попытку:
 * запросивший чужие планы получил бы свои и не понял, что произошло, — а в
 * журнале не осталось бы и следа. FORBIDDEN называет вещи своими именами.
 *
 * Тот же вопрос двумя десятками строк ниже (updatePlanStatus, saveVisitPhoto)
 * решён верно — через `if (!isPrivileged) conditions.push(...)`. Значит здесь
 * был недосмотр, а не замысел.
 */
function resolvePlanAgentFilter(
  ctx: { user: { id: number; role: string } },
  requestedAgentId: number | undefined,
): number | undefined {
  if (PLAN_SUPERVISORS.includes(ctx.user.role)) {
    return requestedAgentId; // undefined — значит вся команда
  }
  if (requestedAgentId !== undefined && requestedAgentId !== ctx.user.id) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Можно смотреть только свои планы визитов.",
    });
  }
  return ctx.user.id;
}

/** Кому можно переносить магазины: территории в вебе ведут они же. */
const OFFICE = ["ceo", "operator", "supervisor"];

/** План по условиям доступа — или NOT_FOUND. Общая дверь для отметки визита. */
async function requirePlan(conditions: SQL[]) {
  const [plan] = await getDb()
    .select({ id: dailyPlans.id })
    .from(dailyPlans).where(and(...conditions)).limit(1);
  if (!plan) {
    throw new TRPCError({ code: "NOT_FOUND", message: "План не найден или назначен другому сотруднику" });
  }
}

/**
 * Отказать в отметке, если место на телефоне подменено.
 *
 * Стоял только на пути с фотоотчётом: та же отметка кнопкой «Без фото»
 * проходила, и запрет обходился одним нажатием. Порог — 70: подмена координат
 * и ещё что-то (далеко от магазина, третий визит за день). Плохим сигналом
 * его не набрать — см. services/anti-fraud.
 */
async function refuseFakeVisit(db: ReturnType<typeof getDb>, planId: number, tenantId: number, photoUrl?: string) {
  const check = await verifyVisit(db, planId, tenantId, undefined, photoUrl);
  if (check.fraudScore < 70) return;
  throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Визит заблокирован системой фрод-мониторинга: ${check.reasons.join("; ")}` });
}

/*
  Причина «без заказа» во входе отметки визита — необязательна.

  Мобилка старой версии полей не знает и продолжает отмечать визиты как
  раньше; экраны агента (веб и PWA) без причины визит без заказа не закроют
  сами. Не прислано (undefined) — столбцы не трогаются: повтор отметки из
  офлайн-очереди старой мобилки не стирает причину, записанную с веба.
*/
const noOrderInput = {
  noOrderReason: z.enum(NO_ORDER_REASONS).nullish(),
  noOrderNote: z.string().max(1000).nullish(),
};

/**
 * Что записать в столбцы причины при отметке. Визит, у которого заказ уже
 * есть, причины не получает: «посещён с заказом» и «без заказа, потому что…»
 * одновременно не бывает (правило заказа — services/no-order-visits.ts).
 */
async function noOrderPatch(
  planId: number, status: string,
  input: { noOrderReason?: (typeof NO_ORDER_REASONS)[number] | null; noOrderNote?: string | null },
): Promise<{ noOrderReason?: (typeof NO_ORDER_REASONS)[number] | null; noOrderNote?: string | null }> {
  if (status !== "visited") return { noOrderReason: null, noOrderNote: null };
  if (input.noOrderReason === undefined) return {};
  const fields = noOrderFields(status, input.noOrderReason, input.noOrderNote);
  if (!fields.noOrderReason) return fields;
  const [row] = await getDb().select({ hasOrder: sql<number>`${visitHasOrderSql("daily_plans")}` })
    .from(dailyPlans).where(eq(dailyPlans.id, planId)).limit(1);
  return Number(row?.hasOrder) === 1 ? { noOrderReason: null, noOrderNote: null } : fields;
}

export const agentRouter = createRouter({
  /*
    Лёгкий список агентов для выпадающих списков: имя и номер, больше ничего.

    Полный user.list — ceo-only, и это правильно: там почта, роли и статусы.
    Но фильтр «по агенту» на «Отчётах» звал именно его, а страницу открывают
    ещё оператор, супервайзер и мерчендайзер — у всех троих список приходил
    отказом, то есть фильтр молча оставался пустым.

    Отсюда reportsQuery: ровно те роли, которым открыт экран отчётов.
  */
  listAgents: reportsQuery.query(async ({ ctx }) => {
    return getDb().select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, ctx.tenant.id), eq(users.role, "agent"), eq(users.status, "active")))
      .limit(500);
  }),

  /** All agents with their assigned territories in one query */
  listAgentsWithZones: supervisorQuery.query(async ({ ctx }) => {
    const db = getDb();
    const agents = await db.select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, ctx.tenant.id), eq(users.role, "agent"), eq(users.status, "active")))
      .limit(500);

    if (agents.length === 0) return [];

    const rows = await db.select({
      agentId:     agentTerritories.agentId,
      territoryId: territories.id,
      name:        territories.name,
      color:       territories.color,
    })
      .from(agentTerritories)
      .innerJoin(territories, eq(agentTerritories.territoryId, territories.id))
      .where(eq(agentTerritories.tenantId, ctx.tenant.id));

    const zoneMap = new Map<number, { id: number; name: string; color: string | null }[]>();
    for (const r of rows) {
      const list = zoneMap.get(r.agentId) ?? [];
      list.push({ id: r.territoryId, name: r.name, color: r.color });
      zoneMap.set(r.agentId, list);
    }

    return agents.map((a) => ({
      ...a,
      zones: zoneMap.get(a.id) ?? [],
    }));
  }),

  // Same reasoning as listAgents — supervisor only needs name+city for the
  // shop picker, not the full shop.list (operator-only) response.
  listShopsForPlan: supervisorQuery.query(async ({ ctx }) => {
    return getDb().select({
      id: shops.id, name: shops.name, city: shops.city,
      // Телефон собирает магазины по территориям, как сайт. Без них он делил их
      // по городу: вся сеть одной кучей, и район назначить было нечем. Адрес —
      // отличить два «Анжира» на соседних улицах.
      district: shops.district, address: shops.address, territoryName: territories.name,
    })
      .from(shops)
      .leftJoin(territories, and(eq(territories.id, shops.territoryId), eq(territories.tenantId, ctx.tenant.id)))
      .where(and(eq(shops.tenantId, ctx.tenant.id), eq(shops.status, "active")));
  }),

  // Supervisor: full shop list for the Shops tab (same fields as agent.myShops)
  listAllShops: supervisorQuery
    .input(shopDirectoryInput)
    .query(async ({ input, ctx }) => {
      return listActiveShops(ctx.tenant.id, input);
    }),

  // Agent: list shops assigned to this agent
  /*
    Все действующие магазины арендатора, а не только закреплённые за агентом.

    Здесь стояло ещё и `shops.agentId = ctx.user.id`. Закрепление магазинов —
    дело необязательное: у большинства арендаторов его просто не делали, и
    агент открывал «Магазины» на пустом экране, при том что магазины в
    организации есть и он их обслуживает. Заказ на такой магазин оформить
    можно (выбор в мастере идёт через availableShops — там фильтра по агенту
    нет и не было), а найти его в своём разделе — нельзя.

    Закрепление не пропало: agentId возвращается, и страница ставит свои
    магазины первыми. Кто за кого отвечает — по-прежнему видно, просто это
    больше не условие видимости.

    Из кэша — тем же путём, что справочник выше (withTenantDataCache). Ответ
    один на всю организацию (закрепление приходит полем, отбора по агенту
    нет), а зовут его на каждый заход в «Магазины» и мобилка, и PWA: у клиента
    с тремя тысячами точек это полный проход по shops на каждое открытие
    экрана каждым агентом. Свежесть держат два сброса: номер данных
    организации в ключе поднимают заказ, оплата, возврат и закрытие расчёта
    (invalidateReports — долг в карточке), а префикс `shops:<tenantId>`
    сбрасывают правка, создание и импорт магазинов.
  */
  myShops: fieldSalesQuery.query(async ({ ctx }) => {
    const tenantId = ctx.tenant.id;
    return withTenantDataCache(tenantId, `shops:${tenantId}:agent-all`, CacheTTL.shops, async () => getDb().select({
      id: shops.id, name: shops.name, ownerName: shops.ownerName,
      phone: shops.phone, address: shops.address, city: shops.city,
      district: shops.district, status: shops.status,
      photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt),
      debt: shops.debt, gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
      agentId: shops.agentId,
    })
      .from(shops)
      .where(and(eq(shops.tenantId, tenantId), eq(shops.status, "active"))));
  }),

  // Долги по моим заказам — тем же правилом, что долг магазина у офиса: services/agent-debts.
  myDebts: fieldSalesQuery
    .input(z.object({ withCash: z.boolean().optional() }).optional())
    .query(({ input, ctx }) => agentDebts(getDb(), ctx.tenant.id, ctx.user.id, input)),

  // All active shops in tenant — for order creation & shop picker
  availableShops: fieldSalesQuery
    .input(shopDirectoryInput)
    .query(async ({ input, ctx }) => {
      return listActiveShops(ctx.tenant.id, input);
    }),

  // Точки GPS: приём и выдача карте — services/agent-points.
  saveLocation: pointsQuery
    .input(pointInput.extend({ sentAt: sentAtInput }))
    .mutation(async ({ input: { sentAt, ...point }, ctx }) => {
      await savePoints(getDb(), { tenantId: ctx.tenant.id, agentId: ctx.user.id }, [point], sentAt);
      return { success: true };
    }),

  // Накопленное без связи — пачкой: по одной точке за запрос рабочий день
  // уходил частями и не успевал уйти за одно подключение.
  saveLocations: pointsQuery
    .input(z.object({ points: z.array(pointInput).min(1).max(MAX_POINTS), sentAt: sentAtInput }))
    .mutation(async ({ input, ctx }) => {
      await savePoints(getDb(), { tenantId: ctx.tenant.id, agentId: ctx.user.id }, input.points, input.sentAt);
      return { success: true };
    }),

  getLocations: supervisorQuery.query(({ ctx }) => latestPoints(getDb(), ctx.tenant.id)),

  getTrail: supervisorQuery
    .input(z.object({ agentId: z.number(), date: z.string().optional() }).optional())
    .query(({ input, ctx }) => (input?.agentId ? trailOf(getDb(), ctx.tenant.id, input.agentId, input.date ?? businessToday()) : [])),

  getPlans: fieldSalesQuery
    .input(z.object({ agentId: z.number().optional(), date: z.string().optional() }))
    .query(async ({ input, ctx }) => {
      const dateStr = input?.date ?? businessToday();
      const agentId = resolvePlanAgentFilter(ctx, input?.agentId);

      const conditions = [
        eq(dailyPlans.tenantId, ctx.tenant.id),
        onDate(dailyPlans.planDate, dateStr),
      ];
      if (agentId !== undefined) {
        conditions.push(eq(dailyPlans.agentId, agentId));
      }

      return getDb().select({
        /*
          Сам снимок по-прежнему не выбирается: это data-url до пяти мегабайт, и
          сотня планов превратила бы список в полгигабайта JSON.

          Но и «ничего не показывает» перестало быть правдой. Отдаётся короткая
          ссылка на api/photos/visit/<id> — по ней снимок подтягивается лениво и
          кэшируется браузером, как фото товара и магазина. Раньше строки не было
          вовсе, и фотоотчёт нельзя было открыть нигде.
        */
        photoUrl: photoRef("visit", dailyPlans.id, dailyPlans.photoUrl, dailyPlans.updatedAt),
        visitedAt: dailyPlans.visitedAt,
        id: dailyPlans.id, planDate: dailyPlans.planDate, status: dailyPlans.status,
        notes: dailyPlans.notes, createdAt: dailyPlans.createdAt,
        shopName: shops.name, shopAddress: shops.address, shopDebt: shops.debt,
        shopCity: shops.city, agentName: users.name, shopId: dailyPlans.shopId,
        // Позвонить, проложить маршрут, найти ближайший — прямо из плана: без
        // них телефон тянул ради этого весь справочник магазинов.
        shopPhone: shops.phone, shopGpsLat: shops.gpsLat, shopGpsLng: shops.gpsLng,
        shopPhotoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt),
        // Без agentId экран супервайзера складывал планы ВСЕХ агентов в одну
        // группу: он группирует по p.agentId, а поле не приезжало, и
        // `p.agentId ?? 0` давало ноль для каждой строки. Заметить было нечем —
        // вывод типов на клиенте был сломан и отдавал {} (см. lib/cache.ts).
        agentId: dailyPlans.agentId,
        /*
          Был ли у визита заказ — тем же правилом, что в отчёте «Визиты без
          заказа». Экран агента спрашивает причину, только когда заказа нет.
        */
        hasOrder: sql<boolean>`${visitHasOrderSql("daily_plans")}`.mapWith(v => Number(v) === 1),
        noOrderReason: dailyPlans.noOrderReason,
        noOrderNote: dailyPlans.noOrderNote,
      })
        .from(dailyPlans)
        .leftJoin(shops, and(eq(dailyPlans.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .leftJoin(users, and(eq(dailyPlans.agentId, users.id), eq(users.tenantId, ctx.tenant.id)))
        .where(and(...conditions))
        // Без предела: день всегда один. Стояло сто строк без порядка — у
        // команды в десять человек визиты сверх сотни пропадали, и «обход 20
        // из 24» считался по тем, что поместились.
        .orderBy(dailyPlans.id);
    }),

  // Optimized route — sort plans by distance from current location
  getOptimizedRoute: fieldSalesQuery
    .input(z.object({
      date: z.string().optional(),
      agentId: z.number().optional(),
      currentLat: z.number(),
      currentLng: z.number(),
    }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const dateStr = input.date ?? businessToday();
      const agentId = resolvePlanAgentFilter(ctx, input.agentId);

      const conditions = [
        eq(dailyPlans.tenantId, ctx.tenant.id),
        onDate(dailyPlans.planDate, dateStr),
        eq(dailyPlans.status, "planned"), // Only unvisited plans
      ];
      if (agentId !== undefined) {
        conditions.push(eq(dailyPlans.agentId, agentId));
      }

      const plans = await db.select({
        id: dailyPlans.id,
        planDate: dailyPlans.planDate,
        status: dailyPlans.status,
        shopId: dailyPlans.shopId,
        shopName: shops.name,
        shopAddress: shops.address,
        shopCity: shops.city,
        shopDebt: shops.debt,
        lat: shops.gpsLat,
        lng: shops.gpsLng,
      })
        .from(dailyPlans)
        .leftJoin(shops, and(eq(dailyPlans.shopId, shops.id), eq(shops.tenantId, ctx.tenant.id)))
        .where(and(...conditions))
        .limit(50);

      // Calculate distance from current location and sort
      const withDistance = plans.map(p => {
        const lat = Number(p.lat);
        const lng = Number(p.lng);
        if (!lat || !lng) return { ...p, distance: 9999 };

        const distance = haversineKm(input.currentLat, input.currentLng, lat, lng);
        return { ...p, distance: Math.round(distance * 10) / 10 };
      });

      // Sort by distance (nearest first) — nearest neighbor heuristic
      const sorted: typeof withDistance = [];
      const remaining = [...withDistance];
      let currentLat = input.currentLat;
      let currentLng = input.currentLng;

      while (remaining.length > 0) {
        let nearestIdx = 0;
        let nearestDist = Infinity;

        for (let i = 0; i < remaining.length; i++) {
          const lat = Number(remaining[i].lat);
          const lng = Number(remaining[i].lng);
          if (!lat || !lng) continue;

          const dist = haversineKm(currentLat, currentLng, lat, lng);

          if (dist < nearestDist) {
            nearestDist = dist;
            nearestIdx = i;
          }
        }

        const nearest = remaining.splice(nearestIdx, 1)[0];
        sorted.push(nearest);
        currentLat = Number(nearest.lat) || currentLat;
        currentLng = Number(nearest.lng) || currentLng;
      }

      // Calculate total distance (inter-stop distances, not from origin)
      let totalDistance = 0;
      let prevLat = input.currentLat;
      let prevLng = input.currentLng;
      let noGpsCount = 0;
      for (let i = 0; i < sorted.length; i++) {
        const lat = Number(sorted[i].lat);
        const lng = Number(sorted[i].lng);
        if (!lat || !lng) { noGpsCount++; continue; }
        totalDistance += haversineKm(prevLat, prevLng, lat, lng);
        prevLat = lat;
        prevLng = lng;
      }

      return {
        plans: sorted,
        totalDistance: Math.round(totalDistance * 10) / 10,
        totalStops: sorted.length,
        noGpsCount,
      };
    }),

  /*
    Отметка визита: план должен существовать и быть ваш.

    Оба пути (без фото и с фото) обновляли по условию «id + организация +
    агент» и отвечали success, не глядя, сколько строк изменилось. Ноль — план
    чужой, удалён или переназначен — тоже был «успехом». Мобилка, получив его,
    считала отметку доставленной и удаляла её из очереди: визит терялся молча,
    KPI посещаемости и антифрод видели прогул. Теперь — NOT_FOUND, и очередь
    показывает запись красной, а не выбрасывает.

    Число изменённых строк тут не годится: без CLIENT_FOUND_ROWS MySQL считает
    изменённые, а не найденные, и повторное «пропущен» на пропущенном плане
    дало бы ноль при живом и своём плане.
  */
  updatePlanStatus: merchVisitQuery
    .input(z.object({ planId: z.number(), status: z.enum(["planned", "visited", "skipped"]), recordedAt: recordedAtInput, ...noOrderInput }))
    .mutation(async ({ input, ctx }) => {
      const isPrivileged = ["ceo", "supervisor", "superadmin"].includes(ctx.user.role);
      const conditions = [
        eq(dailyPlans.id, input.planId),
        eq(dailyPlans.tenantId, ctx.tenant.id),
      ];
      // Non-privileged users can only update their own plans
      if (!isPrivileged) {
        conditions.push(eq(dailyPlans.agentId, ctx.user.id));
      }
      await requirePlan(conditions);
      const reason = await noOrderPatch(input.planId, input.status, input);
      if (!isPrivileged && input.status === "visited") await refuseFakeVisit(getDb(), input.planId, ctx.tenant.id);
      // Stamped only on the way in to "visited", and cleared if the plan is
      // moved back — a stale timestamp on a plan that is no longer visited
      // would show up in the report as a visit that never happened.
      await getDb().update(dailyPlans)
        .set({
          status: input.status,
          visitedAt: input.status === "visited" ? eventTime(input.recordedAt) : null,
          ...reason,
        })
        .where(and(...conditions));
      return { success: true };
    }),

  // ── Visit Photo Proof ───────────────────────────────────────────────────────
  saveVisitPhoto: merchVisitQuery
    // Как и загрузка фото магазина, эта ручка открыта роли агента, а
    // принимала любой адрес и любой подтип data:image/.
    .input(z.object({
      planId: z.number(),
      photoUrl: z.string()
        .refine(v => v.length <= 5_000_000, "Файл слишком большой (макс. 5 МБ)")
        .refine(isSafePhotoValue, PHOTO_VALUE_ERROR),
      notes: z.string().optional(),
      recordedAt: recordedAtInput,
      ...noOrderInput,
    }))
    .mutation(async ({ input, ctx }) => {
      const isPrivileged = ["ceo", "supervisor", "superadmin"].includes(ctx.user.role);
      const conditions = [
        eq(dailyPlans.id, input.planId),
        eq(dailyPlans.tenantId, ctx.tenant.id),
      ];
      // Non-privileged users can only update their own plans
      if (!isPrivileged) {
        conditions.push(eq(dailyPlans.agentId, ctx.user.id));
      }
      const db = getDb();
      await requirePlan(conditions);
      // Причину проверяем до снимка и подлога: «Другое» без текста — отказ сразу.
      const reason = await noOrderPatch(input.planId, "visited", input);

      // Run fraud check before saving visit
      if (!isPrivileged) {
        await refuseFakeVisit(db, input.planId, ctx.tenant.id, input.photoUrl);
      }

      await db.update(dailyPlans).set({
        status: "visited",
        /*
          Время визита ставится и здесь.

          Его ставил только updatePlanStatus — путь «Отметить без фото». А этот
          путь, с фотоотчётом, статус менял, а visited_at оставлял пустым. В
          журнале визитов есть колонка «Время визита», и она оказывалась
          заполненной ровно у тех, кто отметился без доказательства, и пустой у
          тех, кто снял магазин. Ровно наоборот тому, зачем фотоотчёт заводят.
        */
        visitedAt: eventTime(input.recordedAt),
        photoUrl: input.photoUrl,
        notes: input.notes ?? undefined,
        ...reason,
      }).where(and(...conditions));
      return { success: true };
    }),

  /** Кому назначают визиты: агенты и мерчендайзеры. listAgents — про заказы, там мерчендайзеру не место. */
  listVisitors: supervisorQuery.query(({ ctx }) => visitorsOf(getDb(), ctx.tenant.id)),

  createPlan: supervisorQuery
    .input(z.object({ agentId: z.number(), shopId: z.number(), planDate: planDayInput, notes: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb(), tenantId = ctx.tenant.id;
      await requireVisitor(db, tenantId, input.agentId);
      const [shop] = await db.select({ status: shops.status }).from(shops)
        .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, tenantId))).limit(1);
      if (!shop) throw new Error("Магазин не найден в вашем тенанте");
      if (shop.status !== "active") throw new TRPCError({ code: "BAD_REQUEST", message: "Магазин в архиве — визит туда не назначить" });

      const assigned: Assigned = new Map();
      const { created } = await createVisitPlans(db, {
        tenantId, createdBy: ctx.user.id, assigned, days: [input.planDate],
        pairs: [{ agentId: input.agentId, shopId: input.shopId }],
        notes: input.notes ? sanitizeString(input.notes) : null,
      });
      if (created === 0) throw new Error("План для этого агента и магазина на эту дату уже существует");
      await tellAssigned(db, tenantId, assigned);
      const [plan] = await db.select({ id: dailyPlans.id }).from(dailyPlans)
        .where(and(eq(dailyPlans.tenantId, tenantId), eq(dailyPlans.agentId, input.agentId), eq(dailyPlans.shopId, input.shopId), onDate(dailyPlans.planDate, input.planDate)))
        .limit(1);
      return { id: Number(plan?.id ?? 0) };
    }),

  /**
   * Назначить план сразу по нескольким магазинам — обычно по целой территории.
   *
   * Оба клиента раньше звали createPlan в цикле, по вызову на магазин. Район на
   * сорок магазинов — сорок мутаций подряд, и это ломалось двумя способами.
   * Первый: у любого уже запланированного магазина createPlan бросает ошибку,
   * цикл обрывается на середине, часть планов создана, супервайзер видит только
   * отказ и не знает, что именно записалось. Второй: сорок мутаций за секунды
   * съедают лимит мутаций, и вторая территория за смену просто не назначается.
   *
   * Здесь один вызов: проверка принадлежности арендатору одним запросом,
   * поиск уже существующих планов одним запросом, вставка остальных одной
   * вставкой. Уже назначенный магазин — не ошибка, а пропуск: назначить
   * территорию, где часть точек уже в плане, это нормальное действие, а не
   * промах пользователя. Сколько записано и сколько пропущено, возвращается,
   * чтобы клиент мог сказать это словами.
   */
  createPlans: supervisorQuery
    .input(z.object({
      agentId: z.number(),
      shopIds: z.array(z.number()).min(1).max(500),
      planDate: planDayInput,
      notes: z.string().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb(), tenantId = ctx.tenant.id;
      await requireVisitor(db, tenantId, input.agentId);

      // Чужой или выдуманный id из списка отбрасывается, а не создаёт план на
      // магазин другого арендатора; сколько таких — сказано в ответе.
      const wanted = [...new Set(input.shopIds)];
      const own = (await db.select({ id: shops.id }).from(shops)
        .where(and(inArray(shops.id, wanted), eq(shops.tenantId, tenantId)))).map(s => s.id);
      if (own.length === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Ни один из выбранных магазинов не найден в вашей организации" });
      }

      const assigned: Assigned = new Map();
      const result = await createVisitPlans(db, {
        tenantId, createdBy: ctx.user.id, assigned, days: [input.planDate],
        pairs: own.map(shopId => ({ agentId: input.agentId, shopId })),
        notes: input.notes ? sanitizeString(input.notes) : null,
      });
      if (result.closed === own.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Выбранные магазины в архиве — визиты туда не назначить" });
      }
      await tellAssigned(db, tenantId, assigned);
      return { ...result, notFound: wanted.length - own.length };
    }),

  /**
   * Перенести визиты на другой день или отдать другому: только запланированные
   * и не прошедшие. fromAgentId — всё, что впереди у одного сотрудника: он
   * заболел или уходит.
   */
  movePlans: supervisorQuery
    .input(z.object({
      planIds: z.array(z.number().int().positive()).min(1).max(500).optional(),
      fromAgentId: z.number().int().positive().optional(),
      agentId: z.number().int().positive().optional(),
      planDate: planDayInput.optional(),
      from: planDayInput.optional(),
      to: planDayInput.optional(),
    }).refine(v => v.planIds || (v.fromAgentId && v.agentId)))
    .mutation(async ({ input, ctx }) => {
      const { people, ...result } = await movePlans(getDb(), { tenantId: ctx.tenant.id, ...input });
      for (const { agentId, count } of people) {
        await recordAudit(getDb(), { ...auditActor(ctx), action: "plans.moved", targetType: "user", targetId: agentId, meta: { count } });
      }
      return result;
    }),

  /** Снять визиты, поставленные по ошибке. Отмеченные и прошедшие остаются историей. */
  removePlans: supervisorQuery
    .input(z.object({ planIds: z.array(z.number().int().positive()).min(1).max(500) }))
    .mutation(async ({ input, ctx }) => {
      const { people, ...result } = await removePlans(getDb(), { tenantId: ctx.tenant.id, planIds: input.planIds });
      for (const { agentId, count } of people) {
        await recordAudit(getDb(), { ...auditActor(ctx), action: "plans.removed", targetType: "user", targetId: agentId, meta: { count } });
      }
      return result;
    }),

  // Агент может добавить новый магазин — автоматически привязывается к нему
  createShop: fieldSalesQuery
    .input(z.object({
      name:      shopName,
      ...shopTexts,
      photoUrl:  z.string().max(2_800_000, "Файл слишком большой (макс. 2 МБ)")
        .refine(isSafePhotoValue, PHOTO_VALUE_ERROR).optional(),
      gpsLat:    latitudeField,
      gpsLng:    longitudeField,
      territoryId: z.number().optional(),
      idempotencyKey: z.string().uuid().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;

      assertWholePoint(input);
      if (input.territoryId != null) {
        await assertTenantOwnsTerritories(db, tenantId, [input.territoryId]);
      }

      // Тот же приём, что защищает заказ, и по той же причине. Агент нажимает
      // «Создать», строка коммитится, ответ не доходит — связь оборвалась, — он
      // нажимает снова. Без ключа в справочнике появляется второй магазин; с
      // ключом повтор возвращает тот же id, и агент видит успех вместо
      // непонятной ошибки.
      if (input.idempotencyKey) {
        const [existing] = await db.select({ id: shops.id })
          .from(shops)
          .where(and(eq(shops.tenantId, tenantId), eq(shops.idempotencyKey, input.idempotencyKey)))
          .limit(1);
        if (existing) return { id: Number(existing.id), idempotent: true };
      }

      const values = {
        name:      sanitizeString(input.name),
        ownerName: input.ownerName ? sanitizeString(input.ownerName) : undefined,
        phone:     input.phone,
        address:   input.address ? sanitizeString(input.address) : undefined,
        city:      input.city ? sanitizeString(input.city) : undefined,
        district:  input.district ? sanitizeString(input.district) : undefined,
        photoUrl:  input.photoUrl,
        gpsLat:    input.gpsLat,
        gpsLng:    input.gpsLng,
        notes:     input.notes ? sanitizeString(input.notes) : undefined,
        territoryId: input.territoryId,
        tenantId,
        agentId:  ctx.user.id,   // автоматически привязываем к агенту
        debt:     "0.00",
        status:   "active" as const,
        idempotencyKey: input.idempotencyKey ?? null,
      };

      try {
        const [result] = await db.insert(shops).values(values);
        // Справочник магазинов теперь отдаётся из кэша с ключом
        // `shops:<tenantId>:…`; без сброса агент, только что создавший точку,
        // не нашёл бы её в пикере заказа до истечения TTL — и решил бы, что
        // магазин не сохранился. Тот же префикс сбрасывают shop-router и
        // import-router.
        cache.invalidatePrefix(`shops:${tenantId}`);
        return { id: Number(result.insertId), idempotent: false };
      } catch (err: unknown) {
        // Проверка выше не закрывает гонку: два ретрая, отправленные почти
        // одновременно, оба видят пусто и оба вставляют. Второго отклоняет
        // уникальный индекс — и это не ошибка, а сообщение «магазин уже создан»,
        // поэтому возвращаем существующий id вместо отказа.
        // Читается по всей цепочке cause: ошибку драйвера drizzle заворачивает
        // в свою, и у обёртки нет ни code, ни sqlMessage.
        if (input.idempotencyKey && isDuplicateEntry(err)) {
          const [existing] = await db.select({ id: shops.id })
            .from(shops)
            .where(and(eq(shops.tenantId, tenantId), eq(shops.idempotencyKey, input.idempotencyKey)))
            .limit(1);
          if (existing) return { id: Number(existing.id), idempotent: true };
        }
        throw err;
      }
    }),

  /*
    Здесь была agent.nearbyShops — «мои магазины в радиусе N км от точки».

    Её не звал никто, и звать было незачем: экран «рядом» есть только в
    мобильном приложении, и он берёт agent.myShops, а расстояние считает у
    себя — заодно показывая его числом и сортируя по нему. Ручка отдавала тот
    же список, только урезанный, без расстояния и без порядка.

    Веб такого экрана не имеет и иметь не может: у браузера на рабочем столе
    нет ни точки, ни смысла в ней.
  */

  // Мобильное приложение: агент смотрит детали любого магазина в тенанте
  /*
    Карточка магазина для телефона — те же колонки, что у shop.getById:
    select() целиком отдавал кредитный лимит, сырой адрес фото (в обход
    /api/photos), ключ идемпотентности и след архивации (аудит 20.09.2026).
  */
  getShopById: fieldSalesQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const [shop] = await db.select({
        id: shops.id, name: shops.name, ownerName: shops.ownerName, phone: shops.phone,
        address: shops.address, city: shops.city, district: shops.district,
        photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt), gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
        debt: shops.debt, status: shops.status, agentId: shops.agentId, territoryId: shops.territoryId,
        notes: shops.notes, createdAt: shops.createdAt,
      }).from(shops)
        .where(and(eq(shops.id, input.id), eq(shops.tenantId, ctx.tenant.id)))
        .limit(1);
      if (!shop) return null;
      return shop;
    }),

  // Супервайзер: просмотр любого магазина в тенанте
  getShopByIdSupervisor: supervisorQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const [shop] = await db.select({
        id: shops.id, name: shops.name, ownerName: shops.ownerName, phone: shops.phone,
        address: shops.address, city: shops.city, district: shops.district,
        photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt), gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
        debt: shops.debt, status: shops.status, agentId: shops.agentId, territoryId: shops.territoryId,
        notes: shops.notes, createdAt: shops.createdAt,
      }).from(shops)
        .where(and(eq(shops.id, input.id), eq(shops.tenantId, ctx.tenant.id)))
        .limit(1);
      if (!shop) return null;
      return shop;
    }),

  /*
    Карточка магазина — любого, который агент может открыть (решение
    владельца 27.09.2026: «в пределах организации, как фото»).

    Стояло `shops.agentId = ctx.user.id`, а открывает агент (getShopById,
    myShops) всю организацию: закрепление у большинства арендаторов не
    делали. Правка незакреплённого магазина не записывалась, а ручка
    отвечала success — мобилка показывала «Сохранено», и правка пропадала.
    Условие — как у фото: магазин своей организации; не нашлось — отказ.
  */
  updateMyShop: fieldSalesQuery
    .input(z.object({
      id:        z.number(),
      name:      shopName.optional(),
      ...shopTexts,
      territoryId: z.number().nullable().optional(),
      gpsLat:    latitudeField,
      gpsLng:    longitudeField,
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      const { id, ...rest } = input;

      assertWholePoint(rest);
      if (rest.territoryId != null) await assertTenantOwnsTerritories(db, ctx.tenant.id, [rest.territoryId]);
      /*
        Территорию и точку магазина полевой ставит, только если их ещё нет.

        Карточку открыли всем полевым на всю организацию (решение владельца
        27.09.2026) — ради названия, телефона и фото. Заодно агент мог
        переложить любую точку в любую территорию и так забрать выгодные
        магазины коллеги: маршруты, планы и отчёты по территориям менялись
        молча (бизнес-аудит 19.11.2026). С координатами то же: по ним
        проверяется визит, и сдвинуть магазин к себе значило бы «быть» в нём.
        Перенос — офис. Отказ доставался и самому офису: проверка не смотрела,
        кто просит, а координаты с телефона не принимались вовсе — экран писал
        «Сохранено», и они пропадали.
      */
      if (!OFFICE.includes(ctx.user.role) && (rest.territoryId !== undefined || rest.gpsLat !== undefined)) {
        const [cur] = await db.select({ territoryId: shops.territoryId, gpsLat: shops.gpsLat, gpsLng: shops.gpsLng }).from(shops)
          .where(and(eq(shops.id, id), eq(shops.tenantId, ctx.tenant.id))).limit(1);
        if (rest.territoryId !== undefined && cur?.territoryId != null && cur.territoryId !== rest.territoryId) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Перенести магазин в другую территорию может офис" });
        }
        if (rest.gpsLat !== undefined && cur?.gpsLat != null && cur.gpsLng != null
          && (Number(cur.gpsLat) !== Number(rest.gpsLat) || Number(cur.gpsLng) !== Number(rest.gpsLng))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Координаты магазина уже записаны — изменить их может офис" });
        }
      }

      const sanitized: Record<string, unknown> = { ...rest };
      if (typeof rest.name === "string") sanitized.name = sanitizeString(rest.name);
      if (typeof rest.ownerName === "string") sanitized.ownerName = sanitizeString(rest.ownerName);
      if (typeof rest.address === "string") sanitized.address = sanitizeString(rest.address);
      if (typeof rest.city === "string") sanitized.city = sanitizeString(rest.city);
      if (typeof rest.district === "string") sanitized.district = sanitizeString(rest.district);
      if (typeof rest.notes === "string") sanitized.notes = sanitizeString(rest.notes);
      // Skip update if no fields to set
      if (Object.values(sanitized).every(v => v === undefined)) return { success: true };

      const res = await db.update(shops).set(sanitized)
        .where(and(eq(shops.id, id), eq(shops.tenantId, ctx.tenant.id)));
      if (affectedRows(res) === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Магазин не найден" });
      // Тот же сброс, что и в createShop: иначе агент видел бы в пикере старое
      // название своего магазина до истечения TTL.
      cache.invalidatePrefix(`shops:${ctx.tenant.id}`);
      return { success: true };
    }),

  /*
    Фото магазина — любого, который агент может открыть.

    Здесь стояло `shops.agentId = ctx.user.id`, а карточку (getShopById) и
    список (myShops) агент видит по всей организации: закрепление у
    большинства арендаторов не делали. Снимок незакреплённого магазина не
    записывался, а ручка всё равно отвечала success — экран говорил «Фото
    обновлено», и снимок пропадал молча. Условие теперь то же, что у чтения:
    магазин своей организации. Не нашлось строки — отказ, а не успех.
  */
  uploadMyShopPhoto: fieldSalesQuery
    // Раньше здесь стояло z.string().url() — то есть ЛЮБОЙ адрес, и любой
    // подтип data:image/, включая svg+xml. Ручка открыта роли агента.
    .input(z.object({
      shopId: z.number(),
      dataUrl: z.string()
        .refine(v => v.length <= 2_800_000, "Файл слишком большой (макс. 2 МБ)")
        .refine(isSafePhotoValue, PHOTO_VALUE_ERROR),
    }))
    .mutation(async ({ input, ctx }) => {
      const res = await getDb().update(shops).set({ photoUrl: input.dataUrl })
        .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, ctx.tenant.id)));
      if (affectedRows(res) === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Магазин не найден" });
      // Ссылка на фото в справочнике несёт метку времени updatedAt — без сброса
      // кэша агент после загрузки продолжал бы видеть старую картинку.
      cache.invalidatePrefix(`shops:${ctx.tenant.id}`);
      return { success: true };
    }),

  // Место в команде, серия дней и достижения — services/team-standing.
  gamification: fieldSalesQuery.query(({ ctx }) => teamStanding(getDb(), ctx.tenant.id, ctx.user.id)),

  /** Get work zones (territories) for a specific agent */
  listWorkZones: supervisorQuery
    .input(z.object({ agentId: z.number() }))
    .query(async ({ input, ctx }) => {
      return getDb().select({
        id: territories.id,
        name: territories.name,
        color: territories.color,
      })
        .from(agentTerritories)
        // Условие по организации в самом соединении. Строка agent_territories
        // несёт свой tenant_id, но territory_id в ней мог быть чужим — и тогда
        // соединение отдавало name и color территории другой компании. Здесь
        // соединение внутреннее, поэтому такая строка просто выпадает из
        // выдачи: показать её нечем и показывать нечего.
        .innerJoin(territories, and(
          eq(agentTerritories.territoryId, territories.id),
          eq(territories.tenantId, ctx.tenant.id),
        ))
        .where(and(
          eq(agentTerritories.agentId, input.agentId),
          eq(agentTerritories.tenantId, ctx.tenant.id),
        ))
        .orderBy(territories.name);
    }),

  /** Set work zones for an agent (replaces all) */
  setWorkZones: supervisorQuery
    .input(z.object({
      agentId: z.number(),
      territoryIds: z.array(z.number()),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();

      // Проверки до удаления старых зон: иначе запрос с чужими территориями
      // сначала стирал у агента реальные рабочие зоны, а потом падал на
      // вставке — и агент оставался вообще без зон.
      await assertTenantOwnsUser(db, ctx.tenant.id, input.agentId);
      await assertTenantOwnsTerritories(db, ctx.tenant.id, input.territoryIds);

      // Remove existing
      await db.delete(agentTerritories)
        .where(and(
          eq(agentTerritories.agentId, input.agentId),
          eq(agentTerritories.tenantId, ctx.tenant.id),
        ));
      // Insert new
      if (input.territoryIds.length > 0) {
        await db.insert(agentTerritories).values(
          input.territoryIds.map(tid => ({
            tenantId: ctx.tenant.id,
            agentId: input.agentId,
            territoryId: tid,
          })),
        );
      }
      return { success: true, count: input.territoryIds.length };
    }),

  /** Agent views own work zones */
  myWorkZones: fieldSalesQuery.query(async ({ ctx }) => {
    return getDb().select({
      id: territories.id,
      name: territories.name,
      color: territories.color,
    })
      .from(agentTerritories)
      // То же условие, что и в listWorkZones: сам агент открывал свои рабочие
      // зоны и получал названия территорий чужой организации, если ему их
      // успели навесить до появления проверки на записи.
      .innerJoin(territories, and(
        eq(agentTerritories.territoryId, territories.id),
        eq(territories.tenantId, ctx.tenant.id),
      ))
      .where(and(
        eq(agentTerritories.agentId, ctx.user.id),
        eq(agentTerritories.tenantId, ctx.tenant.id),
      ))
      .orderBy(territories.name);
  }),
});

// Supervisor: list all agent plans (not just own)
