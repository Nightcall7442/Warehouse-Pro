/**
 * Public REST API — validates API keys and exposes REST endpoints.
 * Only accessible to Exclusive tier tenants.
 */
import { Hono } from "hono";

/** Размер страницы: целое от 1 до 200; мусор («abc», отрицательное) — 50, а не NaN в LIMIT и 500 дежурному (аудит 20.09.2026). */
export const pageLimit = (q: string | undefined) => { const n = parseInt(q ?? "", 10); return Number.isFinite(n) && n > 0 ? Math.min(n, 200) : 50; };
import { getDb } from "./queries/connection";
import { apiKeys, tenants, products, orders, orderItems, warehouseStock, shops } from "../db/schema";
import { eq, and, desc, sql } from "drizzle-orm";
import { createHash } from "crypto";
import { checkRateLimit as sharedCheckRateLimit } from "./lib/rate-limit";
import { hasSubscriptionAccess } from "./lib/feature-gating";
import { planHas, type PlanKey } from "../contracts/constants";
import { ordersV1 } from "./public/orders-v1";

/** What the API-key middleware below puts on the context for every route. */
type PublicApiVariables = {
  tenantId: number;
  scopes: string[];
  /** Организация помечена песочницей — см. разбор у заголовка ответа ниже. */
  sandbox: boolean;
  /* Номер ключа — для журнала выгрузок. Сам ключ и его отпечаток дальше
     middleware не идут: в журнал они попасть не должны ни при какой ошибке. */
  apiKeyId: number | null;
};

const app = new Hono<{ Variables: PublicApiVariables }>();

// ── API Key validation middleware ─────────────────────────────────────────────
app.use("*", async (c, next) => {
  const authHeader = c.req.header("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return c.json({ error: "Missing or invalid Authorization header. Use: Authorization: Bearer wp_live_..." }, 401);
  }
  const rawKey = authHeader.slice(7);
  const keyHash = createHash("sha256").update(rawKey).digest("hex");

  const db = getDb();
  const [key] = await db.select().from(apiKeys).where(eq(apiKeys.keyHash, keyHash)).limit(1);

  if (!key) return c.json({ error: "Invalid API key" }, 401);
  if (key.status !== "active") return c.json({ error: "API key is suspended" }, 403);
  if (key.expiresAt && new Date(key.expiresAt) < new Date()) return c.json({ error: "API key has expired" }, 403);

  // Rate limit (using shared Redis-backed limiter)
  // await matters: checkRateLimit is async, and `!promise` is always false —
  // without it this branch never ran and every key's configured rateLimit was
  // decoration.
  // Не выше 1000 в минуту — и для ключей, выпущенных до предела в api-key-router.
  if (!(await sharedCheckRateLimit(keyHash, { windowMs: 60_000, limit: Math.min(key.rateLimit, 1000), namespace: "public-api" }))) {
    /*
      Retry-After ЗАГОЛОВКОМ, а не только в теле.

      Тело читает человек, а пауза нужна машине: клиенты, которые честно ждут
      перед повтором (и интеграция BEKDRINKS в их ТЗ прямо это обещает), берут
      значение из заголовка. Без него добросовестный клиент либо бьётся в
      стену, либо придумывает паузу сам.
    */
    return c.json({ error: "Rate limit exceeded", retryAfter: 60 }, 429, { "Retry-After": "60" });
  }

  // ── Состояние организации, которой принадлежит ключ ────────────────────────
  //
  // Ключ проверялся сам по себе: жив, не просрочен, укладывается в лимит. Про
  // организацию не спрашивали ничего, и поэтому отключить неплательщика было
  // фактически нельзя. Веб и мобильное приложение закрываются двумя разными
  // калитками — withSubscriptionGate в tRPC и проверка tenants.status в
  // authenticateRequest, — а этот вход стоял мимо обеих: подписка кончилась,
  // суперадмин поставил status='suspended', сотрудники видят экран оплаты, а
  // GET /api/v1/orders с тем же ключом продолжает бессрочно отдавать заказы,
  // остатки и магазины.
  //
  // Проверка стоит здесь, в общем middleware, а не в каждом маршруте: новый
  // маршрут ниже закрывается сам, забыть его нельзя.
  const [tenant] = await db.select({ status: tenants.status, plan: tenants.plan, isSandbox: tenants.isSandbox })
    .from(tenants).where(eq(tenants.id, key.tenantId)).limit(1);

  if (!tenant || tenant.status !== "active") {
    return c.json({ error: "Organisation is suspended. Contact support." }, 403);
  }

  // API продаётся как возможность тарифа Exclusive (см. заголовок файла и
  // список возможностей тарифа на экране оплаты). Ключ при этом выписывается
  // на любом тарифе, включая trial: apiKey.create тариф не смотрит. Пока это
  // так, единственное место, где тариф вообще проверяется, — вот это.
  if (!planHas(tenant.plan as PlanKey, "api")) {
    return c.json({ error: "Public API is not included in your current plan. Switch to Standard to use it." }, 403);
  }

  // 402, а не 403: подписку продлевают, а не выпрашивают права. По коду
  // интегратор отличает «заплатите» от «вам сюда нельзя» без разбора текста.
  if (!(await hasSubscriptionAccess(key.tenantId))) {
    return c.json({ error: "Subscription expired. Renew to continue using the API." }, 402);
  }

  // Update last used
  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id));

  // Set context
  c.set("tenantId", key.tenantId);
  c.set("scopes", key.scopes.split(","));
  c.set("sandbox", !!tenant.isSandbox);
  c.set("apiKeyId", Number(key.id));
  await next();

  /*
    ── Каждый ответ песочницы назван песочницей ──────────────────────────────

    Заголовок, а не поле в теле: тело у каждого маршрута своё, а забыть его в
    одном из них — значит однажды отдать выдуманные числа без пометки.
    Заголовок ставится здесь, после обработчика, и покрывает всё, включая
    отказы.

    Зачем вообще: ключ песочницы живёт в настройках у чужой стороны рядом с
    боевым. Перепутать их — это отчёт заказчику по выдуманным заказам, и
    заметить подмену по самим числам нельзя: они выглядят как настоящие.
    Поэтому среда названа в каждом ответе, а не только при выдаче ключа.
  */
  c.header("X-Warehouse-Environment", tenant.isSandbox ? "sandbox" : "production");
});

