/**
 * «Мои долги» агента — та же сумма, что ждёт офис.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Своя формула: сумма заказа минус все платежи. Магазин вернул товара на
 * 400 000 — офис ждёт 600 000, агент требует миллион. Курьер взял наличные и
 * ещё не сдал — у офиса долг стоит, у агента заказ пропал. В случайной сверке
 * не сошлись 65 агентов из 120.
 *
 * Сверяется с самим долгом магазина: его пишет recalcShopDebt, и второй
 * формулы в проверке нет. Запросы настоящие — см. helpers/memory-db.
 */
import { beforeEach, describe, expect, it } from "vitest";
import * as t from "@db/schema";
import { everyTable, memoryDb } from "./helpers/memory-db";
import { agentDebts } from "../services/agent-debts";
import { recalcShopDebt } from "../services/shop-debt";

const AGENT = 10, OTHER = 11, SHOP = 1;
let mem: ReturnType<typeof memoryDb>;
let db: never;
let next = 1;

const order = (total: number, over: Record<string, unknown> = {}) => {
  const id = next++;
  mem.put(t.orders, {
    id, tenantId: 1, orderNumber: `№${id}`, shopId: SHOP, agentId: AGENT, status: "delivered", paymentMethod: "debt",
    subtotal: String(total), discount: "0", total: String(total), createdAt: new Date(Date.UTC(2026, 11, id, 9)), ...over,
  });
  return id;
};
const pay = (orderId: number | null, amount: number, over: Record<string, unknown> = {}) =>
  mem.put(t.payments, { tenantId: 1, shopId: SHOP, orderId, amount: String(amount), type: "payment", paymentMethod: "cash", receivedAt: new Date(Date.UTC(2026, 11, 20)), ...over });
const giveBack = (orderId: number, amount: number, status = "completed") =>
  mem.put(t.returns, { tenantId: 1, returnNumber: `В-${next++}`, shopId: SHOP, orderId, agentId: AGENT, status, totalAmount: String(amount) });

/** Долг магазина, как его видит офис. */
async function officeDebt(shopId = SHOP) {
  await recalcShopDebt(db, 1, shopId);
  return Number(mem.rows(t.shops).find(s => s.id === shopId)!.debt);
}
async function mine(withCash = true) {
  const office = await officeDebt();
  const rows = await agentDebts(db, 1, AGENT, { withCash });
  return { office, rows, sum: (k: "owed" | "inHand" | "remaining") => rows.reduce((s, r) => s + Number(r[k]), 0) };
}

beforeEach(() => {
  next = 1;
  mem = memoryDb(everyTable());
  db = mem.db as never;
  for (const id of [AGENT, OTHER]) mem.put(t.users, { id, tenantId: 1, name: `Агент ${id}`, role: "agent", status: "active" });
  mem.put(t.shops, { id: SHOP, tenantId: 1, name: "Барака", phone: "+998 90", debt: "0.00", status: "active" });
});

describe("остаток", () => {
  it("возврат вычтен: магазин вернул на 400 000 — просить 600 000, а не миллион", async () => {
    giveBack(order(1_000_000), 400_000);
    const { office, rows } = await mine();
    expect(office).toBe(600_000);
    expect(rows).toMatchObject([{ total: "1000000.00", returned: "400000.00", owed: "600000.00", inHand: "0.00", remaining: "600000.00" }]);
  });

  it("непроведённый возврат ничего не меняет", async () => {
    giveBack(order(1_000_000), 400_000, "approved");
    expect((await mine()).sum("remaining")).toBe(1_000_000);
  });

  it("наличные у курьера: долг у офиса стоит, а просить их второй раз не надо", async () => {
    pay(order(1_000_000), 700_000, { receivedAt: null });
    const { office, rows } = await mine();
    expect(office).toBe(1_000_000);
    expect(rows).toMatchObject([{ owed: "1000000.00", inHand: "700000.00", remaining: "300000.00", paid: "700000.00" }]);
  });

  it("взяты все деньги: новому экрану — строка «ждёт кассы», прежнему приложению — ничего", async () => {
    pay(order(1_000_000), 1_000_000, { receivedAt: null });
    expect((await mine()).rows).toMatchObject([{ inHand: "1000000.00", remaining: "0.00" }]);
    expect((await mine(false)).rows).toEqual([]);
  });

  it("касса приняла — долга нет нигде", async () => {
    pay(order(1_000_000), 1_000_000);
    expect(await mine()).toMatchObject({ office: 0, rows: [] });
  });

  it("касса приняла часть — просят остальное, и в руках ни у кого ничего нет", async () => {
    pay(order(1_000_000), 400_000);
    expect((await mine()).rows).toMatchObject([{ paid: "400000.00", owed: "600000.00", inHand: "0.00", remaining: "600000.00" }]);
  });

  it("обычный заказ должен с доставки, отменённый — ничего, удалённого нет", async () => {
    order(100_000, { status: "new", paymentMethod: "cash" });
    order(200_000, { status: "cancelled" });
    const id = order(400_000, { paymentMethod: "cash" });
    order(300_000, { deletedAt: new Date() }); // новее живого: старые срезал бы потолок долга, и промах был бы не виден
    const { office, rows } = await mine();
    expect(rows.map(r => r.orderId)).toEqual([id]);
    expect(office).toBe(400_000);
  });
});

