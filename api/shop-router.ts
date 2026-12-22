import { z } from "zod";
import { s3Client, publicUrl } from "./lib/s3";
import { isSafePhotoValue, PHOTO_VALUE_ERROR } from "./lib/photo-value";
import { createRouter, operatorQuery, supervisorQuery, managementQuery, fieldSalesQuery, can } from "./middleware";
import { getDb } from "./queries/connection";
import { receivablesAging } from "./services/receivables";
import { shops, users, orders, payments, territories } from "@db/schema";
import { eq, like, and, or, sql, desc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { sanitizeString, sanitizeSearch } from "./lib/sanitize";
import { PaymentService } from "./services/payment";
import { cache, withTenantDataCache, CacheKeys, CacheTTL } from "./lib/cache";
import { parseLocationFromUrl } from "./lib/parse-location";
import { haversineKm } from "./lib/geo";
import { photoRef } from "./lib/photo-url";
import { shopScores } from "./services/shop-scoring";
import {
  archiveShops, restoreShop, deleteShopForever, shopTrace,
  ShopHasHistoryError,
} from "./services/shop-archive";
import { shopStatement, statementBounds } from "./services/shop-statement";
import { collectDebtJournal, paginateDebtJournal, wholeDebtJournal } from "./services/debt-journal";
import { reportCached, ReportTTL } from "./lib/report-cache";
import { dayKey } from "./lib/period";
import { recordAudit, auditActor, changedFields } from "./services/audit-log";
import { taxIdInput, vatPayerInput } from "./lib/tax-requisites-input";
import { shopLights, ownShopIds } from "./services/shop-light";

/**
 * Каких магазинов светофор можно показать спрашивающему.
 *
 * Директор, офис и супервайзер видят всю организацию — как в shop.list.
 * Полевые роли (агент, мерчендайзер) — только свои точки (services/
 * shop-light.ts → ownShopIds): закреплённые за ними, ничьи и стоящие у них в
 * плане. Чужой магазин молча выпадает из ответа, как чужой заказ из «Моих
 * заказов», — карточка без светофора, а не ошибка на весь список.
 */
async function lightScope(ctx: { tenant: { id: number }; user: { id: number; role: string } }, shopIds: number[]): Promise<number[]> {
  if (["agent", "merchandiser"].includes(ctx.user.role)) return ownShopIds(getDb(), ctx.tenant.id, ctx.user.id, shopIds);
  return shopIds;
}

/**
 * Проверить, что чужие идентификаторы в запросе принадлежат этой организации.
 *
 * Магазин ссылается на агента и на территорию, и оба идентификатора приходят
 * от клиента. Раньше они записывались как есть: достаточно было указать своему
 * магазину чужой agentId, открыть карточку — и чтение отдавало имя и почту
 * пользователя другой компании. Перебором так выгружалась вся база
 * пользователей платформы, включая суперадминов.
 *
 * Проверка на записи — первая половина защиты. Вторая, обязательная, стоит на
 * чтении: соединения с users и territories несут условие по организации,
 * потому что в базе уже могут лежать ссылки, записанные до этой правки, и
 * молча их доверять нельзя.
 */
async function assertTenantOwnsRefs(
  db: ReturnType<typeof getDb>,
  tenantId: number,
  refs: { agentId?: number | null; territoryId?: number | null },
): Promise<void> {
  if (refs.agentId != null) {
    const [row] = await db.select({ id: users.id }).from(users)
      .where(and(eq(users.id, refs.agentId), eq(users.tenantId, tenantId))).limit(1);
    if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: "Сотрудник не найден в вашей организации" });
  }
  if (refs.territoryId != null) {
    const [row] = await db.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, refs.territoryId), eq(territories.tenantId, tenantId))).limit(1);
    if (!row) throw new TRPCError({ code: "BAD_REQUEST", message: "Территория не найдена в вашей организации" });
  }
}


