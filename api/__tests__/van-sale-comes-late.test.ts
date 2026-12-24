/**
 * Продажа с машины, дошедшая позже.
 *
 * Связь пропала сразу после «Продать»: телефон держит продажу у себя и
 * отправляет её, когда связь вернётся, — бывает, и утром. Днём продажи должен
 * остаться день, когда товар отдали и взяли деньги, иначе вчерашняя выручка
 * курьера становится сегодняшней.
 *
 * Нарочная поломка: верни `deliveredAt: now` в VanService.sale.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// Партии списываются под замком строк, которого у базы в памяти нет; сам товар здесь ни при чём.
const moved = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../services/stock-ledger", async orig => ({ ...(await orig<object>()), applyStockEffect: moved }));
let base = memoryDb(everyTable());
vi.mock("../queries/connection", () => ({ getDb: () => base.db }));

import { VanService } from "../services/van";

const DRIVER = 100, VAN = 9;
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000);
const sell = (over: object = {}) => VanService.sale(base.db, 1, { id: DRIVER, name: "Али", role: "courier" }, {
  vanId: VAN, shopId: 5, items: [{ productId: 7, quantity: 2 }], paymentMethod: "cash", expectedTotal: 18_000, idempotencyKey: "продажа-1", ...over,
});
const rows = () => base.rows(t.orders);
/** Минута по UTC: база отдаёт время строкой без зоны. */
const minute = (d: unknown) => Math.floor((d instanceof Date ? d : new Date(`${String(d).slice(0, 19).replace(" ", "T")}Z`)).getTime() / 60_000);

beforeEach(() => {
  moved.mockClear();
  base = memoryDb(everyTable());
  base.put(t.users, { id: DRIVER, tenantId: 1, name: "Али", role: "courier", status: "active" });
  base.put(t.warehouses, { id: VAN, tenantId: 1, name: "Газель", kind: "van", driverId: DRIVER, status: "active" });
  base.put(t.products, { id: 7, tenantId: 1, name: "Сахар", code: "S", unit: "kg", unitPrice: "9000.00", costPrice: "7000.00", status: "active" });
  base.put(t.warehouseStock, { id: 1, tenantId: 1, warehouseId: VAN, productId: 7, currentStock: "10.000", reserved: "0.000", available: "10.000" });
  base.put(t.shops, { id: 5, tenantId: 1, name: "Барака", debt: "0.00", status: "active" });
});

describe("когда продали", () => {
  it("дошла через десять часов — и заказ, и деньги своим временем; когда дошла — отдельно", async () => {
    const at = hoursAgo(10);
    await sell({ recordedAt: at.toISOString() });
    const [order] = rows();
    expect([minute(order.created_at), minute(order.delivered_at)]).toEqual([minute(at), minute(at)]);
    expect(minute(order.received_at)).toBe(minute(new Date()));
    expect(minute(base.rows(t.payments)[0].paid_at)).toBe(minute(at));
  });

  it("ушла сразу — как прежде: «пришла позже» не ставится", async () => {
    await sell({ recordedAt: new Date().toISOString() });
    expect(rows()[0].received_at).toBeNull();
    expect(minute(rows()[0].delivered_at)).toBe(minute(new Date()));
  });

  it("повтор с тем же ключом не продаёт дважды и ничего не двигает", async () => {
    const at = hoursAgo(3).toISOString();
    const first = await sell({ recordedAt: at });
    expect(await sell({ recordedAt: at })).toMatchObject({ id: first.id, idempotent: true });
    expect(rows()).toHaveLength(1);
    expect(moved).toHaveBeenCalledTimes(1);
  });
});
