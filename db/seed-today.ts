/**
 * Вторая половина засева: то, чем фирма жила последние недели.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Справку и главную страницу снимают с этого засева, и половина экранов в них
 * была пустой: «журнал действий — 0 записей», «выплат не было», «движений пока
 * нет», «отчётов нет», ни одного возврата, перемещения и инвентаризации. А
 * кнопок, о которых рассказывает текст, на снимке не было вовсе: «В работу»
 * бывает только у нового заказа, «Подтвердить» — у ждущего, «Наличные на
 * руках» — у курьера, который принял деньги (25.12.2026).
 *
 * ── Что здесь ───────────────────────────────────────────────────────────────
 *
 * По одной функции на экран. Числа сходятся между собой: движение ссылается на
 * настоящий заказ, акт инвентаризации даёт сегодняшний остаток, запись журнала
 * называет существующий документ. Даты — только через daysAgo и hoursAfter:
 * засев никогда не датирует будущим (seed-dates.ts).
 */
import { readFileSync } from "node:fs";
import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import * as schema from "./schema";
import { daysAgo, hoursAfter } from "./seed-dates";
import { onDate } from "../api/lib/date-range";
import { dayKey, monthRange } from "../api/lib/period";
import { labelFor } from "../api/services/audit-labels";

type Db = ReturnType<typeof import("../api/queries/connection").getDb>;

export interface SeedContext {
  tenantId: number;
  ceoId: number;
  operatorIds: [number, number];
  supervisorId: number;
  merchandiserId: number;
  /** Порядок как в seed.ts: Ургенч, Самарканд, Бухара, Нукус, Карши. */
  agentIds: number[];
  courierIds: [number, number];
  /** Основной склад, Самарканд, Бухара. */
  warehouseIds: number[];
  /** Первые десять — Ургенч, дальше Самарканд и Бухара; последний — оптовик. */
  shopIds: number[];
  product: (code: string) => { id: number; name: string; unitPrice: string; costPrice: string };
  nextOrderNo: number;
}

const DAY = 86_400_000;
const money = (n: number) => n.toFixed(2);

/** Сколько суток назад был n-й рабочий день: воскресенья у засева выходные. */
function workday(n: number): number {
  let back = 0;
  for (let left = n; left > 0;) {
    back++;
    if (new Date(Date.now() - back * DAY).getDay() !== 0) left--;
  }
  return back;
}

type Line = [code: string, qty: number, price?: number];

