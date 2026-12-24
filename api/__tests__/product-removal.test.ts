/**
 * Удаление товаров и правка категорий.
 *
 * ── Что было ────────────────────────────────────────────────
 *
 *   · Удаление пачкой стирало остаток у товара, на который ссылаются
 *     документы: сам товар база удалить не давала и он только скрывался, а
 *     количество и бронь пропадали. Открытый заказ с ним списывать было не с
 *     чего. У одиночного удаления это починено давно, у пачки — нет.
 *   · Двести товаров исчезали без строки в журнале действий; переименование и
 *     удаление категории — тоже.
 *   · «напитки» → «Напитки»: ответ «Категория переименована», и ничего не
 *     менялось — принятым написанием находилось само старое имя.
 *   · Отказ удалить территорию приходил, когда её магазины уже остались без
 *     территории.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auditLog, products, shops, territories, warehouses, warehouseStock } from "@db/schema";
import { describeMeta } from "@contracts/audit-text";
import { PRODUCT_TEXT_MAX } from "@contracts/product-text";
import { memoryDb } from "./helpers/memory-db";

const TABLES = [auditLog, products, shops, territories, warehouses, warehouseStock];
let base = memoryDb(TABLES);
/** На кого ссылаются документы: таблица → номера строк. SQLite здесь внешних ключей не знает. */
let held = new Map<unknown, Set<number>>();
let broken = false;

type Any = Record<string, (...a: never[]) => unknown>;
/** Та же база, но удаление занятой строки отвергается так, как это делает MySQL через drizzle. */
function withForeignKeys(db: Any): Any {
  return new Proxy(db, {
    get(target, key: string) {
      if (key === "transaction") return (fn: (tx: Any) => unknown) => (target.transaction as (f: (tx: Any) => unknown) => unknown)(tx => fn(withForeignKeys(tx)));
      if (key !== "delete") return typeof target[key] === "function" ? target[key].bind(target) : target[key];
      return (table: unknown) => ({
        where: async (cond: unknown) => {
          const rows = await (target.select as () => { from: (t: unknown) => { where: (c: unknown) => Promise<{ id: number }[]> } })().from(table).where(cond);
          if (table === products && broken) throw new Error("Failed query: delete", { cause: Object.assign(new Error("Lost connection"), { code: "PROTOCOL_CONNECTION_LOST" }) });
          if (rows.some(r => held.get(table)?.has(r.id))) {
            throw new Error("Failed query: delete", { cause: Object.assign(new Error("Cannot delete or update a parent row: a foreign key constraint fails"), { code: "ER_ROW_IS_REFERENCED_2", errno: 1451 }) });
          }
          return (target.delete as (t: unknown) => { where: (c: unknown) => unknown })(table).where(cond);
        },
      });
    },
  });
}
vi.mock("../queries/connection", () => ({ getDb: () => withForeignKeys(base.db as unknown as Any) }));
vi.mock("../lib/feature-gating", () => ({ hasSubscriptionAccess: async () => true, checkSubscriptionAccess: async () => true, invalidateSubscriptionAccess: () => {} }));
vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../lib/redis", () => ({ getRedis: () => null, isRedisAvailable: () => false, subscribeChannel: () => false, publishChannel: () => {}, INSTANCE_ID: "t" }));

const ctx = (role = "operator") => ({
  req: new Request("http://localhost/"), resHeaders: new Headers(), db: base.db,
  user: { id: 7, tenantId: 1, role, status: "active", name: "Рахимова Шахноза", email: "o@t" },
  tenant: { id: 1, slug: "t", name: "T", plan: "trial", status: "active", settings: {} },
}) as never;
const goods = async () => (await import("../product-router")).productRouter.createCaller(ctx());
const stockOf = (id: number) => base.rows(warehouseStock).filter(s => s.product_id === id).map(s => [s.current_stock, s.reserved, s.available]);
const product = (id: number) => base.rows(products).find(p => p.id === id);
const journal = () => base.rows(auditLog).map(r => ({ action: r.action, label: r.target_label, by: r.actor_name, words: describeMeta(r.meta as never, "ru", r.target_label as string) }));

beforeEach(() => {
  base = memoryDb(TABLES);
  held = new Map([[products, new Set([1])]]);
  broken = false;
  base.put(warehouses, { id: 1, tenantId: 1, name: "Основной", isDefault: true, status: "active" });
  const put = (id: number, name: string, code: string, category: string | null, stock: string, reserved: string, tenantId = 1) => {
    base.put(products, { id, tenantId, name, code, category, unitPrice: "10.00", unit: "pcs", status: "active" });
    base.put(warehouseStock, { id, tenantId, warehouseId: 1, productId: id, currentStock: stock, reserved, available: String(Number(stock) - Number(reserved)) });
  };
  put(1, "Молоко", "MLK", "напитки", "40.00", "15.00");
  put(2, "Сок", "SOK", "напитки", "0.00", "0.00");
  put(3, "Хлеб", "HLB", "Выпечка", "5.00", "0.00");
  put(9, "Чужой", "ALN", "напитки", "3.00", "0.00", 2);
});

