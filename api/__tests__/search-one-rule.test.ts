import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";
import { shops } from "@db/schema";
import { finder } from "@contracts/search-text";
import { likeTerm, personMatches, productMatches, supplierMatches, PHONE_TAIL } from "../lib/search-text";
import { shopMatches } from "../lib/order-search";

/**
 * Поиск находит то, что человек видит на экране.
 *
 * ── Что было ────────────────────────────────────────────────
 *
 *   · Из строки поиска вырезались апострофы («защита от SQL-инъекций», хотя
 *     значение и так уходит параметром): «O'tkir» искался как «Otkir», и
 *     магазин, товар, сотрудник или поставщик с апострофом не находился.
 *   · oʻ с узбекской раскладки телефона и o’ с айфона не совпадали с o' из
 *     базы.
 *   · «Пользователи» обещали поиск «Имя или почта», а искали одно имя.
 *   · Телефон магазина сравнивался буквами: «90 123 45 67» не находил
 *     «+998901234567».
 *   · В списках на экране пробел в конце — его ставит клавиатура телефона
 *     после подсказанного слова — прятал всё.
 *
 * Что по этим условиям находит сама MySQL —
 * real-db/search-finds-names.test.ts.
 */
const built = (condition: SQL) => new MySqlDialect().sqlToQuery(condition);

describe("кусок для LIKE", () => {
  it("любой апостроф подходит под любой", () => {
    for (const typed of ["O'tkir", "O’tkir", "Oʻtkir", "O‘tkir", "Oʼtkir", "O`tkir"]) expect(likeTerm(typed), typed).toBe("%O_tkir%");
  });
  it("знаки шаблона — обычные буквы: «50%» не находит всё подряд", () => {
    expect(likeTerm("50%")).toBe("%50\\%%");
    expect(likeTerm("a_b")).toBe("%a\\_b%");
    expect(likeTerm("a\\b")).toBe("%a\\\\b%");
  });
  it("пробелы по краям не мешают", () => expect(likeTerm("  Савдо ")).toBe("%Савдо%"));
});

describe("что ищется", () => {
  it("сотрудник — по имени, почте и телефону", () => {
    const byMail = built(personMatches("akbar@"));
    expect(byMail.sql).toContain("`users`.`name` LIKE ?");
    expect(byMail.sql, "почту поле обещает, а поиск её не смотрит").toContain("`users`.`email` LIKE ?");
    expect(byMail.params).toEqual(["%akbar@%", "%akbar@%"]);
    expect(built(personMatches("90 123 45 67")).params).toContain("%901234567%");
  });
  it("магазин — по названию, владельцу и цифрам телефона; хватает последних четырёх", () => {
    expect(built(shopMatches("90 123 45 67", shops, PHONE_TAIL)).params).toContain("%901234567%");
    expect(built(shopMatches("4567", shops, PHONE_TAIL)).sql).toContain("REGEXP_REPLACE(`shops`.`phone`");
    // На «Заказах» короткое число — номер заказа, а не чей-то телефон.
    expect(built(shopMatches("4567", shops)).sql).not.toContain("REGEXP_REPLACE");
  });
  it("товар — название или код кусочком, штрих-код только целиком", () => {
    const q = built(productMatches("MLK"));
    expect(q.sql).toBe("(`products`.`name` like ? or `products`.`code` like ? or `products`.`barcode` = ?)");
    expect(q.params).toEqual(["%MLK%", "%MLK%", "MLK"]);
  });
  it("поставщик — название, контактное лицо, ИНН, телефон", () => {
    const q = built(supplierMatches("301 234"));
    for (const col of ["name", "contact_name", "inn"]) expect(q.sql).toContain(`\`suppliers\`.\`${col}\` LIKE ?`);
    expect(q.params).toContain("%301234%");
  });
});

describe("поиск по списку, который уже на экране", () => {
  it("апостроф, регистр, «ё» и пробел в конце", () => {
    expect(finder("oʻtkir ")("O'tkir do'koni")).toBe(true);
    expect(finder("O’TKIR")("O‘tkir")).toBe(true);
    expect(finder("мёд")("Мед цветочный")).toBe(true);
    expect(finder("рахмат  савдо")("Рахмат Савдо")).toBe(true);
    expect(finder("нет")("Рахмат", null, undefined)).toBe(false);
  });
  it("пустая строка подходит под всё, но искать по ней нечего", () => {
    const hit = finder("   ");
    expect(hit(null)).toBe(true);
    expect(hit.any).toBe(false);
    expect(hit.phone("+998901234567")).toBe(false);
  });
  it("телефон — по цифрам", () => {
    expect(finder("90 123").phone("+998 90 123-45-67")).toBe(true);
    expect(finder("+998 90 123 45 67").phone("901234567")).toBe(true);
    expect(finder("Рахмат 123").phone("+998901234567")).toBe(false);
  });
});

/*
  Второе правило рядом с первым расходится с ним через месяц: так и вышло с
  «очисткой» — часть списков её звала, часть нет.
*/
describe("правило одно", () => {
  const files = (dir: string): string[] => readdirSync(join(process.cwd(), dir)).flatMap(name => {
    const path = `${dir}/${name}`;
    if (name === "__tests__" || name === "node_modules") return [];
    return statSync(join(process.cwd(), path)).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
  const guilty = (dir: string, own: RegExp, except: string[] = []) => files(dir)
    .filter(f => !except.includes(f))
    .flatMap(f => readFileSync(join(process.cwd(), f), "utf8").split("\n").flatMap((l, i) => own.test(l) ? [`${f}:${i + 1}`] : []));

  it("сервер не собирает «%строка%» сам", () => {
    // audit-log.ts: отбор по действию («order.», «%.delete»), а не поиск.
    expect(guilty("api", /`%\$\{|"%" \+/, ["api/lib/search-text.ts", "api/services/audit-log.ts"])).toEqual([]);
  });
  it("экраны не сравнивают строки своим toLowerCase().includes()", () => {
    expect(guilty("src", /toLowerCase\(\)\??\.includes\(/)).toEqual([]);
  });
});
