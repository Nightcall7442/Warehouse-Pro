// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { LangProvider } from "@/i18n";
import { BulkCompletionModal } from "@/components/orders/BulkCompletionModal";
import type { BulkEntry, BulkOrder } from "@/components/orders/BulkCompletionModal";

/**
 * Массовое завершение заказов.
 *
 * Проверяется не разметка, а то, что уходит в запрос: этот список пишет
 * деньги по десяткам заказов сразу, и отменить его нельзя. Ошибка здесь стоит
 * дороже обычной — она не падает, а тихо записывает не те суммы.
 *
 * Четыре вещи, каждая из которых ломается молча:
 *
 * 1. По умолчанию предлагается ОСТАТОК, а не полная сумма. Часть денег по
 *    заказу могла быть принята раньше; предложить взять её повторно значит
 *    удвоить выручку и обнулить долг, которого никто не гасил.
 * 2. Возврат уменьшает сумму заказа, а с ней и долг. Иначе магазин остаётся
 *    должен за товар, который вернул.
 * 3. В запрос уходят ВСЕ строки заказа, включая доставленные полностью:
 *    сервер отказывает, если хоть одна пропущена, — «не указана» одинаково
 *    читается и как «доставлена», и как «возвращена».
 * 4. Итог внизу совпадает с тем, что уходит на сервер. Он и есть то
 *    единственное, что человек видит перед нажатием.
 */

const ORDERS: BulkOrder[] = [
  {
    id: 1, orderNumber: "№101", shopName: "Первый", total: "300000.00",
    subtotal: "300000.00", discount: "0.00", alreadyPaid: "0.00", paymentMethod: "cash",
    items: [
      { id: 11, productName: "Товар А", quantity: "2", unitPrice: "100000.00", unit: "шт" },
      { id: 12, productName: "Товар Б", quantity: "1", unitPrice: "100000.00", unit: "шт" },
    ],
  },
  {
    id: 2, orderNumber: "№102", shopName: "Второй", total: "200000.00",
    subtotal: "200000.00", discount: "0.00", alreadyPaid: "50000.00", paymentMethod: "cash",
    items: [{ id: 21, productName: "Товар В", quantity: "4", unitPrice: "50000.00", unit: "шт" }],
  },
];

const window_ = (onSave: (e: BulkEntry[]) => void, orders = ORDERS, missing = 0) => (
  <LangProvider>
    <BulkCompletionModal open onClose={() => {}} orders={orders} missing={missing} currency="сум" saving={false} onSave={onSave} />
  </LangProvider>
);
const open = (onSave: (e: BulkEntry[]) => void, orders = ORDERS, missing = 0) => render(window_(onSave, orders, missing));

const payField = (orderNumber: string) => screen.getByLabelText(new RegExp(`Оплачено ${orderNumber}`));
const save = () => fireEvent.click(screen.getByRole("button", { name: /Записать/ }));

afterEach(cleanup);