export const shopRouter = createRouter({
  /**
   * Светофор одного магазина — для карточки (веб ShopDetail, агентская
   * AgentShopDetail, мобилка). Правила — contracts/shop-light.ts, расчёт —
   * services/shop-light.ts. null — магазина нет или он чужой полевому
   * сотруднику.
   */
  light: fieldSalesQuery
    .input(z.object({ shopId: z.number().int().positive() }))
    .query(async ({ input, ctx }) => {
      const ids = await lightScope(ctx, [input.shopId]);
      const lights = await shopLights(getDb(), ctx.tenant.id, ids);
      return lights.get(input.shopId) ?? null;
    }),

  /**
   * Светофоры списка магазинов — пакетом, за постоянное число запросов (без
   * цикла по магазинам). Значки в «Магазинах» директора и агента. Порядок
   * ответа — как в запросе; чужих и несуществующих в нём нет.
   */
  lights: fieldSalesQuery
    .input(z.object({ shopIds: z.array(z.number().int().positive()).max(500) }))
    .query(async ({ input, ctx }) => {
      const uniq = [...new Set(input.shopIds)];
      const lights = await shopLights(getDb(), ctx.tenant.id, await lightScope(ctx, uniq));
      return uniq.flatMap(id => {
        const l = lights.get(id);
        return l ? [l] : [];
      });
    }),

  /**
   * Долг магазинов, разложенный по возрасту.
   *
   * Наш долг перед поставщиком система знала подробно — у поставки есть срок
   * оплаты и считается просрочка. А чужой долг нам был одним числом, и
   * отличить недельный от полугодового было нечем, хотя решение принимается
   * именно из этого различия.
   *
   * managementQuery — владелец, оператор и СУПЕРВАЙЗЕР.
   *
   * Супервайзера здесь не было, и это была дыра в его работе, а не бережность:
   * он и так видит каждую строку долгового журнала (shop.debtJournal), долг
   * каждого магазина с карточкой (shop.getDebtDetails) и полный список
   * должников с суммами (analytics.debtReport). Не хватало ровно одного —
   * ВОЗРАСТА долга, то есть того единственного, из чего он решает, к кому
   * ехать сегодня.
   *
   * Оператор доступ сохранил: managementQuery шире operatorQuery, а не другой.
   */
  receivablesAging: managementQuery.query(async ({ ctx }) => {
    // Было: две панели директора (DebtorsPanel, ReceivablesPanel) на каждое
    // открытие гнали проход по всей истории должных заказов с двумя
    // коррелированными SUM на строку. Теперь: один пересчёт на организацию
    // в минуту; платёж сбрасывает его через invalidateReports (services
    // записи), так что должник пропадает из списка сразу, а TTL — страховка.
    // День в ключе обязателен: корзины считаются от сегодняшнего дня по Ташкенту, и без него
    // в полночь минуту показывалась бы вчерашняя раскладка.
    return reportCached(ctx.tenant.id, "shop.receivablesAging", { day: dayKey(new Date()) }, ReportTTL.minute,
      () => receivablesAging(getDb(), ctx.tenant.id));
  }),

  // Территории нужны фильтру на самом списке магазинов.
  territories: managementQuery.query(async ({ ctx }) => {
    const rows = await getDb().select({
      id: territories.id,
      name: territories.name,
      color: territories.color,
      shopCount: sql<number>`count(${shops.id})`,
      totalDebt: sql<string>`COALESCE(SUM(CAST(${shops.debt} AS DECIMAL(15,2))), 0)`,
    })
      .from(territories)
      .leftJoin(shops, and(eq(territories.id, shops.territoryId), eq(shops.tenantId, ctx.tenant.id)))
      .where(eq(territories.tenantId, ctx.tenant.id))
      .groupBy(territories.id)
      .orderBy(sql`count(${shops.id}) DESC`);
    return rows;
  }),

  /**
   * Магазины с оценкой: сколько принесли за всю историю и как платят.
   *
   * Одна процедура на две задачи, потому что обе спрашивают про один и тот же
   * список: карта раскрашивает точки по платёжному поведению, отчёт LTV
   * сортирует их по принесённым деньгам. Считать это двумя запросами значило
   * бы дважды пройти по всем заказам организации.
   *
   * supervisorQuery — как у карты трекинга: цвет магазина строится на его
   * долге и истории платежей, это не та цифра, которую показывают рядовому
   * агенту чужого участка.
   */
  scores: supervisorQuery
    .input(z.object({ limit: z.number().int().min(1).max(2000).optional() }).optional())
    .query(async ({ input, ctx }) => {
      const limit = input?.limit ?? 500;
      // Было: withCache под ключом shopscores: на 3 минуты — и этот ключ не
      // сбрасывал никто (префикс shops: его не ловит), так что после платежа
      // точка на карте три минуты держала старый цвет. Теперь: общий кэш
      // отчётов — сброс на запись плюс 5 минут; LTV за всю историю от минуты
      // не меняется.
      return reportCached(ctx.tenant.id, "shop.scores", { limit }, ReportTTL.fiveMin,
        () => shopScores(getDb(), ctx.tenant.id, limit));
    }),

  /*
    Чтение магазинов доступно и оператору.

    Здесь стоял supervisorQuery — только руководитель и супервайзер. При этом
    ниже в этом же файле оператор МОЖЕТ создать магазин (create), изменить его
    (update) и внести оплату (addPayment): всё это operatorQuery. Открыть
    список он не мог — то есть правил и платил вслепую.

    На экране это выглядело так: у оператора «Магазины» стоят и в нижней
    панели, и в боковом меню, он туда нажимает и получает «не удалось
    загрузить», а «Повторить» повторяет тот же отказ — запрос отклонён не
    сбоем, а правами. Ровно та же беда, что была у оператора на главной.

    managementQuery добавляет к прежнему набору ровно оператора и ничего
    больше. Новых возможностей это ему не даёт: писать он и так мог.
  */
  list: managementQuery
    .input(z.object({
      page:     z.number().default(1),
      // Capped at 500 for a paginated screen, but an export has to be able to
      // ask for everything: a report that silently stops at row 500 says
      // nothing on the sheet about the rows it dropped. The default is
      // unchanged, so only a caller that deliberately asks gets more.
      pageSize: z.number().min(1).max(10000).default(25),
      search:     z.string().optional(),
      city:       z.string().optional(),
      district:   z.string().optional(),
      agentId:    z.number().optional(),
      territoryId: z.number().optional(),
      onlyDebtors: z.boolean().optional(),
      /*
        Что показывать: работающие точки, архив или всё вместе.

        Раньше выбора не было, и список отдавал всё подряд. Убранная точка
        стояла в нём рядом с живой, отличаясь только словом в столбце статуса,
        — и попадала в поиск, в выбор магазина, в глаза. По умолчанию теперь
        живые: справочник — это то, с чем работают сегодня.
      */
      archived: z.enum(["hide", "only", "all"]).default("hide"),
      sortBy: z.enum(["newest", "debtDesc", "debtAsc"]).optional(),
    }).optional())
    .query(async ({ input, ctx }) => {
      const db       = getDb();
      const tenantId = ctx.tenant.id;
      const page     = input?.page ?? 1;
      const pageSize = input?.pageSize ?? 25;
      const offset   = (page - 1) * pageSize;
      const sortBy   = input?.sortBy ?? "newest";

      const archived = input?.archived ?? "hide";

      const cacheKey = CacheKeys.shopList(tenantId, page, pageSize, input?.search, input?.city, input?.district, input?.agentId, input?.territoryId, input?.onlyDebtors, sortBy, archived);
      return withTenantDataCache(tenantId, cacheKey, CacheTTL.shops, async () => {
      const conditions = [eq(shops.tenantId, tenantId)];
      /*
        Поиск — по названию, владельцу и телефону, а не по одному названию.

        Оператор на звонке знает номер или имя хозяина, а вывеску — не всегда;
        строка поиска при этом отвечала только на название, и человек листал
        список руками. Один like на три столбца, условие внутри and — как и
        остальные фильтры.
      */
      if (input?.search) {
        const term = `%${sanitizeSearch(input.search)}%`;
        conditions.push(or(like(shops.name, term), like(shops.ownerName, term), like(shops.phone, term))!);
      }
      if (input?.city)     conditions.push(eq(shops.city, input.city));
      if (input?.district) conditions.push(eq(shops.district, input.district));
      if (input?.agentId)    conditions.push(eq(shops.agentId, input.agentId));
      if (input?.territoryId) conditions.push(eq(shops.territoryId, input.territoryId));
      if (input?.onlyDebtors) conditions.push(sql`CAST(${shops.debt} AS DECIMAL(15,2)) > 0`);
      /*
        Сводка считается ПО ВСЕМ точкам, страница — по выбранным.

        Иначе «общий долг» менялся бы от того, куда переключён вид: спрятал
        архив — сумма упала, и выглядит это как погашение. Долг убранной точки
        никуда не делся, она остаётся в дебиторке; см. services/shop-archive.ts.
        Отсюда два набора условий: одинаковые во всём, кроме признака архива.
      */
      const whereAll = and(...conditions);
      if (archived === "hide") conditions.push(eq(shops.status, "active"));
      if (archived === "only") conditions.push(eq(shops.status, "inactive"));
      const where = and(...conditions);

      const orderBy = sortBy === "debtDesc" ? desc(sql`CAST(${shops.debt} AS DECIMAL(15,2))`)
        : sortBy === "debtAsc" ? sql`CAST(${shops.debt} AS DECIMAL(15,2)) ASC`
        : desc(shops.createdAt);

      const [data, countResult] = await Promise.all([
        db.select({
          id:        shops.id,
          name:      shops.name,
          ownerName: shops.ownerName,
          phone:     shops.phone,
          address:   shops.address,
          city:      shops.city,
          district:  shops.district,
          photoUrl:  photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt),
          gpsLat:    shops.gpsLat,
          gpsLng:    shops.gpsLng,
          debt:      shops.debt,
          status:    shops.status,
          archivedAt:    shops.archivedAt,
          archiveReason: shops.archiveReason,
          taxId:     shops.taxId,
          vatPayer:  shops.vatPayer,
          createdAt: shops.createdAt,
          agentName: users.name,
        })
          .from(shops)
          .leftJoin(users, and(eq(shops.agentId, users.id), eq(users.tenantId, tenantId)))
          .where(where)
          .limit(pageSize)
          .offset(offset)
          .orderBy(orderBy),
        // Сводка считается здесь, а не на клиенте.
        //
        // Карточки наверху страницы («активные», «с долгом», «общий долг»)
        // складывались из data — то есть из ОДНОЙ страницы в 25 магазинов, при
        // том что «всего магазинов» рядом показывало настоящее число с сервера.
        // Получалась карточка, которая уверенно называет сумму долга по всей
        // сети, а на деле сложила первые двадцать пять строк: чем дальше
        // листаешь, тем другие числа. Незаметно ровно до того момента, когда по
        // ним примут решение.
        //
        // Отдельного запроса это не стоит: те же условия, тот же проход, что и
        // у count(*), просто с тремя дополнительными столбцами.
        db.select({
          activeCount:   sql<number>`SUM(CASE WHEN ${shops.status} = 'active' THEN 1 ELSE 0 END)`,
          archivedCount: sql<number>`SUM(CASE WHEN ${shops.status} = 'inactive' THEN 1 ELSE 0 END)`,
          debtCount:     sql<number>`SUM(CASE WHEN CAST(${shops.debt} AS DECIMAL(15,2)) > 0 THEN 1 ELSE 0 END)`,
          totalDebt:     sql<string>`COALESCE(SUM(CAST(${shops.debt} AS DECIMAL(15,2))), 0)`,
        }).from(shops).where(whereAll),
      ]);

      const итоги = countResult[0];
      const activeCount   = Number(итоги?.activeCount ?? 0);
      const archivedCount = Number(итоги?.archivedCount ?? 0);

      return {
        data,
        /*
          Отдельного count(*) для страницы не нужно: статусов всего два, и
          число строк в выбранном виде складывается из тех же двух слагаемых,
          что уже посчитаны.
        */
        total: archived === "hide" ? activeCount
             : archived === "only" ? archivedCount
             : activeCount + archivedCount,
        // Number() обязателен: MySQL отдаёт SUM по DECIMAL строкой, и без
        // приведения «общий долг» сложился бы склейкой строк.
        totals: {
          activeCount,
          archivedCount,
          debtCount:   Number(итоги?.debtCount ?? 0),
          totalDebt:   Number(итоги?.totalDebt ?? 0),
        },
        page,
        pageSize,
      };
      });
    }),

  // Чтение карточки — по тому же правилу, что и список выше.
  getById: managementQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const db       = getDb();
      const tenantId = ctx.tenant.id;
      const [shop]   = await db.select({
        id: shops.id, name: shops.name, ownerName: shops.ownerName, phone: shops.phone,
        address: shops.address, city: shops.city, district: shops.district,
        photoUrl: photoRef("shop", shops.id, shops.photoUrl, shops.updatedAt), gpsLat: shops.gpsLat, gpsLng: shops.gpsLng,
        debt: shops.debt, status: shops.status, agentId: shops.agentId,
        notes: shops.notes, createdAt: shops.createdAt,
        taxId: shops.taxId, vatPayer: shops.vatPayer,
        /*
          Лимит и отсрочка — для формы правки: без них поле открывалось
          пустым, и директор не видел, что уже стоит у магазина.
        */
        creditLimit: shops.creditLimit, paymentGraceDays: shops.paymentGraceDays,
      }).from(shops)
        .where(and(eq(shops.id, input.id), eq(shops.tenantId, tenantId)))
        .limit(1);
      if (!shop) return null;

      const [agentResult, recentOrders, paymentHistory] = await Promise.all([
        db.select({ id: users.id, name: users.name, email: users.email })
          .from(users).where(and(eq(users.id, shop.agentId ?? 0), eq(users.tenantId, tenantId))).limit(1),
        db.select({ id: orders.id, orderNumber: orders.orderNumber, total: orders.total, status: orders.status, createdAt: orders.createdAt })
          .from(orders).where(and(eq(orders.shopId, shop.id), eq(orders.tenantId, tenantId))).orderBy(desc(orders.createdAt)).limit(20),
        db.select({ id: payments.id, amount: payments.amount, type: payments.type, notes: payments.notes, createdAt: payments.createdAt })
          .from(payments)
          .where(and(eq(payments.shopId, shop.id), eq(payments.tenantId, tenantId))).orderBy(desc(payments.createdAt)).limit(20),
      ]);

      return { ...shop, agent: agentResult[0] ?? null, recentOrders, paymentHistory };
    }),

  create: operatorQuery
    .input(z.object({
      name:     z.string().min(1),
      ownerName: z.string().optional(),
      phone:    z.string().optional(),
      address:  z.string().optional(),
      city:     z.string().optional(),
      district: z.string().optional(),
      photoUrl: z.string().max(2_800_000, "Файл слишком большой (макс. 2 МБ)").refine(isSafePhotoValue, PHOTO_VALUE_ERROR).optional(),
      gpsLat:   z.preprocess(v => (v === "" ? undefined : v), z.string().optional()),
      gpsLng:   z.preprocess(v => (v === "" ? undefined : v), z.string().optional()),
      telegramLink: z.string().optional(),
      agentId:  z.number().optional(),
      territoryId: z.number().optional(),
      notes:    z.string().optional(),
      // ИНН (9 цифр) или ПИНФЛ (14) и признак плательщика НДС — для ЭСФ и 1С.
      taxId:    taxIdInput,
      vatPayer: vatPayerInput,
    }))
    .mutation(async ({ input, ctx }) => {
      const db = getDb();
      await assertTenantOwnsRefs(db, ctx.tenant.id, { agentId: input.agentId, territoryId: input.territoryId });

      // Parse GPS from Telegram link if provided and no manual GPS
      let gpsLat = input.gpsLat;
      let gpsLng = input.gpsLng;
      if (input.telegramLink && !gpsLat && !gpsLng) {
        const parsed = parseLocationFromUrl(input.telegramLink);
        if (parsed) {
          gpsLat = parsed.lat.toFixed(8);
          gpsLng = parsed.lng.toFixed(8);
        }
      }

      const sanitized = {
        ...input,
        name: sanitizeString(input.name),
        ownerName: input.ownerName ? sanitizeString(input.ownerName) : undefined,
        address: input.address ? sanitizeString(input.address) : undefined,
        city: input.city ? sanitizeString(input.city) : undefined,
        district: input.district ? sanitizeString(input.district) : undefined,
        notes: input.notes ? sanitizeString(input.notes) : undefined,
        gpsLat,
        gpsLng,
      };
      // Remove telegramLink from DB insert (not a DB column)
      const { telegramLink: _, ...dbData } = sanitized;
      const [result] = await db.insert(shops).values({ ...dbData, tenantId: ctx.tenant.id, debt: "0.00", status: "active" });
      const shopId = Number(result.insertId);

      // Auto-assign territory by GPS if no territoryId was provided
      if (gpsLat && gpsLng && !input.territoryId) {
        const allTerritories = await db.select({
          id: territories.id,
          centerLat: territories.centerLat,
          centerLng: territories.centerLng,
          radiusKm: territories.radiusKm,
        }).from(territories).where(eq(territories.tenantId, ctx.tenant.id));

        for (const terr of allTerritories) {
          if (!terr.centerLat || !terr.centerLng) continue;
          const dist = haversineKm(Number(gpsLat), Number(gpsLng), Number(terr.centerLat), Number(terr.centerLng));
          if (dist <= Number(terr.radiusKm ?? 10)) {
            await db.update(shops).set({ territoryId: terr.id }).where(eq(shops.id, shopId));
            break;
          }
        }
      }

      cache.invalidatePrefix(`shops:${ctx.tenant.id}`);
      cache.invalidate(CacheKeys.shopCities(ctx.tenant.id));
      return { id: shopId };
    }),

  update: operatorQuery
    .input(z.object({
      id:       z.number(),
      name:     z.string().min(1).optional(),
      ownerName: z.string().optional(),
      phone:    z.string().optional(),
      address:  z.string().optional(),
      city:     z.string().optional(),
      district: z.string().optional(),
      photoUrl: z.string().max(2_800_000, "Файл слишком большой (макс. 2 МБ)").refine(isSafePhotoValue, PHOTO_VALUE_ERROR).nullable().optional(),
      gpsLat:   z.preprocess(v => (v === "" ? undefined : v), z.string().optional()),
      gpsLng:   z.preprocess(v => (v === "" ? undefined : v), z.string().optional()),
      agentId:  z.number().optional(),
      territoryId: z.number().nullable().optional(),
      notes:    z.string().optional(),
      status:   z.enum(["active", "inactive"]).optional(),
      // Пусто или null — снять лимит. Строкой, как все деньги в API.
      creditLimit: z.preprocess(v => (v === "" ? null : v), z.string().regex(/^\d+(\.\d{1,2})?$/, "Лимит — неотрицательное число").nullable().optional()),
      /*
        Своя отсрочка оплаты, дней (services/overdue-hold.ts). Пусто или null —
        как у организации. Из формы приходит строкой — число из неё здесь.
      */
      paymentGraceDays: z.preprocess(
        v => (v === "" || v === null ? null : typeof v === "string" ? Number(v.trim()) : v),
        z.number("Отсрочка — целое число дней").int("Отсрочка — целое число дней").min(0, "Отсрочка — от 0 до 365 дней").max(365, "Отсрочка — от 0 до 365 дней").nullable().optional(),
      ),
      // Пусто — стереть. Формат — contracts/tax-requisites.ts.
      taxId:    taxIdInput,
      vatPayer: vatPayerInput,
    }))
    .mutation(async ({ input, ctx }) => {
      const { id, ...data } = input;
      const sanitized: Record<string, unknown> = { ...data };
      if (typeof data.name === "string") sanitized.name = sanitizeString(data.name);
      if (typeof data.ownerName === "string") sanitized.ownerName = sanitizeString(data.ownerName);
      if (typeof data.address === "string") sanitized.address = sanitizeString(data.address);
      if (typeof data.city === "string") sanitized.city = sanitizeString(data.city);
      if (typeof data.district === "string") sanitized.district = sanitizeString(data.district);
      if (typeof data.notes === "string") sanitized.notes = sanitizeString(data.notes);

      // Skip update if no fields to set
      if (Object.keys(sanitized).length === 0) return { success: true };

      await assertTenantOwnsRefs(getDb(), ctx.tenant.id, { agentId: data.agentId, territoryId: data.territoryId });

      // Кредитный лимит решает, отпустят ли магазину в долг; смена — в той же
      // транзакции, что и след о ней.
      await getDb().transaction(async (tx) => {
        const [before] = await tx.select({ creditLimit: shops.creditLimit, paymentGraceDays: shops.paymentGraceDays, name: shops.name })
          .from(shops).where(and(eq(shops.id, id), eq(shops.tenantId, ctx.tenant.id))).for("update").limit(1);
        if (!before) throw new Error("Магазин не найден");
        await tx.update(shops).set(sanitized)
          .where(and(eq(shops.id, id), eq(shops.tenantId, ctx.tenant.id)));
        const changed = changedFields(before, sanitized, ["creditLimit"]);
        if (Object.keys(changed).length > 0) {
          await recordAudit(tx as unknown as ReturnType<typeof getDb>, {
            ...auditActor(ctx), action: "shop.credit_limit_changed", targetType: "shop", targetId: id,
            meta: { shop: before.name, ...changed.creditLimit },
          }, { strict: true });
        }
        // Отсрочка решает, когда долг магазина станет просрочкой, — тоже след.
        const grace = changedFields(before, sanitized, ["paymentGraceDays"]);
        if (grace.paymentGraceDays) {
          await recordAudit(tx as unknown as ReturnType<typeof getDb>, {
            ...auditActor(ctx), action: "shop.payment_grace_changed", targetType: "shop", targetId: id,
            meta: { shop: before.name, ...grace.paymentGraceDays },
          }, { strict: true });
        }
      });
      cache.invalidatePrefix(`shops:${ctx.tenant.id}`);
      cache.invalidate(CacheKeys.shopCities(ctx.tenant.id));
      return { success: true };
    }),

  // SECURITY FIX 1.4: Block deletion if shop has linked orders or payments
  //
  // Nine tables carry a restrict FK on shops.id (orders, payments,
  // dailyPlans, returns, visitSchedules, salesTargets, priceListAssignments,
  // visitReports, debtReminders), and pre-checking each by name is exactly
  // the kind of list that goes stale the next time someone adds a table that
  // references a shop. Attempt the hard delete and let MySQL's own FK
  // constraint be the source of truth — same pattern as product-router.ts's
  // delete — falling back to soft-delete only on a genuine FK violation.
  /*
    Журнал задолженности по всем точкам: кто когда взял в долг и кто заплатил.

    Акт сверки отвечает про ОДИН магазин. Про все сразу ответа не было: «Долги
    магазинов» и «Дебиторка» показывают остаток на сейчас, и ни один отчёт не
    говорил, КОГДА это случилось. Чтобы увидеть, приходилось открывать карточки
    по одной.

    supervisorQuery — как у соседнего отчёта о долгах: это сводка по всей сети,
    и смотрят её те же, кто отвечает за деньги.
  */
  debtJournal: supervisorQuery
    .input(z.object({
      dateFrom: z.string().optional(),
      dateTo: z.string().optional(),
      agentId: z.number().optional(),
      territoryId: z.number().optional(),
      shopId: z.number().optional(),
      search: z.string().max(120).optional(),
      kind: z.enum(["order", "payment", "debt", "return"]).optional(),
      page: z.number().min(1).default(1),
      pageSize: z.number().min(1).max(500).default(50),
      /** Выгрузка в файл: весь набор под фильтрами, без страниц. */
      all: z.boolean().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const { page, pageSize, all, ...filters } = input;
      // Дни — ташкентские и целиком, как в акте сверки: new Date("2026-10-31")
      // давал пять утра, и движения последнего дня в отчёт не попадали.
      const period = statementBounds(filters.dateFrom, filters.dateTo);
      // Было: каждый листок собирал заново до 60 000 строк в памяти Node.
      // Теперь: под кэшем лежит собранный набор, ключ — фильтры БЕЗ
      // page/pageSize, страница режется снаружи: сорок страниц и реестр
      // отчётов (pageSize 500) делят один проход по базе.
      // ponytail: в кэше весь набор (до 60k строк ≈ 5–10 МБ JSON на ключ);
      // если Redis начнёт пухнуть — кэшировать только id+date и дочитывать
      // страницу из базы.
      const collected = await reportCached(ctx.tenant.id, "shop.debtJournal", filters, ReportTTL.minute,
        () => collectDebtJournal(ctx.tenant.id, {
          from: period.from,
          to: period.to,
          agentId: filters.agentId,
          territoryId: filters.territoryId,
          shopId: filters.shopId,
          search: filters.search,
          kind: filters.kind,
        }));
      return all ? wholeDebtJournal(collected) : paginateDebtJournal(collected, page, pageSize);
    }),

  /*
    Акт сверки: откуда взялось число долга.

    Прежде на этот вопрос отвечать было нечем. В карточке стоял блок «История
    платежей» — пять строк из таблицы payments, без отгрузок, без возвратов и
    без остатка после каждой строки. Спор о долге решается бумагой, которую
    подписывают обе стороны; у поставщиков такая бумага в системе была, у
    магазинов — нет.

    Права те же, что у чтения карточки: акт показывает ровно то, что и так
    видно в ней, только собранным в документ.
  */
  statement: managementQuery
    .input(z.object({
      shopId: z.number(),
      from: z.string().optional(),
      to: z.string().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const { from, to } = statementBounds(input.from, input.to);
      const result = await shopStatement(ctx.tenant.id, input.shopId, from, to);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Магазин не найден" });
      return result;
    }),

  /*
    Что за точкой числится — чтобы окно подтверждения говорило правду.

    Раньше оно обещало «данные будут удалены безвозвратно» независимо от того,
    что произойдёт на самом деле, а произойти могло одно из двух. Теперь экран
    спрашивает заранее и показывает, чем именно рискует человек.
  */
  trace: managementQuery
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const trace = await shopTrace(ctx.tenant.id, input.id);
      if (!trace) throw new TRPCError({ code: "NOT_FOUND", message: "Магазин не найден" });
      return trace;
    }),

  /** Убрать точки из работы. История цела, долг цел, действие обратимо. */
  archive: operatorQuery.use(can("shops.delete"))
    .input(z.object({
      ids: z.array(z.number()).min(1).max(500),
      reason: z.string().max(200).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const result = await archiveShops(tenantId, input.ids, ctx.user.id, input.reason);
      cache.invalidatePrefix(`shops:${tenantId}`);
      cache.invalidate(CacheKeys.shopCities(tenantId));
      return result;
    }),

  /** Вернуть точку в работу. */
  restore: operatorQuery.use(can("shops.delete"))
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const ok = await restoreShop(tenantId, input.id);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Магазин не найден или уже в работе" });
      cache.invalidatePrefix(`shops:${tenantId}`);
      cache.invalidate(CacheKeys.shopCities(tenantId));
      return { success: true };
    }),

  /*
    Стереть точку насовсем — исправление ошибки ввода, а не житейское событие.

    Разрешено ровно тогда, когда стирать нечего: на точку не ссылается ни одна
    запись. Так убирают дубли, наплодившиеся от повторного тапа по «Создать» до
    появления ключа попытки, — и только их.
  */
  deleteForever: operatorQuery.use(can("shops.delete"))
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      try {
        await deleteShopForever(tenantId, input.id);
      } catch (err) {
        if (err instanceof ShopHasHistoryError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: err.message });
        }
        throw err;
      }
      cache.invalidatePrefix(`shops:${tenantId}`);
      cache.invalidate(CacheKeys.shopCities(tenantId));
      return { success: true };
    }),

  addPayment: operatorQuery.use(can("payments.accept"))
    .input(z.object({
      shopId: z.number(),
      amount: z.string().refine(v => /^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0, "Неверный формат суммы"),
      type:   z.enum(["payment", "debt"]).default("payment"),
      paymentMethod: z.enum(["cash", "card", "transfer"]).default("cash"),
      notes:  z.string().optional(),
      // Метка одной попытки оплаты, одинаковая у всех её повторов. Клиент
      // выдаёт её один раз на открытую форму, поэтому повторная отправка —
      // сорванная связь, второй клик, две вкладки — приходит с той же меткой
      // и не списывает долг второй раз.
      idempotencyKey: z.string().min(8).max(100).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      return PaymentService.addPayment(ctx.db, ctx.tenant.id, {
        ...input,
        createdBy: ctx.user.id,
      });
    }),

  /** Сторно платежа — тем же правом, что и приём денег. */
  reversePayment: operatorQuery.use(can("payments.accept"))
    .input(z.object({ paymentId: z.number().int().positive(), reason: z.string().min(3).max(300) }))
    .mutation(async ({ input, ctx }) => {
      return PaymentService.reverse(ctx.db, ctx.tenant.id, {
        paymentId: input.paymentId, reason: input.reason,
        actor: { id: ctx.user.id, name: ctx.user.name, role: ctx.user.role },
      });
    }),

  uploadPhoto: operatorQuery
    .input(z.object({
      shopId:  z.number(),
      dataUrl: z.string().refine(isSafePhotoValue, PHOTO_VALUE_ERROR).max(5_000_000, "Файл слишком большой (макс. 4 МБ)"),
    }))
    .mutation(async ({ input, ctx }) => {
      const { env } = await import("./lib/env");
      const isS3 = !!(env.s3Bucket && env.s3AccessKey && env.s3SecretKey);
      let photoUrl = input.dataUrl;
      if (isS3) {
        const match = input.dataUrl.match(/^data:image\/(\w+);base64,(.+)$/);
        if (match) {
          const { PutObjectCommand } = await import("@aws-sdk/client-s3");
          const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
          const buffer = Buffer.from(match[2], "base64");
          const key = `shops/${ctx.tenant.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          const s3 = await s3Client();
          await s3.send(new PutObjectCommand({ Bucket: env.s3Bucket!, Key: key, Body: buffer, ContentType: `image/${ext === "jpg" ? "jpeg" : ext}` }));
          photoUrl = publicUrl(key);
        }
      }
      await getDb().update(shops)
        .set({ photoUrl })
        .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, ctx.tenant.id)));
      return { success: true };
    }),

  // Города и районы — фильтры списка магазинов, открыты тем же, кому открыт
  // shop.list (руководитель, оператор, супервайзер). Стояли под supervisorQuery,
  // и у оператора список районов на «Магазинах» приходил отказом.
  cities: managementQuery.query(async ({ ctx }) => {
    const tenantId = ctx.tenant.id;
    const cacheKey = CacheKeys.shopCities(tenantId);
    const cached = cache.get<string[]>(cacheKey);
    if (cached) return cached;

    const results = await getDb().select({ city: shops.city })
      .from(shops).where(eq(shops.tenantId, tenantId)).groupBy(shops.city);
    const cities = results.map(r => r.city).filter(Boolean);
    cache.set(cacheKey, cities, CacheTTL.categories);
    return cities;
  }),

  districts: managementQuery
    .input(z.object({ city: z.string().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const tenantId = ctx.tenant.id;
      const cacheKey = CacheKeys.shopDistricts(tenantId, input?.city);
      const cached = cache.get<string[]>(cacheKey);
      if (cached) return cached;

      const conditions = [eq(shops.tenantId, tenantId)];
      if (input?.city) conditions.push(eq(shops.city, input.city));
      const results = await getDb().select({ district: shops.district })
        .from(shops).where(and(...conditions)).groupBy(shops.district);
      const districts = results.map(r => r.district).filter(Boolean);
      cache.set(cacheKey, districts, CacheTTL.categories);
      return districts;
    }),

  // ── Debt Details (for invoice printing) ─────────────────────────────────────
  // Долг и история оплат магазина — тем же, кому открыт сам магазин
  // (руководитель, оператор, супервайзер): оператор принимает оплату по
  // магазину, а блок «Деньги» у него приходил отказом (прогон 20.09.2026).
  getDebtDetails: managementQuery
    .input(z.object({ shopId: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const tenantId = ctx.tenant.id;

      const [shop] = await db.select({
        id: shops.id, name: shops.name, debt: shops.debt,
      }).from(shops)
        .where(and(eq(shops.id, input.shopId), eq(shops.tenantId, tenantId)))
        .limit(1);
      if (!shop) throw new Error("Магазин не найден");

      const paymentHistory = await PaymentService.getPaymentHistoryRange(db, tenantId, input.shopId, 30);

      const debtAmount = Number(shop.debt);
      let debtStatus: "paid" | "low" | "medium" | "high" | "critical" = "paid";
      if (debtAmount > 1_000_000) debtStatus = "critical";
      else if (debtAmount > 500_000) debtStatus = "high";
      else if (debtAmount > 0) debtStatus = "low";

      return {
        shopId: shop.id,
        shopName: shop.name,
        currentDebt: shop.debt,
        debtAmount,
        debtStatus,
        paymentHistory,
      };
    }),

  /*
    Отчёт по долгам магазинов жил здесь второй ручкой и не вызывался
    ниоткуда: страница отчётов показывает analytics.debtReport, который
    отвечает на тот же вопрос.
  */});