async function addOrder(db: Db, c: SeedContext, o: {
  no: number; shopId: number; agentId: number; status: "new" | "pending" | "delivered";
  lines: Line[]; createdAt: Date; discountPct?: number; holdReason?: string;
}) {
  const lines = o.lines.map(([code, qty, price]) => {
    const p = c.product(code);
    const unitPrice = price ?? Number(p.unitPrice);
    return { productId: p.id, qty, unitPrice, costPrice: p.costPrice, subtotal: unitPrice * qty };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const discount = Math.round(subtotal * (o.discountPct ?? 0)) / 100;
  const delivered = o.status === "delivered";
  const orderNumber = `ORD-${String(o.no).padStart(5, "0")}`;
  const [r] = await db.insert(schema.orders).values({
    tenantId: c.tenantId, orderNumber, shopId: o.shopId, agentId: o.agentId, status: o.status,
    subtotal: money(subtotal), discount: money(discount), total: money(subtotal - discount),
    holdReason: o.holdReason ?? null,
    courierId: delivered ? c.courierIds[0] : null,
    deliveryStatus: delivered ? "delivered" : "not_assigned",
    deliveredAt: delivered ? hoursAfter(o.createdAt, 4) : null,
    createdAt: o.createdAt, updatedAt: o.createdAt,
  });
  const id = Number(r.insertId);
  await db.insert(schema.orderItems).values(lines.map(l => ({
    orderId: id, productId: l.productId, quantity: String(l.qty),
    unitPrice: money(l.unitPrice), costPrice: l.costPrice, subtotal: money(l.subtotal),
  })));
  // Открытый заказ держит товар под собой — как после настоящего оформления.
  if (!delivered) {
    const ws = schema.warehouseStock;
    for (const l of lines) {
      await db.update(ws).set({
        reserved: sql`${ws.reserved} + ${l.qty}`,
        available: sql`GREATEST(0, ${ws.available} - ${l.qty})`,
      }).where(and(eq(ws.tenantId, c.tenantId), eq(ws.warehouseId, c.warehouseIds[0]), eq(ws.productId, l.productId)));
    }
  }
  return { id, orderNumber, createdAt: o.createdAt };
}

/** Новый, доставленный вчера и ждущий подтверждения — по одному на каждую кнопку. */
async function orders(db: Db, c: SeedContext) {
  const [yesterday, a0, a1] = [workday(1), c.agentIds[0], c.agentIds[1]];
  // Последний заказ «Олтин Дала»: из него мастер берёт «в прошлый раз».
  const last = await addOrder(db, c, {
    no: c.nextOrderNo, shopId: c.shopIds[0], agentId: a0, status: "delivered", createdAt: daysAgo(yesterday, 9),
    lines: [["MLK-002", 10, 10800], ["FRU-004", 12], ["FRU-002", 8], ["GRC-003", 10], ["MLK-001", 12]],
  });
  const held = await addOrder(db, c, {
    no: c.nextOrderNo + 1, shopId: c.shopIds[10], agentId: a1, status: "pending", createdAt: daysAgo(0, -1), discountPct: 15,
    holdReason: "Скидка 15% выше порога 10% для полевых сотрудников",
    lines: [["GRC-004", 10], ["GRC-002", 10], ["SWE-001", 8], ["BEV-005", 12]],
  });
  // Минуту назад: первой строкой в «Заказах», с кнопками «В работу» и «Отменить».
  const fresh = await addOrder(db, c, {
    no: c.nextOrderNo + 2, shopId: c.shopIds[1], agentId: a0, status: "new", createdAt: new Date(Date.now() - 60_000),
    lines: [["VEG-001", 10], ["MLK-001", 12], ["GRC-002", 6], ["SWE-001", 5], ["BEV-001", 12]],
  });
  await db.update(schema.shops).set({ creditLimit: "2000000.00" }).where(eq(schema.shops.id, c.shopIds[1]));
  return { last, held, fresh };
}

/** Офис принял оплату за пять доставок; курьер — наличные за сегодняшнюю и ещё не сдал их. */
async function payments(db: Db, c: SeedContext) {
  const { orders: o } = schema;
  const delivered = (which: SQL, count: number) => db.select({ id: o.id, orderNumber: o.orderNumber, shopId: o.shopId, total: o.total, at: o.deliveredAt })
    .from(o).where(and(eq(o.tenantId, c.tenantId), eq(o.status, "delivered"), which)).orderBy(desc(o.createdAt)).limit(count);
  const office = await delivered(lt(o.createdAt, daysAgo(workday(1))), 5);
  const courier = await delivered(eq(o.courierId, c.courierIds[0]), 1);
  const list = [
    ...office.map((x, i) => ({ ...x, by: c.operatorIds[i % 2], at: hoursAfter(x.at ?? daysAgo(2), 2), method: i % 2 ? "transfer" as const : "cash" as const, role: "operator" })),
    ...courier.map(x => ({ ...x, by: c.courierIds[0], at: x.at ?? daysAgo(0), method: "cash" as const, role: "courier" })),
  ];
  for (const p of list) {
    await db.insert(schema.payments).values({
      tenantId: c.tenantId, shopId: p.shopId, orderId: p.id, amount: p.total, type: "payment", paymentMethod: p.method, status: "paid",
      createdBy: p.by, paidAt: p.at, createdAt: p.at, receivedAt: p.role === "courier" ? null : p.at,
    });
  }
  await db.update(o).set({ deliveryResult: "paid" }).where(inArray(o.id, courier.map(x => x.id)));
  return list;
}

/** Возврат на рассмотрении и один уже списанный — по строкам настоящих заказов. */
async function returns(db: Db, c: SeedContext, fresh: { id: number }) {
  const add = async (r: {
    orderId: number; shopId: number; productId: number; qty: number; unitPrice: number; number: string; createdAt: Date;
    reason: "damaged" | "expired"; notes: string; writtenOffAt?: Date;
  }) => {
    const [row] = await db.insert(schema.returns).values({
      tenantId: c.tenantId, orderId: r.orderId, shopId: r.shopId, agentId: c.agentIds[0], returnNumber: r.number,
      status: r.writtenOffAt ? "completed" : "pending", disposition: r.writtenOffAt ? "write_off" : null,
      reason: r.reason, notes: r.notes, totalAmount: money(r.qty * r.unitPrice), createdBy: c.agentIds[0],
      createdAt: r.createdAt, completedAt: r.writtenOffAt ?? null, updatedAt: r.writtenOffAt ?? r.createdAt,
    });
    const returnId = Number(row.insertId);
    await db.insert(schema.returnItems).values({
      returnId, productId: r.productId, quantity: String(r.qty), unitPrice: money(r.unitPrice),
      subtotal: money(r.qty * r.unitPrice), condition: r.reason, createdAt: r.createdAt,
    });
    return returnId;
  };
  await add({
    orderId: fresh.id, shopId: c.shopIds[0], productId: c.product("MLK-001").id, qty: 2, unitPrice: 11500,
    number: "RET-4F1C09A7D2B8", createdAt: daysAgo(0, 1), reason: "damaged", notes: "Две упаковки помяты при разгрузке",
  });
  const [old] = await db.select({
    orderId: schema.orders.id, shopId: schema.orders.shopId, productId: schema.orderItems.productId,
    qty: schema.orderItems.quantity, unitPrice: schema.orderItems.unitPrice,
  }).from(schema.orderItems)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
    .where(and(
      eq(schema.orders.tenantId, c.tenantId), eq(schema.orders.agentId, c.agentIds[0]), eq(schema.orders.status, "delivered"),
      gte(schema.orders.createdAt, daysAgo(21)), lt(schema.orders.createdAt, daysAgo(6)),
    ))
    .orderBy(desc(schema.orders.createdAt), asc(schema.orderItems.id)).limit(1);
  if (!old) return null;
  const at = daysAgo(workday(4), 3);
  const writtenOffAt = hoursAfter(at, 20);
  return {
    id: await add({
      orderId: old.orderId, shopId: old.shopId, productId: old.productId, qty: Math.min(3, Number(old.qty)), unitPrice: Number(old.unitPrice),
      number: "RET-8B3E6D50C1F4", createdAt: at, reason: "expired", notes: "Срок вышел на полке магазина", writtenOffAt,
    }),
    at: writtenOffAt,
  };
}

/** Перемещения, инвентаризация и история движений склада. */
async function warehouse(db: Db, c: SeedContext) {
  const { stockMovements, stockTransfers, stockCounts, stockCountItems, warehouseStock } = schema;
  const [main, samarkand, bukhara] = c.warehouseIds;
  const movements: (typeof stockMovements.$inferInsert)[] = [];
  const names = new Map((await db.select({ id: schema.warehouses.id, name: schema.warehouses.name }).from(schema.warehouses)
    .where(eq(schema.warehouses.tenantId, c.tenantId))).map(w => [w.id, w.name]));

  // Каждая доставка месяца — расход по своему заказу, каждый проведённый приход — приход.
  const sold = await db.select({
    orderId: schema.orders.id, at: schema.orders.deliveredAt, productId: schema.orderItems.productId, qty: schema.orderItems.quantity,
  }).from(schema.orderItems)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.orderItems.orderId))
    .where(and(eq(schema.orders.tenantId, c.tenantId), eq(schema.orders.status, "delivered"), gte(schema.orders.createdAt, daysAgo(30))));
  for (const s of sold) {
    movements.push({
      tenantId: c.tenantId, warehouseId: main, productId: s.productId, type: "out", quantity: s.qty,
      referenceType: "order_delivery", referenceId: s.orderId, createdAt: s.at ?? daysAgo(1),
    });
  }
  const received = await db.select({
    arrivalId: schema.arrivals.id, at: schema.arrivals.createdAt, productId: schema.arrivalItems.productId, qty: schema.arrivalItems.quantity,
  }).from(schema.arrivalItems)
    .innerJoin(schema.arrivals, eq(schema.arrivals.id, schema.arrivalItems.arrivalId))
    .where(and(eq(schema.arrivals.tenantId, c.tenantId), eq(schema.arrivals.status, "completed")));
  for (const r of received) {
    movements.push({
      tenantId: c.tenantId, warehouseId: main, productId: r.productId, type: "in", quantity: r.qty,
      referenceType: "arrival", referenceId: r.arrivalId, createdAt: hoursAfter(r.at, 2),
    });
  }

  // Три перемещения с основного склада: два товара одним документом и один — в Бухару.
  const weekly = daysAgo(workday(3), 2);
  const transfers: Array<{ to: number; code: string; qty: number; at: Date; notes: string }> = [
    { to: samarkand, code: "FRU-004", qty: 40, at: weekly, notes: "Заявка Самарканда на неделю" },
    { to: samarkand, code: "GRC-003", qty: 60, at: weekly, notes: "Заявка Самарканда на неделю" },
    { to: bukhara, code: "GRC-004", qty: 24, at: daysAgo(workday(5), 4), notes: "Первая партия в Бухару" },
  ];
  await db.insert(warehouseStock).values({
    tenantId: c.tenantId, warehouseId: bukhara, productId: c.product("GRC-004").id, currentStock: "24", reserved: "0", available: "24",
  });
  let transferId = 0;
  for (const tr of transfers) {
    const productId = c.product(tr.code).id;
    const doneAt = hoursAfter(tr.at, 1);
    const [row] = await db.insert(stockTransfers).values({
      tenantId: c.tenantId, fromWarehouseId: main, toWarehouseId: tr.to, productId, quantity: String(tr.qty),
      status: "completed", notes: tr.notes, createdBy: c.operatorIds[0], createdAt: tr.at, completedAt: doneAt,
    });
    const id = Number(row.insertId);
    transferId ||= id;
    const base = { tenantId: c.tenantId, productId, quantity: String(tr.qty), referenceId: id, createdAt: doneAt };
    movements.push(
      { ...base, warehouseId: main, type: "out", referenceType: "transfer_out", notes: `Перемещение на склад «${names.get(tr.to)}»` },
      { ...base, warehouseId: tr.to, type: "in", referenceType: "transfer_in", notes: `Перемещение со склада «${names.get(main)}»` },
    );
  }

  // Проведённый акт: на полке — сегодняшний остаток, «по учёту» отличалось в трёх строках.
  const stockOf = (warehouseId: number) => db.select({ productId: warehouseStock.productId, stock: warehouseStock.currentStock })
    .from(warehouseStock).where(and(eq(warehouseStock.tenantId, c.tenantId), eq(warehouseStock.warehouseId, warehouseId)))
    .orderBy(asc(warehouseStock.id));
  const found = new Map([["FRU-004", -4], ["GRC-003", 2], ["BEV-001", -3]].map(([code, diff]) => [c.product(String(code)).id, Number(diff)]));
  const countedAt = daysAgo(workday(1), 1);
  const appliedAt = hoursAfter(countedAt, 3);
  const [act] = await db.insert(stockCounts).values({
    tenantId: c.tenantId, warehouseId: main, number: "ИНВ-1", status: "applied",
    createdBy: c.operatorIds[0], appliedBy: c.operatorIds[0], createdAt: countedAt, appliedAt,
  });
  const countId = Number(act.insertId);
  const mainStock = await stockOf(main);
  await db.insert(stockCountItems).values(mainStock.map(({ productId, stock }) => {
    const counted = Number(stock);
    const book = counted - (found.get(productId) ?? 0);
    if (book !== counted) {
      movements.push({
        tenantId: c.tenantId, warehouseId: main, productId, type: counted > book ? "in" : "out", quantity: money(Math.abs(counted - book)),
        referenceType: "inventory", referenceId: countId, createdAt: appliedAt,
        notes: `ИНВ-1: при счёте по учёту ${money(book)}, на полке ${money(counted)}`,
      });
    }
    return { countId, productId, expected: money(book), counted: money(counted), bookAtCount: money(book) };
  }));

  // Начатый сегодня акт второго склада: половина строк посчитана.
  const [draft] = await db.insert(stockCounts).values({
    tenantId: c.tenantId, warehouseId: samarkand, number: "ИНВ-2", status: "draft", createdBy: c.operatorIds[1], createdAt: daysAgo(0, 1),
  });
  const second = await stockOf(samarkand);
  await db.insert(stockCountItems).values(second.map(({ productId, stock }, i) => {
    const counted = i < second.length / 2 ? stock : null;
    return { countId: Number(draft.insertId), productId, expected: stock, counted, bookAtCount: counted };
  }));

  for (let i = 0; i < movements.length; i += 200) await db.insert(stockMovements).values(movements.slice(i, i + 200));
  return { transferId, transferredAt: hoursAfter(weekly, 1), countId, countedAt, appliedAt, lines: mainStock.length };
}

