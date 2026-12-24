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
import { getTableConfig, MySqlTable, type MySqlColumn } from "drizzle-orm/mysql-core";
import mysql from "mysql2";
import * as schema from "@db/schema";
import "../sqlite-engine";

const iso = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

/** Синтаксис MySQL, который встречается в этих запросах, — в SQLite. */
function toSqlite(q: string): string {
  return q
    .replace(/\\'/g, "''")
    .replace(/\\"/g, '"')
    .replace(/('\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\.000'/g, "$1'")
    .replace(/UTC_TIMESTAMP\(\)/g, "CURRENT_TIMESTAMP")
    .replace(/DATE_SUB\(([^,()]+), INTERVAL (\d+) MINUTE\)/g, "datetime($1, '-$2 minutes')")
    .replace(/DATE_ADD\(([^,()]+), INTERVAL (\d+) DAY\)/g, "datetime($1, '+$2 days')")
    .replace(/\bDATE\(([\w`.]+) \+ INTERVAL 5 HOUR\)/g, "DATE($1, '+5 hours')")
    .replace(/\((COALESCE\([^()]*\)|[^()]+) \+ INTERVAL 5 HOUR\)/g, "datetime($1, '+5 hours')")
    .replace(/(datetime\([^()]*\)|[\w`.]+) - INTERVAL 5 HOUR/g, "datetime($1, '-5 hours')")
    .replace(/\s+for update\s*$/i, "") // SQLite замков строк не знает
    .replace(/\s+on duplicate key update\s+/i, " ON CONFLICT DO UPDATE SET ")
    .replace(/^(\s*UPDATE \w+) (\w)(\s+SET) \2\./i, "$1 AS $2$3 "); // у SQLite слева от «=» — имя без псевдонима
}

/** Умолчание колонки — выражением SQLite. Номер строки база ставит сама. */
function defaultOf(c: MySqlColumn): string {
  if (c.name === "id" || !c.hasDefault || c.default === undefined || c.default === null) return "NULL";
  if (typeof c.default === "object") return "CURRENT_TIMESTAMP";
  if (typeof c.default === "boolean" || typeof c.default === "number") return String(Number(c.default));
  return `'${String(c.default).replace(/'/g, "''")}'`;
}

/**
 * Пропущенным полям drizzle пишет слово default, а SQLite его в VALUES не
 * понимает. Подставляется умолчание самой колонки: у времени — «сейчас», у
 * необязательной — NULL. Разбирается запрос с «?», до подстановки значений, —
 * запятых и скобок внутри строк в нём нет.
 */
function fillDefaults(text: string, defaults: Map<string, Map<string, string>>): string {
  const m = /^(insert into `(\w+)` \(([^)]*)\) values )([\s\S]*)$/i.exec(text);
  const own = m && defaults.get(m[2]);
  if (!m || !own) return text;
  const columns = m[3].split(",").map(c => c.trim().replace(/`/g, ""));
  let depth = 0, index = 0;
  const values = m[4].replace(/[(),]|\bdefault\b/g, (token) => {
    if (token === "(") { depth++; if (depth === 1) index = 0; }
    else if (token === ")") depth--;
    else if (token === ",") { if (depth === 1) index++; }
    else if (depth === 1) return own.get(columns[index]) ?? "NULL";
    return token;
  });
  return m[1] + values;
}

/** Вся схема — когда проверка идёт через большую операцию и перечислять таблицы незачем. */
export const everyTable = () => Object.values(schema as Record<string, unknown>).filter((v): v is MySqlTable => v instanceof MySqlTable);

export function memoryDb(tables: MySqlTable[]) {
  const raw = new DatabaseSync(":memory:");
  raw.function("UNIX_TIMESTAMP", (v: unknown) => (v == null ? null : Date.parse(`${String(v).replace(" ", "T")}Z`) / 1000));
  raw.function("DATE_FORMAT", (v: unknown, f: unknown) => (v == null ? null : String(v).slice(0, f === "%Y-%m" ? 7 : 10)));
  const numbers = (a: unknown[]) => a.map(Number);
  raw.function("DATEDIFF", (a: unknown, b: unknown) => (a == null || b == null ? null : Math.round((Date.parse(String(a).slice(0, 10)) - Date.parse(String(b).slice(0, 10))) / 86_400_000)));
  raw.function("GREATEST", { varargs: true }, (...a: unknown[]) => Math.max(...numbers(a)));
  raw.function("LEAST", { varargs: true }, (...a: unknown[]) => Math.min(...numbers(a)));
  /** Все запросы, как их получила база. */
  const log: string[] = [];
  const defaults = new Map<string, Map<string, string>>();
  /** Знаков после запятой у колонок DECIMAL: «таблица.колонка» → 2. */
  const scales = new Map<string, number>();
  const json = new Set<string>();
  for (const table of tables) {
    const cfg = getTableConfig(table);
    for (const c of cfg.columns) {
      const scale = /decimal\(\d+,\s*(\d+)\)/i.exec(c.getSQLType());
      if (scale) scales.set(`${cfg.name}.${c.name}`, Number(scale[1]));
      if (c.getSQLType() === "json") json.add(`${cfg.name}.${c.name}`);
    }
    const cols = cfg.columns.map(c => {
      // Деньги и количества — числом: строкой «2» было бы больше «10».
      const type = /int|serial|boolean/i.test(c.getSQLType()) ? "INTEGER" : /decimal/i.test(c.getSQLType()) ? "NUMERIC" : "TEXT";
      return `\`${c.name}\` ${type}${c.name === "id" ? " PRIMARY KEY" : ` DEFAULT ${defaultOf(c)}`}`;
    });
    defaults.set(cfg.name, new Map(cfg.columns.map(c => [c.name, defaultOf(c)])));
    raw.exec(`CREATE TABLE \`${cfg.name}\` (${cols.join(", ")})`);
    // Время в колонку DATE MySQL не кладёт: из «2026-12-25 00:00:00» остаётся день.
    for (const c of cfg.columns.filter(c => c.getSQLType() === "date")) {
      for (const when of ["INSERT", `UPDATE OF \`${c.name}\``]) {
        raw.exec(`CREATE TRIGGER \`${cfg.name}_${c.name}_${when.slice(0, 6)}\` AFTER ${when} ON \`${cfg.name}\` WHEN length(NEW.\`${c.name}\`) > 10
          BEGIN UPDATE \`${cfg.name}\` SET \`${c.name}\` = substr(\`${c.name}\`, 1, 10) WHERE rowid = NEW.rowid; END`);
      }
    }
    // Уникальные ключи: без них повторная вставка проходила бы молча.
    const keys = [...cfg.indexes.filter(i => i.config.unique).map(i => i.config.columns), ...cfg.uniqueConstraints.map(u => u.columns)];
    keys.forEach((columns, n) => {
      const names = columns.map(c => (c as MySqlColumn).name);
      if (names.every(Boolean)) raw.exec(`CREATE UNIQUE INDEX \`${cfg.name}_key${n}\` ON \`${cfg.name}\` (${names.map(c => `\`${c}\``).join(", ")})`);
    });
  }

  /** DECIMAL из MySQL приходит строкой со всеми знаками: «500000.00», а не 500000; JSON — разобранным. */
  const asDriver = (key: string, v: unknown) => {
    if (json.has(key)) return typeof v === "string" ? JSON.parse(v) : v;
    const scale = scales.get(key);
    return scale === undefined || v == null ? v : Number(v).toFixed(scale);
  };
  const read = (stmt: ReturnType<typeof raw.prepare>, asArray: boolean): unknown[] => {
    const cols = stmt.columns().map(c => ({ name: c.name, key: `${c.table}.${c.column}` }));
    if (asArray) stmt.setReturnArrays(true);
    return (stmt.all() as unknown[]).map(row => asArray
      ? (row as unknown[]).map((v, i) => asDriver(cols[i].key, v))
      : Object.fromEntries(cols.map(c => [c.name, asDriver(c.key, (row as Record<string, unknown>)[c.name])])));
  };

  const run = (q: string | { sql: string; rowsAsArray?: boolean }, params: unknown[] = []) => {
    const text = typeof q === "string" ? q : q.sql;
    log.push(mysql.format(text, params as never, false, "local"));
    const stmt = raw.prepare(toSqlite(mysql.format(fillDefaults(text, defaults), params as never, false, "local")));
    if (/^\s*(select|with)/i.test(text)) {
      return [read(stmt, typeof q !== "string" && q.rowsAsArray === true), []];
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
        const column = byKey.get(key);
        if (!column) throw new Error(`memoryDb.put: в таблице ${cfg.name} нет поля «${key}»`);
        names.push(`\`${column.name}\``);
        values.push(value instanceof Date ? iso(value) : typeof value === "boolean" ? Number(value) : (value as string | number | null));
      }
      raw.prepare(`INSERT INTO \`${cfg.name}\` (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...values);
    },
    /** Что лежит в таблице — именами колонок базы. */
    rows(table: MySqlTable): Record<string, string | number | null>[] {
      return read(raw.prepare(`SELECT * FROM \`${getTableConfig(table).name}\` ORDER BY id`), false) as never;
    },
  };
}