/*
  ── Запись сюда не ходит ───────────────────────────────────────────────────

  Пункт 17-F приёмки требует, чтобы в песочнице отвергались попытки записи. В
  этой выгрузке их отвергать нечем: писать через неё нельзя нигде и никому,
  все маршруты — чтение. Значит, ответ обязан быть внятным, а не «404, такого
  адреса нет»: получатель, пробующий POST, должен прочесть, что дело не в
  адресе.

  Стоит ПЕРЕД маршрутами и ловит любой метод, кроме безопасных: новый маршрут
  ниже закрывается сам, забыть его нельзя. За тем, что записывающих маршрутов
  не появилось, следит отдельная проверка (public-api-is-read-only).
*/
app.use("*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    return c.json({
      error: "This API is read-only. Orders and stock are changed in Warehouse Pro itself.",
    }, 405, { Allow: "GET, HEAD" });
  }
  await next();
});

// ── Scope check helper ───────────────────────────────────────────────────────
function requireScope(scopes: string[], required: string): boolean {
  return scopes.includes("read") || scopes.includes(required);
}

/*
  Что видит интегратор — списком, а не select() всей строки.

  select() отдавал наружу всё, что лежит в таблице, и закупочная цена товара
  (costPrice) и позиции уходила по ключу API любому интегратору: он видел
  маржу дистрибьютора. Новая колонка в таблице тоже уходила бы сама. Теперь
  наружу идёт только перечисленное здесь; закупочной цены в списках нет и
  быть не должно — стережёт api/__tests__/public-api-no-cost.test.ts.
*/
const PUBLIC_PRODUCT = {
  id: products.id, tenantId: products.tenantId, code: products.code, barcode: products.barcode,
  name: products.name, category: products.category, unitPrice: products.unitPrice, unit: products.unit,
  unitWeight: products.unitWeight, packSize: products.packSize, packLabel: products.packLabel,
  ikpu: products.ikpu, packageCode: products.packageCode, vatRate: products.vatRate,
  description: products.description, photoUrl: products.photoUrl, reorderPoint: products.reorderPoint,
  status: products.status, createdAt: products.createdAt, updatedAt: products.updatedAt,
};

const PUBLIC_ORDER = {
  id: orders.id, orderNumber: orders.orderNumber, status: orders.status,
  total: orders.total, subtotal: orders.subtotal, discount: orders.discount,
  shopId: orders.shopId, agentId: orders.agentId, notes: orders.notes,
  createdAt: orders.createdAt,
};

const PUBLIC_ORDER_ITEM = {
  id: orderItems.id, orderId: orderItems.orderId, productId: orderItems.productId,
  quantity: orderItems.quantity, unitPrice: orderItems.unitPrice, subtotal: orderItems.subtotal,
  priceListId: orderItems.priceListId, deliveredQuantity: orderItems.deliveredQuantity,
  returnReason: orderItems.returnReason, returnPhotos: orderItems.returnPhotos, createdAt: orderItems.createdAt,
};

// ══════════════════════════════════════════════════════════════════════════════
// PRODUCTS
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/v1/products — list products */
app.get("/products", async (c) => {
  const tenantId = c.get("tenantId");
  const scopes = c.get("scopes");
  if (!requireScope(scopes, "products")) return c.json({ error: "Scope 'products' required" }, 403);

  const db = getDb();
  const limit = pageLimit(c.req.query("limit"));
  const offset = Number(c.req.query("offset") ?? 0);

  const rows = await db.select(PUBLIC_PRODUCT).from(products)
    .where(eq(products.tenantId, tenantId))
    .orderBy(desc(products.createdAt))
    .limit(limit).offset(offset);

  const [{ count }] = await db.select({ count: sql<number>`count(*)` })
    .from(products).where(eq(products.tenantId, tenantId));

  return c.json({ data: rows, total: count, limit, offset });
});