describe("массовое завершение заказов", () => {
  it("по умолчанию предлагает остаток, а не полную сумму", () => {
    const onSave = vi.fn();
    open(onSave);
    // Первый заказ ничего не платил — остаток равен сумме.
    expect((payField("№101") as HTMLInputElement).value.replace(/\D/g, "")).toBe("300000");
    // По второму уже принято 50 000 из 200 000 — предлагается 150 000.
    expect((payField("№102") as HTMLInputElement).value.replace(/\D/g, "")).toBe("150000");
  });

  it("отправляет все строки каждого заказа", () => {
    const onSave = vi.fn();
    open(onSave);
    save();

    const entries = onSave.mock.calls[0][0] as BulkEntry[];
    expect(entries).toHaveLength(2);
    expect(entries[0].deliveredItems.map(i => i.itemId).sort()).toEqual([11, 12]);
    expect(entries[1].deliveredItems.map(i => i.itemId)).toEqual([21]);
    // Возвратов не отмечали — доставлено всё заказанное.
    expect(entries[0].deliveredItems).toEqual([
      { itemId: 11, deliveredQuantity: 2 },
      { itemId: 12, deliveredQuantity: 1 },
    ]);
  });

  it("частичная оплата уходит в запрос и видна в итоге", () => {
    const onSave = vi.fn();
    open(onSave);
    fireEvent.change(payField("№101"), { target: { value: "120000" } });

    // Итог «В долг» — 180 000: столько недоплачено по первому заказу.
    // По второму долга нет: там оставлен предложенный остаток целиком.
    //
    // Пробелы нормализуются: русский формат разделяет разряды НЕРАЗРЫВНЫМ
    // пробелом, и точное сравнение со строкой не сходится ни на глаз, ни в
    // выводе теста.
    const norm = (x: string) => x.replace(/\s+/g, " ").trim();
    expect(
      screen.getAllByText((_, el) => norm(el?.textContent ?? "") === "180 000 сум").length,
      "итог «В долг» не сошёлся",
    ).toBeGreaterThan(0);

    save();
    const entries = onSave.mock.calls[0][0] as BulkEntry[];
    expect(entries.find(e => e.orderId === 1)!.paidAmount).toBe("120000.00");
  });

  it("возврат уменьшает сумму заказа и долг", () => {
    const onSave = vi.fn();
    open(onSave);

    // Раскрыть первый заказ и вернуть одну штуку товара А (100 000).
    fireEvent.click(screen.getByRole("button", { expanded: false, name: /Первый/ }));
    fireEvent.change(screen.getByLabelText(/Вернули Товар А/), { target: { value: "1" } });

    save();
    const entries = onSave.mock.calls[0][0] as BulkEntry[];
    const first = entries.find(e => e.orderId === 1)!;
    expect(first.deliveredItems).toEqual([
      { itemId: 11, deliveredQuantity: 1 },
      { itemId: 12, deliveredQuantity: 1 },
    ]);
    // Поле оплаты осталось на 300 000, но заказ теперь стоит 200 000 —
    // больше суммы заказа принять нельзя, иначе сервер откажет.
    expect(Number(first.paidAmount)).toBeLessThanOrEqual(200000);
  });

  it("нетронутое поле идёт за остатком: вернули товар — предлагается меньше", () => {
    open(vi.fn());
    fireEvent.click(screen.getByRole("button", { expanded: false, name: /Первый/ }));
    fireEvent.change(screen.getByLabelText(/Вернули Товар А/), { target: { value: "1" } });
    expect((payField("№101") as HTMLInputElement).value.replace(/\D/g, "")).toBe("200000");
    // Сколько вернули — деньгами: «возврат 3» складывал штуки с килограммами.
    expect(screen.getByRole("button", { name: /Первый/ }).textContent!.replace(/\s/g, " ")).toContain("возврат на 100 000 сум");
  });

  it("заказ «в долг»: оплата не предложена, но вписать её можно", () => {
    const onSave = vi.fn();
    open(onSave, [{ ...ORDERS[0], paymentMethod: "debt" }, ORDERS[1]]);
    expect((payField("№101") as HTMLInputElement).value).toBe("0");
    expect(screen.getByText(/Заказ в долг/)).toBeTruthy();
    save();
    expect((onSave.mock.calls[0][0] as BulkEntry[]).map(e => e.paidAmount)).toEqual(["0.00", "150000.00"]);
    fireEvent.change(payField("№101"), { target: { value: "70000" } });
    expect(screen.queryByText(/Заказ в долг/)).toBeNull();
    save();
    expect((onSave.mock.calls[1][0] as BulkEntry[])[0].paidAmount).toBe("70000.00");
  });

  it("вписали больше остатка — запишется остаток, и строка об этом говорит", () => {
    const onSave = vi.fn();
    open(onSave);
    expect(screen.queryByText(/Больше остатка/)).toBeNull();
    fireEvent.change(payField("№102"), { target: { value: "200000" } });
    expect(screen.getByText(/Больше остатка/).textContent!.replace(/\s/g, " ")).toBe("Больше остатка — запишется 150 000 сум");
    save();
    expect((onSave.mock.calls[0][0] as BulkEntry[])[1].paidAmount).toBe("150000.00");
  });

  it("единица — словом экрана, а не кодом базы; удалённые из отмеченных названы числом", () => {
    open(vi.fn(), [{ ...ORDERS[0], items: [{ ...ORDERS[0].items[0], quantity: "85.5", unit: "kg" }, { ...ORDERS[0].items[1], unit: "pcs" }] }], 2);
    fireEvent.click(screen.getByRole("button", { expanded: false, name: /Первый/ }));
    const lines = document.querySelector(".batch-lines")!.textContent!.replace(/\s/g, " ");
    expect(lines).toContain("85,5 кг × 100 000");
    expect(lines).toContain("1 шт × 100 000");
    expect(lines).not.toMatch(/pcs|kg/);
    expect(screen.getByText(/Ещё 2 из отмеченных уже удалены/)).toBeTruthy();
  });

  it("набор обновился под рукой — вписанное не стёрто", () => {
    const onSave = vi.fn();
    const { rerender } = open(onSave);
    fireEvent.change(payField("№101"), { target: { value: "120000" } });
    // Второй заказ удалили на другом компьютере: список пришёл без него.
    rerender(window_(onSave, [ORDERS[0]], 1));
    save();
    expect((onSave.mock.calls[0][0] as BulkEntry[]).map(e => [e.orderId, e.paidAmount])).toEqual([[1, "120000.00"]]);
  });

  it("нулевая оплата допустима — весь заказ уходит в долг", () => {
    const onSave = vi.fn();
    open(onSave);
    fireEvent.change(payField("№101"), { target: { value: "0" } });
    save();
    const entries = onSave.mock.calls[0][0] as BulkEntry[];
    expect(entries.find(e => e.orderId === 1)!.paidAmount).toBe("0.00");
  });
});
