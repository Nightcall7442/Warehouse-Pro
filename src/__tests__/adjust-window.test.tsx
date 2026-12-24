// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LangProvider } from "@/i18n";
import { AdjustModal } from "@/components/warehouse/AdjustModal";

/**
 * «Движение товара» на складе.
 *
 * Окно не давало поставить остаток в ноль — а пересчёт полки часто им и
 * кончается, — и сравнивало списание со всем остатком, хотя сервер отпускает
 * только свободное: человек узнавал об этом отказом после нажатия.
 */
afterEach(cleanup);
const plain = (s: string | null) => (s ?? "").replace(/\s/g, " ");

function open(over: Partial<Parameters<typeof AdjustModal>[0]> = {}) {
  const onSave = vi.fn();
  render(<LangProvider><AdjustModal productId={7} productName="Сахар" currentStock={100} free={60} unit="pcs" unitWeight={0} warehouseId={3} onSave={onSave} onClose={() => {}} isPending={false} {...over} /></LangProvider>);
  const type = (v: string) => fireEvent.change(screen.getByTestId("adjust-qty"), { target: { value: v } });
  const pick = (v: string) => fireEvent.click(screen.getByTestId(`adjust-type-${v}`));
  const apply = () => screen.getByTestId("adjust-submit") as HTMLButtonElement;
  return { onSave, type, pick, apply };
}

describe("окно «Движение товара»", () => {
  it("пересчёт в ноль проходит, приход на ноль — нет", () => {
    const w = open({ free: 100 });
    w.type("0");
    expect(w.apply().disabled).toBe(true);
    w.pick("adjustment");
    expect(w.apply().disabled).toBe(false);
    fireEvent.click(w.apply());
    expect(w.onSave).toHaveBeenCalledWith({ productId: 7, warehouseId: 3, quantity: "0", type: "adjustment", notes: "" });
  });

  it("списать можно только свободное: названо и оно, и обещанное заказам", () => {
    const w = open();
    w.pick("out");
    w.type("70");
    expect(plain(screen.getByTestId("adjust-overdraft").textContent)).toBe("Свободно 60 шт: ещё 40 шт обещано заказам");
    expect(w.apply().disabled).toBe(true);
    w.type("60");
    expect(screen.queryByTestId("adjust-overdraft")).toBeNull();
    expect(w.apply().disabled).toBe(false);
  });

  it("пересчёт не ставит меньше, чем обещано заказам", () => {
    const w = open();
    w.pick("adjustment");
    w.type("39");
    expect(plain(screen.getByTestId("adjust-overdraft").textContent)).toContain("Заказам обещано 40 шт");
    expect(w.apply().disabled).toBe(true);
  });

  it("«Станет» считает на ходу, запятая — дробь", () => {
    const w = open({ unit: "kg" });
    expect(screen.getByTestId("adjust-next").textContent).toBe("—");
    w.type("12,5");
    expect(plain(screen.getByTestId("adjust-next").textContent)).toBe("112,5 кг");
    fireEvent.click(w.apply());
    expect(w.onSave.mock.calls[0][0]).toMatchObject({ quantity: "12.5", type: "in" });
  });
});
