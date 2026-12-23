/**
 * База для проверок, где считает сам SQL: настоящий drizzle, настоящая сборка
 * запроса mysql2, а выполняет его SQLite в памяти (node:sqlite).
 *
 * Зачем не подделка построителя: ошибки таких запросов — в самом SQL. Подделка,
 * разбирающая where, согласилась бы с «plan_date = 22-е 19:00» так же охотно,
 * как с правильным днём. Здесь запрос проходит весь путь: drizzle собирает
 * строку, mysql2 подставляет значения (Date — местным временем процесса, как в
 * бою), база сравнивает, драйвер отдаёт TIMESTAMP и DATE строками.
 *
 * Отличие от MySQL одно: DATE и TIMESTAMP сравниваются строками. Для границ
 * «ГГГГ-ММ-ДД ЧЧ:ММ:СС» и дней «ГГГГ-ММ-ДД» ответ тот же.
 */
import { DatabaseSync } from "node:sqlite";
import { drizzle } from "drizzle-orm/mysql2";
import { getTableConfig, type MySqlTable } from "drizzle-orm/mysql-core";
import mysql from "mysql2";
import "../sqlite-engine";

const iso = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/** Синтаксис MySQL, который встречается в этих запросах, — в SQLite. */
function toSqlite(q: string): string {
  return q
    .replace(/\\'/g, "''")
    .replace(/('\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\.000'/g, "$1'")
    .replace(/DATE_SUB\(([^,()]+), INTERVAL (\d+) MINUTE\)/g, "datetime($1, '-$2 minutes')")
    .replace(/DATE_ADD\(([^,()]+), INTERVAL (\d+) DAY\)/g, "datetime($1, '+$2 days')")
    .replace(/\(([^()]+) \+ INTERVAL 5 HOUR\)/g, "datetime($1, '+5 hours')")
    .replace(/(datetime\([^()]*\)|[\w`.]+) - INTERVAL 5 HOUR/g, "datetime($1, '-5 hours')")
    .replace(/ for update$/i, "") // SQLite замков строк не знает
    // Вставка drizzle: default у номера — следующий номер, у времени — «сейчас».
    .replace(/\(default,/g, "(NULL,").replace(/, default(?=[,)])/g, ", CURRENT_TIMESTAMP");
}

export function memoryDb(tables: MySqlTable[]) {
  const raw = new DatabaseSync(":memory:");
  raw.function("UNIX_TIMESTAMP", (v: unknown) => (v == null ? null : Date.parse(`${String(v).replace(" ", "T")}Z`) / 1000));
  raw.function("DATE_FORMAT", (v: unknown, f: unknown) => (v == null ? null : String(v).slice(0, f === "%Y-%m" ? 7 : 10)));
  /** Все запросы, как их получила база. */
  const log: string[] = [];
  for (const table of tables) {
    const cfg = getTableConfig(table);
    const cols = cfg.columns.map(c => {
      const type = /int|serial|boolean/i.test(c.getSQLType()) ? "INTEGER" : "TEXT";
      return `\`${c.name}\` ${type}${c.name === "id" ? " PRIMARY KEY" : ""}`;
    });
    raw.exec(`CREATE TABLE \`${cfg.name}\` (${cols.join(", ")})`);
  }

  const run = (q: string | { sql: string; rowsAsArray?: boolean }, params: unknown[] = []) => {
    const text = typeof q === "string" ? q : q.sql;
    const sent = mysql.format(text, params as never, false, "local");
    log.push(sent);
    const stmt = raw.prepare(toSqlite(sent));
    if (/^\s*(select|with)/i.test(text)) {
      if (typeof q !== "string" && q.rowsAsArray) (stmt as unknown as { setReturnArrays(v: boolean): void }).setReturnArrays(true);
      return [stmt.all(), []];
    }
    const res = stmt.run();
    return [{ affectedRows: Number(res.changes), insertId: Number(res.lastInsertRowid) }, []];
  };
  const client = { query: async (q: never, p: never) => run(q, p), execute: async (q: never, p: never) => run(q, p) };

  return {
    db: drizzle(client as never) as never,
    log,
    /** Положить строку полями схемы: Date → «ГГГГ-ММ-ДД ЧЧ:ММ:СС» по UTC, как хранит MySQL. */
    put(table: MySqlTable, row: Record<string, unknown>) {
      const cfg = getTableConfig(table);
      const byKey = new Map(Object.entries(table as unknown as Record<string, { name: string }>));
      const names: string[] = [];
      const values: (string | number | null)[] = [];
      for (const [key, value] of Object.entries(row)) {
        names.push(`\`${byKey.get(key)!.name}\``);
        values.push(value instanceof Date ? iso(value) : typeof value === "boolean" ? Number(value) : (value as string | number | null));
      }
      raw.prepare(`INSERT INTO \`${cfg.name}\` (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...values);
    },
  };
}
