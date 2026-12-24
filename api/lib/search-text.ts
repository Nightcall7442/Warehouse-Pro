import { eq, like, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { products, suppliers, users } from "@db/schema";
import { APOSTROPHES, PHONE_TAIL, phoneDigits } from "@contracts/search-text";

export { PHONE_TAIL, phoneDigits };

/*
  Одно правило поиска на все списки.

  ── Что было ────────────────────────────────────────────────

  Строку поиска «очищали от SQL-инъекций»: вырезали кавычки, апострофы, «;» и
  «--». Запросам это ничего не давало — значение и так уходит параметром, — а
  узбекские имена ломало: «O'tkir» искался как «Otkir», «Do'stlik» как
  «Dostlik», и магазин, товар, сотрудник или поставщик с апострофом не
  находился никогда. В одних списках поиск был по названию, владельцу и
  телефону, в других на том же месте — только по названию.

  Апостроф и телефон — по правилу из contracts/search-text.ts: тем же
  сравнивают строки списки, которые уже на экране.
*/

/** Кусок для LIKE: %, _ и \ — обычные буквы, апостроф — любой знак. */
export function likeTerm(raw: string): string {
  return `%${raw.trim().replace(/[\\%_]/g, "\\$&").replace(APOSTROPHES, "_")}%`;
}

/** « OR телефон подходит» — или пусто, если строка на телефон не похожа. */
export function orPhone(column: SQLWrapper, raw: string, atLeast = 5): SQL {
  const digits = phoneDigits(raw, atLeast);
  return digits ? sql` OR REGEXP_REPLACE(${column}, '[^0-9]', '') LIKE ${`%${digits}%`}` : sql``;
}

/**
 * Товар: название или код кусочком, штрих-код целиком — его читает сканер, а
 * «12» в середине чужого штрих-кода не находка.
 */
export function productMatches(raw: string): SQL {
  const term = likeTerm(raw);
  return or(like(products.name, term), like(products.code, term), eq(products.barcode, raw.trim()))!;
}

/** Сотрудник: имя, почта, телефон. */
export function personMatches(raw: string): SQL {
  const term = likeTerm(raw);
  return sql`(${users.name} LIKE ${term} OR ${users.email} LIKE ${term}${orPhone(users.phone, raw, PHONE_TAIL)})`;
}

/** Поставщик: название, контактное лицо, ИНН, телефон. */
export function supplierMatches(raw: string): SQL {
  const term = likeTerm(raw);
  return sql`(${suppliers.name} LIKE ${term} OR ${suppliers.contactName} LIKE ${term} OR ${suppliers.inn} LIKE ${term}${orPhone(suppliers.phone, raw, PHONE_TAIL)})`;
}
