/**
 * Карточка заказа: сколько вернули, и снимки — ссылкой.
 *
 * «Осталось заплатить» карточка считала как сумму минус оплаченное, поэтому
 * после проведённого возврата с магазина просили деньги за товар, который он
 * уже вернул. Снимок в базе бывает строкой в полмегабайта: в карточку он
 * уходит ссылкой, как и в каталог.
 *
 * Нарочные поломки: считать и непроведённый возврат — падает «только
 * проведённый»; не смотреть на организацию — «чужой возврат».
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import * as t from "@db/schema";
import { memoryDb } from "./helpers/memory-db";
import { getById } from "../services/order-read";

const TABLES = [t.orders, t.orderItems, t.products, t.payments, t.users, t.shops, t.returns, t.deliveryFailures, t.priceLists, t.territories];
let mem: ReturnType<typeof memoryDb>;
const card = () => getById(mem.db, 1, 1, { userId: 1, userRole: "ceo" });
const brought = (id: number, totalAmount: string, over: Record<string, unknown> = {}) =>
  mem.put(t.returns, { id, tenantId: 1, orderId: 1, shopId: 1, returnNumber: `RET-${id}`, status: "completed", totalAmount, reason: "брак", ...over });

beforeEach(() => {
  mem = memoryDb(TABLES as never);
  mem.put(t.shops, { id: 1, tenantId: 1, name: "Барака", debt: "0.00", status: "active", photoUrl: "https://cdn.example.com/shop.jpg" });
  mem.put(t.products, { id: 3, tenantId: 1, name: "Чай", code: "T1", unit: "piece", unitPrice: "500.00", photoUrl: `data:image/jpeg;base64,${"A".repeat(2000)}` });
  mem.put(t.orders, { id: 1, tenantId: 1, orderNumber: "ORD-1", shopId: 1, agentId: 5, status: "delivered", total: "1000.00", subtotal: "1000.00", discount: "0.00", createdAt: new Date() });
  mem.put(t.orderItems, { id: 9, orderId: 1, productId: 3, quantity: "2.00", unitPrice: "500.00", subtotal: "1000.00" });
});

describe("сколько вернули", () => {
  it("возвратов не было — ноль, а не пусто", async () => {
    expect((await card())?.returnedTotal).toBe("0.00");
  });

  it("складывается только проведённый", async () => {
    brought(1, "300.00");
    brought(2, "150.50");
    brought(3, "400.00", { status: "pending" });
    brought(4, "400.00", { status: "rejected" });
    expect((await card())?.returnedTotal).toBe("450.50");
  });

  it("чужой возврат с тем же номером заказа не считается", async () => {
    brought(1, "300.00", { tenantId: 2 });
    brought(2, "300.00", { orderId: 2 });
    expect((await card())?.returnedTotal).toBe("0.00");
  });
});

it("снимки товара и магазина — ссылкой, а не содержимым", async () => {
  const c = await card();
  expect(c?.items[0].photoUrl).toMatch(/^\/api\/photos\/product\/3\?v=\d/);
  expect(c?.shop?.photoUrl).toBe("https://cdn.example.com/shop.jpg");
});