describe("не больше, чем магазин должен всего", () => {
  it("оплата без заказа гасит старые заказы первыми", async () => {
    const [old, fresh] = [order(300_000), order(500_000)];
    pay(null, 400_000);
    const { office, rows, sum } = await mine();
    expect(office).toBe(400_000);
    expect(sum("owed")).toBe(400_000);
    expect(rows.map(r => [r.orderId, r.owed])).toEqual([[fresh, "400000.00"]]);
    expect(rows.some(r => r.orderId === old)).toBe(false);
  });

  it("переплата по одному заказу гасит другой", async () => {
    pay(order(1_000_000), 1_000_000);
    giveBack(1, 200_000);
    order(500_000);
    const { office, sum } = await mine();
    expect(office).toBe(300_000);
    expect(sum("owed")).toBe(300_000);
  });

  it("чужие заказы не считаются моими, но и мой остаток не съедают", async () => {
    order(900_000, { agentId: OTHER });
    order(100_000);
    const { office, sum } = await mine();
    expect(office).toBe(1_000_000);
    expect(sum("owed")).toBe(100_000);
  });
});

it("случайная сверка: сумма агента равна долгу его магазина у офиса", async () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let shop = 100; shop < 160; shop++) {
    mem.put(t.shops, { id: shop, tenantId: 1, name: `М${shop}`, debt: "0.00", status: "active" });
    for (let i = rnd(4) + 1; i > 0; i--) {
      const total = (rnd(20) + 1) * 50_000;
      const id = order(total, {
        shopId: shop, createdAt: new Date(Date.UTC(2026, 10, 1 + rnd(28), 9)),
        status: ["delivered", "delivered", "new", "cancelled"][rnd(4)], paymentMethod: ["debt", "cash"][rnd(2)],
      });
      if (rnd(2)) pay(id, Math.round(total * (rnd(10) + 1) / 10), { shopId: shop, receivedAt: rnd(2) ? new Date() : null });
      if (rnd(3) === 0) mem.put(t.returns, { tenantId: 1, returnNumber: `В-${next++}`, shopId: shop, orderId: id, agentId: AGENT, status: "completed", totalAmount: String(Math.round(total * (rnd(5) + 1) / 10)) });
    }
    if (rnd(4) === 0) pay(null, 50_000, { shopId: shop });
    await recalcShopDebt(db, 1, shop);
  }
  const rows = await agentDebts(db, 1, AGENT, { withCash: true });
  const off = mem.rows(t.shops).filter(s => Number(s.id) >= 100).map((s) => {
    const own = rows.filter(r => r.shopId === s.id).reduce((sum, r) => sum + Number(r.owed), 0);
    return { shop: s.id, office: Number(s.debt), own };
  }).filter(r => Math.abs(r.office - r.own) > 0.01);
  expect(off).toEqual([]);
  expect(rows.length).toBeGreaterThan(40);
});

it("дата долга — моментом, а не строкой без пояса: ночной заказ не уезжает во вчера", async () => {
  order(100_000, { createdAt: new Date("2026-12-19T21:30:00Z") });
  order(100_000, { createdAt: new Date("2026-12-18T09:00:00Z"), firstOrderedAt: new Date("2026-11-02T09:00:00Z") });
  const { rows } = await mine();
  expect(rows.map(r => r.createdAt.toISOString())).toEqual(["2026-11-02T09:00:00.000Z", "2026-12-19T21:30:00.000Z"]);
});