/** Мерчандайзер: обход на две недели, отчёты с выкладкой и норма по визитам. */
async function merchandiser(db: Db, c: SeedContext) {
  const shelf = ["MLK-001", "BEV-001", "GRC-001", "SWE-001", "BRD-002"].map(c.product);
  const seen = ["Рядом выложена вода другой марки по 3 900", "Печенье стоит на нижней полке, попросили поднять", null, "Ценник на муку старый — заменили"];
  for (let back = 13; back >= 0; back--) {
    if (back > 0 && new Date(Date.now() - back * DAY).getDay() === 0) continue;
    const today = back === 0;
    for (let k = 0; k < (today ? 5 : 4); k++) {
      const shopId = c.shopIds[(back * 3 + k * 2) % 10];
      const status = today ? (k < 2 ? "visited" : "planned") : k === 3 && back % 4 === 1 ? "skipped" : "visited";
      const at = daysAgo(back, 1 + k);
      const [plan] = await db.insert(schema.dailyPlans).values({
        tenantId: c.tenantId, agentId: c.merchandiserId, shopId, planDate: daysAgo(back), status,
        visitedAt: status === "visited" ? at : null, notes: status === "skipped" ? "Магазин закрыт" : null,
        createdBy: c.supervisorId, createdAt: daysAgo(back + 1), updatedAt: at,
      });
      if (status !== "visited" || back > 6) continue;
      await db.insert(schema.visitReports).values({
        tenantId: c.tenantId, shopId, userId: c.merchandiserId, planId: Number(plan.insertId), photos: [],
        checklist: shelf.map((p, i) => {
          const present = (back + k + i) % 5 !== 0;
          return { productId: p.id, productName: p.name, present, ...(present ? { price: money(Number(p.unitPrice) * 1.15) } : {}) };
        }),
        competitorNotes: seen[(back + k) % seen.length], createdAt: at,
      });
    }
  }
  const month = monthRange(new Date());
  await db.insert(schema.salesTargets).values({
    tenantId: c.tenantId, userId: c.merchandiserId, periodType: "monthly",
    periodStart: new Date(`${month.start}T12:00:00`), periodEnd: new Date(`${month.end}T12:00:00`),
    targetAmount: "0.00", visitTarget: "90.00",
  });
}

