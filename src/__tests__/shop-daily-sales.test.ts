import { describe, it, expect } from "vitest";
import { dailySales } from "@/components/shops/daily-sales";

/**
 * График продаж магазина: каждый день месяца на своём месте.
 *
 * Сервер отдаёт только дни с заказами. Линия через четыре таких дня рисовала
 * продажи каждый день, хотя магазин берёт товар раз в неделю.
 *
 * Нарочная поломка: верни из dailySales сами строки сервера — падают первый и
 * второй; начни окно с today − 29 без оглядки на строки — падает третий.
 */
const day = (date: string, revenue: number) => ({ date, revenue, orders: 1 });

describe("продажи магазина по дням", () => {
  it("тридцать дней подряд, без продаж — ноль", () => {
    const out = dailySales([day("2026-12-05", 100), day("2026-12-19", 200)], "2026-12-23");
    expect(out).toHaveLength(30);
    expect(out[0].date).toBe("2026-11-24");
    expect(out[29].date).toBe("2026-12-23");
    expect(out.filter(d => d.revenue === 0)).toHaveLength(28);
    expect(out.find(d => d.date === "2026-12-19")).toEqual(day("2026-12-19", 200));
  });

  it("через границу года дни идут подряд", () => {
    const out = dailySales([], "2027-01-02", 4).map(d => d.date);
    expect(out).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("неполный 31-й день с краю окна не теряет денег", () => {
    const rows = [day("2026-11-23", 700), day("2026-12-23", 300)];
    const out = dailySales(rows, "2026-12-23");
    expect(out).toHaveLength(31);
    expect(out.reduce((a, d) => a + d.revenue, 0)).toBe(1000);
  });
});