/** GET /api/v1/products/:id — get product by ID */
app.get("/products/:id", async (c) => {
  const tenantId = c.get("tenantId");
  const scopes = c.get("scopes");
  if (!requireScope(scopes, "products")) return c.json({ error: "Scope 'products' required" }, 403);

  const db = getDb();
  const id = Number(c.req.param("id"));
  const [row] = await db.select(PUBLIC_PRODUCT).from(products)
    .where(and(eq(products.id, id), eq(products.tenantId, tenantId))).limit(1);
  if (!row) return c.json({ error: "Product not found" }, 404);
  return c.json({ data: row });
});

// ══════════════════════════════════════════════════════════════════════════════
// ORDERS
// ══════════════════════════════════════════════════════════════════════════════

app.route("/orders", ordersV1);

/*
  Список заказов переехал в api/public/orders-v1.ts.

  Здесь он листался смещением (`limit`/`offset`), и приёмку интеграции это не
  проходит в принципе: пока идёт выгрузка, приходят новые заказы, смещение
  сдвигает всё следующее — одна строка теряется, другая приходит дважды. В
  новом обработчике набор фиксируется снимком, а листание идёт курсором по
  неизменяемому идентификатору.
*/

/** GET /api/v1/orders/:id — get order with items */
app.get("/orders/:id", async (c) => {
  const tenantId = c.get("tenantId");
  const scopes = c.get("scopes");
  if (!requireScope(scopes, "orders")) return c.json({ error: "Scope 'orders' required" }, 403);

  const db = getDb();
  const id = Number(c.req.param("id"));
  const [order] = await db.select(PUBLIC_ORDER).from(orders)
    .where(and(eq(orders.id, id), eq(orders.tenantId, tenantId))).limit(1);
  if (!order) return c.json({ error: "Order not found" }, 404);

  // Форма строки прежняя — { order_items, orders }, как отдавал join, — но
  // колонки перечислены: без закупочной цены позиции и без служебных полей
  // заказа.
  const items = await db.select({ order_items: PUBLIC_ORDER_ITEM, orders: PUBLIC_ORDER }).from(orderItems)
    .innerJoin(orders, eq(orderItems.orderId, orders.id))
    .where(and(eq(orderItems.orderId, id), eq(orders.tenantId, tenantId)));
  return c.json({ data: { ...order, items } });
});

// ══════════════════════════════════════════════════════════════════════════════
// STOCK
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/v1/stock — list stock levels */
app.get("/stock", async (c) => {
  const tenantId = c.get("tenantId");
  const scopes = c.get("scopes");
  if (!requireScope(scopes, "stock")) return c.json({ error: "Scope 'stock' required" }, 403);

  const db = getDb();
  const limit = pageLimit(c.req.query("limit"));
  const offset = Number(c.req.query("offset") ?? 0);

  // Без машин: их товар уже уехал с курьером, внешней системе его не продать.
  const { notInVan } = await import("./services/reorder");
  const where = and(eq(warehouseStock.tenantId, tenantId), notInVan(tenantId));
  const rows = await db.select().from(warehouseStock)
    .where(where)
    .limit(limit).offset(offset);

  const [{ count }] = await db.select({ count: sql<number>`count(*)` })
    .from(warehouseStock).where(where);

  return c.json({ data: rows, total: count, limit, offset });
});

// ══════════════════════════════════════════════════════════════════════════════
// SHOPS
// ══════════════════════════════════════════════════════════════════════════════

/** GET /api/v1/shops — list shops */
app.get("/shops", async (c) => {
  const tenantId = c.get("tenantId");
  const scopes = c.get("scopes");
  if (!requireScope(scopes, "shops")) return c.json({ error: "Scope 'shops' required" }, 403);

  const db = getDb();
  const limit = pageLimit(c.req.query("limit"));
  const offset = Number(c.req.query("offset") ?? 0);

  const rows = await db.select().from(shops)
    .where(eq(shops.tenantId, tenantId))
    .limit(limit).offset(offset);

  const [{ count }] = await db.select({ count: sql<number>`count(*)` })
    .from(shops).where(eq(shops.tenantId, tenantId));

  return c.json({ data: rows, total: count, limit, offset });
});

// ══════════════════════════════════════════════════════════════════════════════
// HEALTH
// ══════════════════════════════════════════════════════════════════════════════

app.get("/health", (c) => c.json({
  status: "ok",
  version: "v1",
  // Та же примета, что и в заголовке: проверка связи — первое, что делает
  // интегратор, и она должна сразу сказать, куда он попал.
  environment: c.get("sandbox") ? "sandbox" : "production",
}));

export default app;