/** Ещё две точки в сегодняшний обход первого агента: «ближайшая» есть, только когда ждут двое. */
async function moreStops(db: Db, c: SeedContext) {
  const { dailyPlans } = schema;
  const mine = await db.select({ shopId: dailyPlans.shopId }).from(dailyPlans)
    .where(and(eq(dailyPlans.tenantId, c.tenantId), eq(dailyPlans.agentId, c.agentIds[0]), onDate(dailyPlans.planDate, dayKey(new Date()))));
  const taken = new Set(mine.map(p => p.shopId));
  for (const shopId of c.shopIds.slice(0, 10).filter(id => !taken.has(id)).slice(0, 2)) {
    await db.insert(dailyPlans).values({
      tenantId: c.tenantId, agentId: c.agentIds[0], shopId, planDate: daysAgo(0), status: "planned",
      createdBy: c.supervisorId, createdAt: daysAgo(1), updatedAt: daysAgo(0),
    });
  }
}

async function territories(db: Db, c: SeedContext) {
  const { shops } = schema;
  const list = [
    { name: "Ургенч — центр", color: "#3a7ca5", lat: "41.5510", lng: "60.6350", km: "3.00", city: "Urgench", districts: ["Марказ", "Ёшлик"], agent: 0 },
    { name: "Ал-Беруний и Гуллан", color: "#3a9a8a", lat: "41.5450", lng: "60.6230", km: "3.00", city: "Urgench", districts: ["Ал-Беруний", "Гуллан"], agent: 0 },
    { name: "Янгиарик", color: "#c49530", lat: "41.5312", lng: "60.6089", km: "4.00", city: "Urgench", districts: ["Янгиарик"], agent: 0 },
    { name: "Бешмерган", color: "#7a6db5", lat: "41.5624", lng: "60.6489", km: "5.00", city: "Urgench", districts: ["Бешмерган"], agent: 0 },
    { name: "Самарканд", color: "#c0703a", lat: "39.6542", lng: "66.9750", km: "10.00", city: "Samarkand", districts: null, agent: 1 },
    { name: "Бухара", color: "#7a9a3a", lat: "39.7747", lng: "64.4286", km: "10.00", city: "Bukhara", districts: null, agent: 2 },
  ];
  for (const t of list) {
    const [r] = await db.insert(schema.territories).values({
      tenantId: c.tenantId, name: t.name, color: t.color, centerLat: t.lat, centerLng: t.lng, radiusKm: t.km,
    });
    const territoryId = Number(r.insertId);
    await db.insert(schema.agentTerritories).values({ tenantId: c.tenantId, agentId: c.agentIds[t.agent], territoryId });
    await db.update(shops).set({ territoryId })
      .where(and(eq(shops.tenantId, c.tenantId), eq(shops.city, t.city), ...(t.districts ? [inArray(shops.district, t.districts)] : [])));
  }
}

