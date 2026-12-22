// @vitest-environment jsdom
/**
 * Окно загрузки машины.
 *
 *   · остаток берётся с основного склада, а не со всех сразу: иначе товар
 *     показывался дважды — со склада и из кузова;
 *   · повтор после ошибки уходит с тем же ключом, новое окно — с новым.
 *
 * Нарочная поломка: убери warehouseId из запроса — упадёт первый тест;
 * создавай ключ в submit — второй.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { LangProvider } from "@/i18n";

const stub = vi.hoisted(() => ({ move: vi.fn(), getStock: vi.fn() }));
vi.mock("@/providers/trpc", () => ({
  trpc: {
    warehouseMulti: {
      list: { useQuery: () => ({ data: [{ id: 4, isDefault: false }, { id: 9, isDefault: true }], isError: false, isLoading: false }) },
      getStock: { useQuery: (input: unknown, opts: { enabled: boolean }) => {
        if (opts.enabled) stub.getStock(input);
        return { data: opts.enabled ? { data: [{ productId: 1, productName: "Сок", available: "8.00" }] } : undefined, isError: false, isLoading: false };
      } },
    },
    van: {
      day: { useQuery: () => ({ data: undefined, isError: false, refetch: vi.fn() }) },
      move: { useMutation: () => ({ mutate: stub.move, isPending: false }) },
    },
  },
}));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));
vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn(), success: vi.fn() } }));

import { VanMoveModal } from "@/components/van/VanMoveModal";

const open = () => render(<LangProvider><VanMoveModal direction="load" van={{ id: 7, name: "Газель", driverName: "Али" } as never} onClose={() => {}} /></LangProvider>);
const fill = () => {
  fireEvent.change(screen.getByTestId("van-search"), { target: { value: "сок" } });
  fireEvent.click(screen.getByText("Сок"));
  fireEvent.change(screen.getByTestId("van-qty-1"), { target: { value: "3" } });
};

beforeEach(() => { stub.move.mockClear(); stub.getStock.mockClear(); });
afterEach(cleanup);

describe("загрузка машины", () => {
  it("ищет только по основному складу", () => {
    open(); fill();
    expect(stub.getStock).toHaveBeenCalledWith(expect.objectContaining({ warehouseId: 9, search: "сок" }));
  });

  it("повтор — тот же ключ, новое окно — новый", () => {
    open(); fill();
    fireEvent.click(screen.getByTestId("van-move-submit"));
    fireEvent.click(screen.getByTestId("van-move-submit"));
    const [a, b] = stub.move.mock.calls.map(c => c[0]);
    expect(a).toMatchObject({ vanId: 7, direction: "load", items: [{ productId: 1, quantity: 3 }] });
    expect(a.idempotencyKey.length).toBeGreaterThanOrEqual(8);
    expect(b.idempotencyKey).toBe(a.idempotencyKey);
    cleanup(); open(); fill();
    fireEvent.click(screen.getByTestId("van-move-submit"));
    expect(stub.move.mock.calls[2][0].idempotencyKey).not.toBe(a.idempotencyKey);
  });
});