describe("удаление товаров", () => {
  it("пачкой: товар из заказов скрыт, а его остаток и бронь на месте; пустой — стёрт", async () => {
    expect(await (await goods()).bulkDelete({ ids: [1, 2] })).toEqual({ deleted: 1, softDeleted: 1, total: 2 });
    expect(product(1)?.status).toBe("inactive");
    expect(stockOf(1), "вместе со скрытым товаром пропал его остаток").toEqual([["40.00", "15.00", "25.00"]]);
    expect(product(2)).toBeUndefined();
    expect(stockOf(2)).toEqual([]);
    expect(product(3)?.status).toBe("active");
  });
  it("по одному — то же правило, и ответ говорит, что товар скрыт, а не стёрт", async () => {
    expect(await (await goods()).delete({ id: 1 })).toEqual({ success: true, hidden: true });
    expect(stockOf(1)).toEqual([["40.00", "15.00", "25.00"]]);
    expect(await (await goods()).delete({ id: 2 })).toEqual({ success: true, hidden: false });
    expect(product(2)).toBeUndefined();
  });
  it("в журнале — кто и какие товары удалил, одной строкой на пачку", async () => {
    await (await goods()).bulkDelete({ ids: [1, 2] });
    expect(journal()).toEqual([{ action: "product.deleted", label: null, by: "Рахимова Шахноза", words: "Товары: Молоко (MLK), Сок (SOK)" }]);
  });
  it("чужой товар не тронут, не посчитан и в журнал не попал", async () => {
    expect(await (await goods()).bulkDelete({ ids: [9, 2] })).toMatchObject({ deleted: 1, softDeleted: 0 });
    expect(product(9)?.status).toBe("active");
    expect(stockOf(9)).toHaveLength(1);
    expect(journal()[0].words).not.toContain("Чужой");
  });
  it("база упала посреди пачки — не тронуто ничего", async () => {
    broken = true;
    await expect((await goods()).bulkDelete({ ids: [2, 3] })).rejects.toThrow();
    expect([product(2)?.status, product(3)?.status]).toEqual(["active", "active"]);
    expect(stockOf(3), "остаток стёрт, а товар остался").toEqual([["5.00", "0.00", "5.00"]]);
    expect(journal()).toEqual([]);
  });
});

describe("категории", () => {
  const categories = () => Object.fromEntries(base.rows(products).map(p => [p.name, p.category]));
  it("«напитки» → «Напитки»: регистр меняется на самом деле, чужие товары не тронуты", async () => {
    expect(await (await goods()).renameCategory({ from: "напитки", to: " Напитки " })).toEqual({ success: true, category: "Напитки", products: 2 });
    expect(categories()).toEqual({ Молоко: "Напитки", Сок: "Напитки", Хлеб: "Выпечка", Чужой: "напитки" });
    expect(journal()).toEqual([{ action: "product.category_renamed", label: "Напитки", by: "Рахимова Шахноза", words: "напитки → Напитки · Товары: 2" }]);
  });
  it("имя занято — категории сливаются под принятым написанием", async () => {
    expect(await (await goods()).renameCategory({ from: "напитки", to: "ВЫПЕЧКА" })).toMatchObject({ category: "Выпечка", products: 2 });
    expect(categories()).toMatchObject({ Молоко: "Выпечка", Сок: "Выпечка", Хлеб: "Выпечка" });
  });
  it("пустое и слишком длинное имя — отказ словами, в базе ничего", async () => {
    await expect((await goods()).renameCategory({ from: "напитки", to: "   " })).rejects.toThrow("Название категории не может быть пустым");
    await expect((await goods()).renameCategory({ from: "напитки", to: "я".repeat(101) })).rejects.toThrow("Название категории — не длиннее 100 символов");
    expect(categories()).toMatchObject({ Молоко: "напитки" });
    expect(journal()).toEqual([]);
  });
  it("удалили категорию — товары остались, просто без неё, и в журнале есть запись", async () => {
    expect(await (await goods()).deleteCategory({ category: "напитки" })).toEqual({ success: true, products: 2 });
    expect(categories()).toEqual({ Молоко: null, Сок: null, Хлеб: "Выпечка", Чужой: "напитки" });
    expect(journal()).toEqual([{ action: "product.category_deleted", label: "напитки", by: "Рахимова Шахноза", words: "Товары: 2" }]);
  });
});

it("пределы текста — те же, что у столбцов таблицы", () => {
  for (const field of ["code", "barcode", "name", "category", "packLabel"] as const) {
    expect([field, products[field].getSQLType()]).toEqual([field, `varchar(${PRODUCT_TEXT_MAX[field]})`]);
  }
  expect(products.description.getSQLType()).toBe("text");
  expect(PRODUCT_TEXT_MAX.description * 4).toBeLessThan(65_535);
});

describe("удаление территории", () => {
  const territory = async () => (await import("../territory-router")).territoryRouter.createCaller(ctx("ceo"));
  beforeEach(() => {
    base.put(territories, { id: 4, tenantId: 1, name: "Центр" });
    base.put(shops, { id: 1, tenantId: 1, name: "Хумо", status: "active", debt: "0.00", territoryId: 4 });
  });
  it("за ней закреплён агент — отказ, и магазины остаются при ней", async () => {
    held.set(territories, new Set([4]));
    await expect((await territory()).delete({ id: 4 })).rejects.toThrow("Невозможно удалить территорию");
    expect(base.rows(territories)).toHaveLength(1);
    expect(base.rows(shops)[0].territory_id, "территория на месте, а магазины уже без неё").toBe(4);
  });
  it("не держит никто — удалена, магазины без территории", async () => {
    await (await territory()).delete({ id: 4 });
    expect(base.rows(territories)).toEqual([]);
    expect(base.rows(shops)[0].territory_id).toBeNull();
  });
});
