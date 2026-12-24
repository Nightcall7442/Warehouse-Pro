/**
 * Долгие операции внутри HTTP: прибыль считается разом, импорт — пачками.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Страница прибыли ждала пять чтений базы друг за другом, и ещё раз столько
 * же за прошлый период — сумму десяти задержек. Импорт товаров шёл по одной
 * строке с автокоммитом: четыре-пять запросов на товар, каждый — fsync на
 * управляемой базе; две тысячи строк — минуты внутри одного запроса.
 *
 * Нарочная поломка: замени в analytics-router `Promise.all([` у calcPeriod
 * (или в services/period-gross.ts у periodGross) на последовательные await —
 * первый тест назовёт место.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

describe("прибыль", () => {
  it("пять чтений периода и два периода — разом", () => {
    const src = read("api/analytics-router.ts");
    const at = src.indexOf("async function calcPeriod(");
    const body = src.slice(at, src.indexOf("const delta = (curr", at));
    // Выручка, себестоимость и возвраты — внутри periodGross (services/period-gross.ts,
    // общий расчёт с отчётом «Прибыль»), расходы и зарплата — здесь; всё разом.
    expect(body).toContain("periodGross(db, tid, dateFrom, dateTo), expenseRowP, payrollRowP,");
    expect(body).not.toMatch(/const (revRow|cogsRow|expenseRow|payrollRow) = await db\.select/);
    const gross = read("api/services/period-gross.ts");
    expect(gross).toMatch(/await Promise\.all\(\[\s*revRowP, cogsRowP, preloadedReturns \?/);
    expect(gross).not.toMatch(/const (revRow|cogsRow) = await db\.select/);
    // previousRaw: пустой прошлый период превращается в null строкой ниже, но читается разом.
    expect(body).toMatch(/const \[current, previousRaw\] = await Promise\.all\(\[/);
  });
});

describe("импорт товаров", () => {
  it("пачками в одной транзакции, фото — до неё; по одной — только пачка, которая не прошла", () => {
    const src = read("api/services/import-write.ts");
    const body = src.slice(src.indexOf("async function writeRows<"), src.indexOf("async function defaultWarehouse("));
    expect(body).toContain("await db.transaction(async (tx) => { for (const row of chunk) await write(tx, row); });");
    // Картинки уходят в хранилище раньше, чем открыта транзакция.
    expect(body.indexOf("await prepare(chunk);")).toBeGreaterThan(0);
    expect(body.indexOf("await prepare(chunk);")).toBeLessThan(body.indexOf("db.transaction("));
    // Построчный проход стоит после continue удачной пачки.
    expect(body.indexOf("continue;")).toBeLessThan(body.indexOf("await db.transaction((tx) => write(tx, row));"));
    const goods = src.slice(src.indexOf("export async function writeProducts("), src.indexOf("async function territoryIds("));
    expect(goods).toContain("writeRows(db, fitting, 100, run, async (tx, row) => {");
    expect(goods).toContain("await tx.insert(products).values({");
    expect(goods).toContain("await setStock(tx, {");
  });
});

/*
  Карта продаж: шесть чтений — разом, светофор — одним пакетом после них;
  кэш — по периоду, а агент и территория накладываются на готовое.
  Нарочная поломка: вынести любое чтение из Promise.all в свой await, или
  положить agentId в ключ кэша — упадёт.
*/
describe("карта продаж", () => {
  it("шесть чтений разом, кэш по периоду без фильтров", () => {
    const src = read("api/services/sales-map.ts");
    const at = src.indexOf("const [shopRows, zoneRows, revenueRows, returnedNow, returnedBefore, activityRes] = await Promise.all([");
    expect(at, "чтения не собраны в один Promise.all").toBeGreaterThan(0);
    const body = src.slice(src.indexOf("export async function salesMapBase("), src.indexOf("return {\n    from, to, prevFrom, prevTo,"));
    expect(body.match(/await /g)?.length, "лишний последовательный await").toBe(2);
    expect(body).toContain("await shopLights(db, tenantId, silent.map(f => f.id))");
    const router = read("api/reports-router.ts");
    const proc = router.slice(router.indexOf("salesMap: managementQuery"), router.indexOf("noOrderVisits: managementQuery"));
    expect(proc).toContain('reportCached(ctx.tenant.id, "reports.salesMap", { from: input.from, to: input.to }, ReportTTL.fiveMin,');
    expect(proc).toContain("return buildSalesMap(base, { agentId: input.agentId, territoryId: input.territoryId });");
  });
});
