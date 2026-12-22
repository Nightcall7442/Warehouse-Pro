// @vitest-environment jsdom
/**
 * Окно вечернего расчёта машины.
 *
 *   · количество не подставлено: непосчитанный товар не проводится;
 *   · недостача товара и наличных названа до проведения и уходит только после
 *     подтверждения;
 *   · на сервер едет и то, что было на экране, — по нему он узнаёт, что
 *     курьер успел продать ещё.
 *
 * Нарочная поломка: подставь в поле учётный остаток — упадёт первый тест;
 * убери confirm — второй.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LangProvider } from "@/i18n";

const stub = vi.hoisted(() => ({ settle: vi.fn(), error: vi.fn() }));
const DAY = {
  van: { id: 7, name: "Газель", plate: null, driverId: 3, driverName: "Али" }, since: null,
  lines: [
    { productId: 1, name: "Сок", unit: "pcs", unitPrice: 100, loaded: 6, sold: 3, onHand: 3, sellable: 3 },
    { productId: 2, name: "Вода", unit: "pcs", unitPrice: 50, loaded: 2, sold: 2, onHand: 0, sellable: 0 },
  ],
  sales: [{ id: 1, orderNumber: "№1", shopName: "Альфа", total: 200, paymentMethod: "cash", deliveredAt: null, cash: 200, credit: 0, closed: false }],
  totals: { count: 1, total: 200, cash: 200, nonCash: 0, credit: 0, received: 0 },
};
vi.mock("@/providers/trpc", () => ({
  trpc: {
    van: {
      day: { useQuery: () => ({ data: DAY, isError: false, isFetching: false, refetch: vi.fn() }) },
      settle: { useMutation: () => ({ mutate: stub.settle, isPending: false }) },
    },
  },
}));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => `${v} сум` }) }));
vi.mock("@/lib/toast", () => ({ notify: { error: stub.error, success: vi.fn() } }));

import { VanSettleModal } from "@/components/van/VanSettleModal";

const open = () => render(<LangProvider><VanSettleModal van={{ id: 7, name: "Газель", driverName: "Али" }} onClose={() => {}} /></LangProvider>);
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
beforeEach(() => { localStorage.setItem("lang", "ru"); stub.settle.mockClear(); stub.error.mockClear(); });
afterEach(cleanup);

describe("вечерний расчёт машины", () => {
  it("непосчитанное не проводится; проданного целиком товара в счёте нет", () => {
    open();
    expect((screen.getByTestId("van-count-1") as HTMLInputElement).value).toBe("");
    expect(screen.queryByTestId("van-count-2")).toBeNull();
    fireEvent.click(screen.getByTestId("van-settle-submit"));
    expect(stub.error).toHaveBeenCalledTimes(1);
    expect(stub.settle).not.toHaveBeenCalled();
  });

  it("недостача показана и проводится только после подтверждения", async () => {
    open();
    type("van-count-1", "2");
    type("van-settle-cash", "150");
    expect(screen.getByTestId("van-settle-shortage").textContent).toContain("150 сум");
    fireEvent.click(screen.getByTestId("van-settle-submit"));
    const yes = await screen.findByText("Провести");
    expect(stub.settle).not.toHaveBeenCalled();
    fireEvent.click(yes);
    await waitFor(() => expect(stub.settle).toHaveBeenCalledWith({
      vanId: 7, lines: [{ productId: 1, expected: 3, returned: 2 }], cashExpected: 200, cashReceived: 150, note: undefined,
    }));
  });

  it("всё сошлось — две кнопки, без лишних вопросов", async () => {
    open();
    fireEvent.click(screen.getByTestId("van-settle-all"));
    fireEvent.click(screen.getByTestId("van-settle-cash-all"));
    expect(screen.queryByTestId("van-settle-shortage")).toBeNull();
    fireEvent.click(screen.getByTestId("van-settle-submit"));
    await waitFor(() => expect(stub.settle).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ productId: 1, expected: 3, returned: 3 }], cashReceived: 200 })));
  });
});
