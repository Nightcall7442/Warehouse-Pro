// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";
import { LangProvider } from "@/i18n";

/**
 * Последняя строка последней страницы ушла из списка (hooks/useLastPage).
 *
 * Возврат со второй страницы одобрили — он вышел из «На рассмотрении», строк
 * стало ровно на одну страницу. Стояло «Возвратов нет» и без кнопок листания:
 * они прячутся, когда всё помещается, а стояли мы на второй. Так же «Приходы».
 *
 * И список инвентаризаций: из документа выходят кнопкой «Назад» браузера —
 * в списке оставались «черновик» и прежний счёт.
 */
const h = vi.hoisted(() => ({ total: 30, asked: [] as Array<{ name: string; page?: number }>, invalidated: [] as string[] }));

vi.mock("@/providers/trpc", () => {
  const rows = [{
    id: 1, status: "pending", returnNumber: "RET-1", arrivalNumber: "ARR-1", createdAt: new Date("2026-12-24T10:00:00Z"), arrivalDate: new Date("2026-12-24"),
    supplierName: "Завод", supplyAmount: 0, supplyPaid: 0, supplyDebt: 0, supplyCurrency: "UZS", totalExpense: "0", shopName: "Хумо", reason: "defect", totalAmount: "100",
  }];
  const utils = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k: string) => k === "invalidate" ? async () => { h.invalidated.push(path.join(".")); } : k === "setData" ? () => {} : utils([...path, k]),
  });
  const stable = utils([]);
  const node = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k: string) => {
      const name = path.join(".");
      if (k === "useUtils") return () => stable;
      if (k === "useQuery") return (input?: { page?: number }) => {
        h.asked.push({ name, page: input?.page });
        const list = name === "returns.list" || name === "arrival.list";
        return {
          data: list ? { data: rows, total: h.total, summary: { total: h.total, expenses: 0, completed: 0, debtUzs: 0, debtUsd: 0 } } : undefined,
          isLoading: false, isError: false, isLoadingError: false, isPlaceholderData: false, error: null, refetch: () => {},
        };
      };
      if (k === "useMutation") return () => ({ mutate: () => {}, isPending: false });
      return node([...path, k]);
    },
  });
  return { trpc: node([]) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "ceo" } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => `${Number(v)} сум`, symbol: "сум" }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {}, ORDER_AFFECTED_ROUTERS: [] }));

import Arrivals from "@/pages/Arrivals";
import Returns from "@/pages/Returns";
import { StockCountSheet } from "@/components/warehouse/StockCountSheet";

const page = (ui: ReactNode) => <LangProvider><MemoryRouter>{ui}</MemoryRouter></LangProvider>;
const lastPage = (name: string) => h.asked.filter(a => a.name === name).at(-1)!.page;

beforeEach(() => { window.scrollTo = () => {}; Object.assign(h, { total: 30, asked: [], invalidated: [] }); });
afterEach(cleanup);

describe("страница, на которой стоим, исчезла — показываем последнюю из оставшихся", () => {
  for (const [title, name, Screen] of [["Возвраты", "returns.list", Returns], ["Приходы", "arrival.list", Arrivals]] as const) {
    it(title, async () => {
      const view = render(page(<Screen />));
      fireEvent.click(screen.getByRole("button", { name: "Далее" }));
      await waitFor(() => expect(lastPage(name)).toBe(2));
      h.total = 25;
      view.rerender(page(<Screen />));
      await waitFor(() => expect(lastPage(name)).toBe(1));
    });
  }
});

describe("документ инвентаризации", () => {
  it("вышли любым путём — список спрашивают заново", () => {
    const view = render(page(<StockCountSheet id={14} warehouses={[{ id: 1, name: "Основной" }]} onBack={() => {}} />));
    expect(h.invalidated).toEqual([]);
    view.unmount();
    expect(h.invalidated).toEqual(["stockCount.list"]);
  });
});
