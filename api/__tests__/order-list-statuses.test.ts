import { describe, it, expect } from "vitest";
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { list } from "../services/order-read";
import type { Db } from "../services/order-shared";

/**
 * Список заказов умеет отбирать по нескольким состояниям сразу.
 *
 * «В работе» у агента — это и собирают, и везут. Экран отбирал сам, из
 * загруженных двухсот строк: у агента с тысячей заказов «Отменены» находились
 * не все.
 *
 * Условия обоих запросов (строки и счётчик) переводит настоящий диалект MySQL.
 */
function fakeDb() {
  const wheres: SQL[] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "from", "leftJoin", "orderBy", "limit", "offset"]) chain[m] = () => chain;
  chain.where = (w: SQL) => { wheres.push(w); return chain; };
  chain.then = (ok: (rows: unknown[]) => unknown) => Promise.resolve([]).then(ok);
  return { db: chain as unknown as Db, wheres };
}
const dialect = new MySqlDialect();
const asked = async (filters: Record<string, unknown>) => {
  const { db, wheres } = fakeDb();
  await list(db, 7, filters, { userId: 42, userRole: "agent" });
  return wheres.map(w => dialect.sqlToQuery(w));
};

describe("order.list — statuses", () => {
  it("два состояния — оба в условии и у строк, и у счётчика, заказы — только свои", async () => {
    const both = await asked({ statuses: ["processing", "shipped"] });
    expect(both).toHaveLength(2);
    for (const { sql, params } of both) {
      expect(sql).toContain("`orders`.`status` in (?, ?)");
      expect(sql).toContain("`orders`.`agent_id` = ?");
      expect(params).toEqual([7, "processing", "shipped", 42]);
    }
  });

  it("пустой набор ничего не отсекает", async () => {
    for (const { sql } of await asked({ statuses: [] })) expect(sql).not.toContain("`status`");
  });
});
