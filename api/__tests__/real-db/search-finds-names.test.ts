import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import * as schema from "@db/schema";
import { ctxFor, hasRealDb, connectRealDb, closeRealDb, truncateAll, seed, type ServiceDb, type Seeded } from "./harness";

/**
 * Поиск на настоящей базе: узбекский апостроф, телефон, почта.
 *
 * Как «_» совпадает с буквой, занимающей два-три байта, и что «\\%» — это
 * знак процента, а не «что угодно», решает MySQL; строка запроса этого не
 * докажет. Почему правило такое — api/__tests__/search-one-rule.test.ts.
 */
let current: ServiceDb;
vi.mock("../../queries/connection", () => ({ getDb: () => current, getPool: () => null }));

describe.skipIf(!hasRealDb)("поиск находит то, что видно на экране", () => {
  let db: ServiceDb;
  let s: Seeded;
  let ceoId = 0;
  const d = () => db as any;
  const names = (r: { data: Array<{ name: string }> }) => r.data.map(x => x.name).sort();

  beforeAll(async () => { db = await connectRealDb(); current = db; }, 180_000);
  afterAll(async () => { await closeRealDb(); });
  beforeEach(async () => {
    await truncateAll();
    s = await seed("10.000");
    const [ceo] = await d().insert(schema.users).values({ tenantId: s.tenantId, name: "Oʻktam Akbarov", email: "oktam@test.local", phone: "+998 91 555-66-77", passwordHash: "x", role: "ceo" });
    ceoId = Number(ceo.insertId);
    await d().insert(schema.shops).values([
      { tenantId: s.tenantId, name: "Do'stlik savdo", ownerName: "Alisher", phone: "+998901234567" },
      { tenantId: s.tenantId, name: "Скидка 50% всегда", ownerName: "G‘ayrat", phone: "93-777-88-99" },
    ]);
  });
  const shopsFound = async (search: string) =>
    names(await (await import("../../shop-router")).shopRouter.createCaller(ctxFor(db, s.tenantId, ceoId, "ceo")).list({ search, pageSize: 100 }));
  const peopleFound = async (search: string) =>
    names(await (await import("../../user-router")).userRouter.createCaller(ctxFor(db, s.tenantId, ceoId, "ceo")).list({ search, pageSize: 100 }) as never);

  it("магазин находится любым апострофом", async () => {
    for (const typed of ["Do'stlik", "Do’stlik", "Doʻstlik", "Do‘stlik"]) expect(await shopsFound(typed), typed).toEqual(["Do'stlik savdo"]);
    expect(await shopsFound("G'ayrat"), "владелец с другим апострофом").toEqual(["Скидка 50% всегда"]);
  });
  it("«50%» — это знак процента, а не «что угодно»", async () => {
    expect(await shopsFound("50%")).toEqual(["Скидка 50% всегда"]);
    expect(await shopsFound("%")).toEqual(["Скидка 50% всегда"]);
  });
  it("магазин находится по телефону в любой записи и по его концу", async () => {
    expect(await shopsFound("90 123 45 67")).toEqual(["Do'stlik savdo"]);
    expect(await shopsFound("8899")).toEqual(["Скидка 50% всегда"]);
  });
  it("у магазина в списке названа его территория; без территории — пусто, строка не пропадает", async () => {
    const [south] = await d().insert(schema.territories).values({ tenantId: s.tenantId, name: "Юг" });
    await d().insert(schema.shops).values({ tenantId: s.tenantId, name: "Точка на юге", territoryId: Number(south.insertId) });
    const { data } = await (await import("../../shop-router")).shopRouter.createCaller(ctxFor(db, s.tenantId, ceoId, "ceo")).list({ pageSize: 100 });
    const place = (name: string) => data.find(x => x.name === name)?.territoryName;
    expect([place("Точка на юге"), place("Do'stlik savdo")]).toEqual(["Юг", null]);
  });
  it("сотрудник — по почте, телефону и имени с апострофом", async () => {
    expect(await peopleFound("oktam@")).toEqual(["Oʻktam Akbarov"]);
    expect(await peopleFound("915556677")).toEqual(["Oʻktam Akbarov"]);
    expect(await peopleFound("O'ktam")).toEqual(["Oʻktam Akbarov"]);
  });
});
