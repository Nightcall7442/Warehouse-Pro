// @vitest-environment jsdom
/**
 * Кнопка «Excel» в карточке заказа.
 *
 * Единица стояла в названии колонки («Кол-во (шт)»), а колонки брались по
 * первой строке: в заказе, где рядом штуки и килограммы, количество сахара в
 * файл не попадало вовсе — ни числом, ни словом.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({ exportToExcel: vi.fn() }));
vi.mock("@/lib/excel", () => ({ exportToExcel: h.exportToExcel }));

import { exportOrder } from "@/lib/order-doc";

const item = (productName: string, unit: string, quantity: string, deliveredQuantity: string | null, subtotal: string) =>
  ({ productName, productCode: "K-1", unit, quantity, deliveredQuantity, unitPrice: "12000.00", subtotal });
const order = (over: object = {}) => ({
  orderNumber: "ORD-7", status: "delivered", shop: { name: "Рахмат" }, agent: { name: "Азиз" }, total: "90000.00", discount: "10000.00",
  items: [item("Cola", "pcs", "5.000", "4.000", "60000.00"), item("Сахар", "kg", "2.500", null, "40000.00")],
  ...over,
}) as never;
type Args = [Array<Record<string, unknown>>, string, string, string, { sum: string[] }];
const file = () => h.exportToExcel.mock.calls[0] as Args;

beforeEach(() => h.exportToExcel.mockReset());

describe("заказ в Excel", () => {
  it("штуки и килограммы — оба со своим количеством, числом", async () => {
    await exportOrder(order(), "ru");
    const [rows, name, , title, options] = file();
    expect(rows.map(r => [r["Товар"], r["Заказано"], r["Доставлено"], r["Ед."], r["Цена"], r["Сумма"]])).toEqual([
      ["Cola", 5, 4, "шт", 12000, 60000], ["Сахар", 2.5, 2.5, "кг", 12000, 40000],
    ]);
    expect(name).toBe("order-ORD-7");
    // Сумма строк — без скидки: заголовок говорит, сколько к оплате на самом деле.
    expect(title.replace(/\s/g, " ")).toBe("Заказ ORD-7 · Рахмат · скидка 10 000, к оплате 90 000");
    expect(options).toEqual({ sum: ["Сумма"] });
  });

  it("ещё не привезли — колонки «Доставлено» нет; по-узбекски — узбекские слова", async () => {
    await exportOrder(order({ discount: "0", items: [item("Cola", "pcs", "5", null, "60000")] }), "uz");
    const [rows, , , title, options] = file();
    expect(Object.keys(rows[0])).toEqual(["Buyurtma", "Do'kon", "Agent", "Holat", "Mahsulot", "Kod", "Birlik", "Buyurtma qilingan", "Narx", "Summa"]);
    expect([rows[0]["Birlik"], title, options.sum]).toEqual(["dona", "Buyurtma ORD-7 · Rahmat".replace("Rahmat", "Рахмат"), ["Summa"]]);
  });
});
