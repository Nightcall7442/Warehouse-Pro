import { describe, it, expect } from "vitest";
import { formatQty } from "@/lib/format";

/**
 * Количество на экране.
 *
 * Печаталось число как в коде: рядом с «1 250 000 сум» стояло «1480 шт» и
 * «85.5 кг». Точка в одной строке читалась то дробью, то разрядом.
 */
describe("formatQty", () => {
  const plain = (s: string) => s.replace(/\s/g, " ");

  it("дробь — с запятой, без хвостовых нулей", () => {
    expect(formatQty("85.500")).toBe("85,5");
    expect(formatQty("2.00")).toBe("2");
    expect(formatQty(0.126, 3)).toBe("0,126");
  });

  it("тысячи — разрядами, и пробел между ними не переносит строку", () => {
    expect(plain(formatQty(1480))).toBe("1 480");
    expect(formatQty(1480)).not.toContain(" ");
  });

  it("пустое и негодное — ноль, а «минус ноль» — просто ноль", () => {
    expect([formatQty(null), formatQty(undefined), formatQty("абв"), formatQty(-0.001)]).toEqual(["0", "0", "0", "0"]);
  });
});