/** Небольшие авансы этого месяца: вкладка «Выплаты» не пустая, а прибыль за месяц остаётся видна. */
async function payouts(db: Db, c: SeedContext) {
  const past = new Date().getDate() - 1;
  const list = [
    { userId: c.agentIds[0], amount: 500_000, back: 5, note: "На бензин и связь", confirmed: true },
    { userId: c.courierIds[0], amount: 300_000, back: 4, note: null, confirmed: true },
    { userId: c.agentIds[1], amount: 400_000, back: 2, note: "По просьбе сотрудника", confirmed: true },
    { userId: c.courierIds[1], amount: 250_000, back: 1, note: null, confirmed: false },
  ];
  for (const p of list) {
    const paidAt = daysAgo(Math.min(p.back, past), 3);
    await db.insert(schema.salaryPayouts).values({
      tenantId: c.tenantId, userId: p.userId, kind: "advance", amount: money(p.amount), paidAt, forDay: dayKey(paidAt), note: p.note,
      confirmedAt: p.confirmed ? hoursAfter(paidAt, 2) : null, createdBy: c.ceoId, createdAt: paidAt,
    });
  }
}

/** Настоящее фото у оптовика: его карточку открывает съёмка сайта. Кадр — из плёнки главной страницы. */
async function shopPhoto(db: Db, shopId: number) {
  let photoUrl: string;
  try {
    photoUrl = `data:image/webp;base64,${readFileSync("public/landing/film/warehouse/w960/102.webp").toString("base64")}`;
  } catch {
    return; // без картинки карточка показывает плашку с буквами — засев из-за неё не падает
  }
  await db.update(schema.shops).set({ photoUrl }).where(eq(schema.shops.id, shopId));
}

