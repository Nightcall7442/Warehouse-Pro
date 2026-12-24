import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Магазин ищется по владельцу и телефону, а не только по вывеске.
 *
 * Оператор на звонке знает номер или имя хозяина; строка поиска отвечала
 * только на название, и список листали руками. Что именно правило находит,
 * проверяет search-one-rule.test.ts; здесь — что список спрашивает им, а не
 * своим условием. Подсказка в поле — тем же тестом: без неё человек не узнает,
 * что телефон вообще можно набрать.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

describe("поиск магазина", () => {
  it("список магазинов ищет общим правилом: название, владелец, телефон", () => {
    const src = read("api/shop-router.ts");
    const list = src.slice(src.indexOf("  list: "), src.indexOf("\n  getById:"));
    expect(list, "у списка снова своё условие поиска").toContain("conditions.push(shopMatches(input.search, shops, PHONE_TAIL))");
    expect(read("api/lib/order-search.ts")).toContain("(${shop.name} LIKE ${term} OR ${shop.ownerName} LIKE ${term}${orPhone(shop.phone, raw, atLeast)})");
  });

  it("подсказка в поле называет все три поля, на двух языках", () => {
    const src = read("src/components/shops/ShopFilters.tsx");
    expect(src).toContain('t("Название, владелец, телефон…", "Nomi, egasi, telefon…")');
  });
});
