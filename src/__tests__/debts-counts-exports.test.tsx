// @vitest-environment jsdom
/**
 * Экраны и файлы показывают то же, что записано.
 *
 *   · инвентаризация сравнивает посчитанное с учётом в минуту счёта (book), а
 *     не с остатком на день создания документа;
 *   · «Возвраты» в Excel — все страницы, а не 25 строк с экрана;
 *   · журнал долгов из каталога выгрузок просит весь набор.
 *
 * Нарочные поломки: верни it.expected в StockCounts; выгружай rows в
 * Returns.tsx; верни pageSize: 500 в report-registry.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { LangProvider } from "@/i18n";

const h = vi.hoisted(() => ({ fetched: [] as Array<Record<string, unknown>>, files: [] as Array<Array<{ data: unknown[] }>>, journal: null as unknown }));

const ret = (id: number) => ({ id, returnNumber: `RET-${id}`, orderId: 1, shopName: "Бахор", status: "completed", reason: "other", totalAmount: "100.00", createdAt: "2026-12-01T08:00:00Z", createdByName: null });

vi.mock("@/providers/trpc", () => {
  const q = (data: unknown) => ({ useQuery: () => ({ data, isLoading: false, isError: false, isLoadingError: false, refetch: vi.fn() }) });
  const m = () => ({ useMutation: () => ({ mutate: vi.fn(), isPending: false }) });
  return { trpc: {
    settings: { get: q({ currency: "UZS", currencySymbol: "сум" }) },
    returns: { list: q({ data: [ret(1)], total: 7000 }), summary: q(undefined), getById: q(undefined), updateStatus: m() },
    shop: { debtJournal: { useQuery: (input: unknown) => { h.journal = input; return {}; } } },
    stockCount: {
      list: q([{ id: 5, number: "ИНВ-5", status: "draft", createdAt: "2026-12-01T08:00:00Z", warehouseId: 1, warehouseName: "Основной", counted: 1, items: 1 }]),
      get: q({ id: 5, number: "ИНВ-5", status: "draft", createdAt: "2026-12-01T08:00:00Z", appliedAt: null, items: [
        // Документ завели при десяти, до счёта продали четыре, на полке шесть.
        { id: 1, productId: 11, expected: "10.00", book: "6.00", counted: "6.00", productName: "Йогурт", productCode: "P-1", barcode: null, unit: "pcs", costPrice: "100" },
      ] }),
      create: m(), setCounted: m(), applyCount: m(), cancel: m(),
    },
    useUtils: () => ({
      returns: { list: { invalidate: vi.fn(), fetch: async (i: { page: number }) => {
        h.fetched.push(i);
        return { data: i.page === 1 ? Array.from({ length: 5000 }, (_, k) => ret(k)) : Array.from({ length: 2000 }, (_, k) => ret(5000 + k)), total: 7000 };
      } } },
      stockCount: { get: { invalidate: vi.fn() }, list: { invalidate: vi.fn() } }, warehouseMulti: { getStock: { invalidate: vi.fn() } },
    }),
  } };
});
vi.mock("@/lib/export", async (orig) => ({ ...(await orig<object>()), exportToExcel: vi.fn(async (sheets: Array<{ data: unknown[] }>) => { h.files.push(sheets); }) }));

const show = (ui: React.ReactElement) => render(<MemoryRouter><LangProvider>{ui}</LangProvider></MemoryRouter>);
afterEach(cleanup);

describe("экраны и файлы сходятся с записанным", () => {
  it("инвентаризация: продажа до счёта — не недостача", async () => {
    const { StockCounts } = await import("@/components/warehouse/StockCounts");
    show(<StockCounts warehouses={[{ id: 1, name: "Основной", isDefault: true }] as never} />);
    fireEvent.click(screen.getByText("Продолжить"));
    const cells = within(await screen.findByTestId("count-row-11")).getAllByRole("cell").map(c => c.textContent);
    // Товар, по учёту, посчитано, разница.
    expect(cells[1]).toBe("6 шт");
    expect(cells[3]).toBe("0");
  });

  it("возвраты: в файле все семь тысяч, а не строки с экрана", async () => {
    const { default: Returns } = await import("@/pages/Returns");
    show(<Returns />);
    fireEvent.click(screen.getByRole("button", { name: /Excel/ }));
    await waitFor(() => expect(h.files).toHaveLength(1));
    expect(h.fetched.map(f => f.page)).toEqual([1, 2]);
    expect(h.files[0][0].data).toHaveLength(7000);
  });

  it("журнал долгов: весь набор за период, днями", async () => {
    const { REPORTS } = await import("@/components/reports/report-registry");
    REPORTS.find(r => r.id === "debt-journal")!.useQuery({ from: "2026-10-01", to: "2026-10-31" } as never, { enabled: false });
    expect(h.journal).toMatchObject({ dateFrom: "2026-10-01", dateTo: "2026-10-31", all: true });
  });
});