type Made = {
  orders: Awaited<ReturnType<typeof orders>>;
  paid: Awaited<ReturnType<typeof payments>>;
  returned: Awaited<ReturnType<typeof returns>>;
  stock: Awaited<ReturnType<typeof warehouse>>;
};

/** Журнал действий: те же события, что выше, и настройки — словами сервера (contracts/audit-text.ts). */
async function journal(db: Db, c: SeedContext, made: Made) {
  const names = new Map((await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)
    .where(eq(schema.users.tenantId, c.tenantId))).map(u => [u.id, u.name]));
  const shopName = new Map((await db.select({ id: schema.shops.id, name: schema.shops.name }).from(schema.shops)
    .where(eq(schema.shops.tenantId, c.tenantId))).map(s => [s.id, s.name]));
  const arrivals = await db.select({ id: schema.arrivals.id, no: schema.arrivals.arrivalNumber, at: schema.arrivals.createdAt, items: sql<number>`COUNT(*)`.mapWith(Number) })
    .from(schema.arrivals).innerJoin(schema.arrivalItems, eq(schema.arrivalItems.arrivalId, schema.arrivals.id))
    .where(and(eq(schema.arrivals.tenantId, c.tenantId), eq(schema.arrivals.status, "completed")))
    .groupBy(schema.arrivals.id, schema.arrivals.arrivalNumber, schema.arrivals.createdAt);

  type Entry = { at: Date; by: number; action: string; type: string; id?: number; meta: Record<string, unknown> };
  const [op1, op2] = c.operatorIds;
  const { held } = made.orders;
  const [cream, rice, wholesale] = [c.product("MLK-002"), c.product("GRC-002"), c.shopIds[1]];
  // Накладные печатают на то, что уехало: на сегодняшние отгруженные заказы.
  const printed = await db.select({ id: schema.orders.id, at: schema.orders.createdAt }).from(schema.orders)
    .where(and(eq(schema.orders.tenantId, c.tenantId), eq(schema.orders.status, "shipped"))).orderBy(desc(schema.orders.createdAt)).limit(3);
  const list: Entry[] = [
    { at: held.createdAt, by: c.agentIds[1], action: "order.create", type: "order", id: held.id,
      meta: { orderNumber: held.orderNumber, shopId: c.shopIds[10], agentId: c.agentIds[1], discountPct: 15, paymentMethod: "cash", actorRole: "agent" } },
    { at: hoursAfter(printed[0]?.at ?? daysAgo(0), 0.1), by: op1, action: "order.invoices_printed", type: "order", meta: { orderIds: printed.map(o => o.id), count: printed.length } },
    { at: daysAgo(workday(1), 2), by: c.ceoId, action: "price.markdown_set", type: "product", id: cream.id,
      meta: { productId: cream.id, price: "10800.00", was: cream.unitPrice, discountPct: 20, expiresAt: dayKey(new Date(Date.now() + 9 * DAY)) } },
    { at: made.stock.appliedAt, by: op1, action: "stock_count.apply", type: "stock_count", id: made.stock.countId,
      meta: { number: "ИНВ-1", applied: made.stock.lines, changed: 3, surplus: 2, shortage: 7 } },
    { at: made.stock.countedAt, by: op1, action: "stock_count.create", type: "stock_count", id: made.stock.countId, meta: { number: "ИНВ-1", warehouseId: c.warehouseIds[0] } },
    { at: made.stock.transferredAt, by: op1, action: "stock.transfer_completed", type: "stock_transfer", id: made.stock.transferId,
      meta: { fromWarehouse: "Основной склад Ургенч", toWarehouse: "Склад Самарканд", items: 2, quantity: 100, notes: "Заявка Самарканда на неделю" } },
    { at: daysAgo(workday(2), 5), by: c.ceoId, action: "shop.credit_limit_changed", type: "shop", id: wholesale,
      meta: { shop: shopName.get(wholesale), from: "1000000.00", to: "2000000.00" } },
    { at: daysAgo(workday(4), 1), by: c.ceoId, action: "product.updated", type: "product", id: rice.id,
      meta: { code: "GRC-002", changed: { unitPrice: { from: "16500.00", to: rice.unitPrice } } } },
    { at: daysAgo(workday(6), 2), by: c.ceoId, action: "salary.rate_set", type: "user", id: c.courierIds[1],
      meta: { baseSalary: 2_000_000, commissionRate: 0, userName: names.get(c.courierIds[1]) } },
    { at: daysAgo(workday(7), 1), by: c.ceoId, action: "settings.updated", type: "settings", meta: { changed: { overdueGraceDays: { from: 7, to: 14 } } } },
    ...made.paid.map((p): Entry => ({
      at: p.at, by: p.by, action: "order.payment_recorded", type: "order", id: p.id,
      meta: { orderNumber: p.orderNumber, shopId: p.shopId, shopName: shopName.get(p.shopId), amount: Number(p.total), remaining: 0, method: p.method, actorRole: p.role },
    })),
    ...arrivals.map((a): Entry => ({ at: hoursAfter(a.at, 2), by: op2, action: "arrival.completed", type: "arrival", id: a.id, meta: { arrivalNumber: a.no, items: a.items } })),
  ];
  if (made.returned) {
    list.push({ at: made.returned.at, by: op2, action: "return.status", type: "return", id: made.returned.id, meta: { from: "pending", to: "completed", disposition: "write_off" } });
  }
  for (const e of list.sort((x, y) => x.at.getTime() - y.at.getTime())) {
    await db.insert(schema.auditLog).values({
      tenantId: c.tenantId, actorId: e.by, actorName: names.get(e.by) ?? null, action: e.action, targetType: e.type, targetId: e.id ?? null,
      targetLabel: e.id ? await labelFor(db, c.tenantId, e.type, e.id) : null, meta: e.meta, createdAt: e.at,
    });
  }
  return list.length;
}

export async function seedToday(db: Db, c: SeedContext) {
  // Товары заведены полгода назад: «Мёртвый сток» не судит о том, что появилось только что.
  await db.update(schema.products).set({ createdAt: sql`DATE_SUB(${schema.products.createdAt}, INTERVAL 200 DAY)` })
    .where(eq(schema.products.tenantId, c.tenantId));
  await territories(db, c);
  await shopPhoto(db, c.shopIds[c.shopIds.length - 1]);
  const made = await orders(db, c);
  const paid = await payments(db, c);
  const returned = await returns(db, c, made.last);
  const stock = await warehouse(db, c);
  await merchandiser(db, c);
  await moreStops(db, c);
  await payouts(db, c);
  const entries = await journal(db, c, { orders: made, paid, returned, stock });
  return { orders: 3, entries };
}
