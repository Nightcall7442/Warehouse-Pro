// @vitest-environment jsdom
/**
 * Вкладки склада: лист пересчёта, сравнение, прогноз одного товара.
 *
 * Считают на складе с телефоном или сканером в руках, и лист терял то, что
 * человек уже сделал:
 *   · код с потерянным нулём («сканер прочитал без него») не находил товар;
 *   · найденное на полке, чего по учёту нет, добавить было нечем;
 *   · не записалось — а число на вид стояло записанным.
 *
 * Нарочные поломки: верни в scanned() сравнение i.barcode === code; убери
 * findByBarcode; в CountedInput зови setTyped(null) и при ошибке; в
 * WarehouseCompare убери ветку isLoadingError.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import type { ReactNode } from "react";
import { LangProvider } from "@/i18n";

type Item = { id: number; productId: number; productName: string; productCode: string; barcode: string | null; unit: string; costPrice: string; expected: string; book: string; counted: string | null };
type Sent = { id: number; productId: number; counted?: number | null; delta?: number };

const h = vi.hoisted(() => ({
  items: [] as unknown[],
  listeners: new Set<() => void>(),
  sent: [] as unknown[],
  refuse: null as string | null,
  catalogue: null as null | { id: number; name: string; unit: string },
  asked: [] as string[],
  applied: 0,
  stock: { data: undefined as unknown, isLoading: false, isLoadingError: false },
  forecast: { data: undefined as unknown, isLoading: false, isLoadingError: false },
  retry: 0,
  toasts: [] as string[],
}));

vi.mock("@/lib/toast", () => ({ notify: Object.fromEntries(["success", "error", "info", "warning"].map(k => [k, (m: string) => { h.toasts.push(m); }])) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/providers/trpc", async () => {
  const { useSyncExternalStore } = await import("react");
  const change = (next: Item[]) => { h.items = next; h.listeners.forEach(f => f()); };
  const items = () => h.items as Item[];
  const useDoc = () => {
    const now = useSyncExternalStore(f => { h.listeners.add(f); return () => h.listeners.delete(f); }, () => h.items);
    return { data: { id: 14, number: "ИНВ-14", status: "draft", warehouseId: 1, createdAt: "2026-12-24T05:00:00Z", appliedAt: null, items: now }, isLoading: false, isLoadingError: false, refetch: vi.fn() };
  };
  // Как сервер: число или прибавка; остаток по учёту возвращается на минуту счёта.
  const write = async (sent: Sent) => {
    h.sent.push(sent);
    if (h.refuse) throw Object.assign(new Error(h.refuse), { data: { code: "BAD_REQUEST" } });
    const had = items().find(i => i.productId === sent.productId);
    const counted = sent.delta != null ? Number(had?.counted ?? 0) + sent.delta : sent.counted ?? null;
    return { counted, book: Number(had?.book ?? 0) };
  };
  const ask = (state: { data: unknown; isLoading: boolean; isLoadingError: boolean }) => ({ useQuery: () => ({ ...state, refetch: () => { h.retry++; } }) });
  return { trpc: {
    settings: { get: { useQuery: () => ({ data: { currency: "UZS", currencySymbol: "сум" } }) } },
    stockCount: {
      get: { useQuery: useDoc },
      list: { useQuery: () => ({ data: [{ id: 14, number: "ИНВ-14", status: "draft", createdAt: "2026-12-24T05:00:00Z", warehouseId: 1, warehouseName: "Основной", counted: 0, lines: 3 }], isLoading: false, isLoadingError: false }) },
      create: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      setCounted: { useMutation: (o: { onSuccess: (r: unknown, sent: Sent) => void }) => ({ isPending: false, mutateAsync: async (sent: Sent) => { const r = await write(sent); o.onSuccess(r, sent); return r; } }) },
      applyCount: { useMutation: () => ({ mutate: () => { h.applied++; }, isPending: false }) },
      cancel: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
    },
    warehouseMulti: { getStock: ask(h.stock) },
    forecast: { demandForecast: ask(h.forecast) },
    useUtils: () => ({
      stockCount: {
        list: { invalidate: vi.fn() },
        get: { invalidate: vi.fn(), setData: (_: unknown, f: (old: { items: Item[] }) => { items: Item[] }) => change(f({ items: items() }).items) },
      },
      warehouse: { valuation: { invalidate: vi.fn() } }, warehouseMulti: { getStock: { invalidate: vi.fn() } },
      product: { findByBarcode: { fetch: async ({ barcode }: { barcode: string }) => { h.asked.push(barcode); return h.catalogue; } } },
    }),
  } };
});

import { StockCounts } from "@/components/warehouse/StockCounts";
import { WarehouseCompare } from "@/components/warehouse/WarehouseCompare";
import { ProductForecast } from "@/components/warehouse/ProductForecast";

const item = (id: number, productName: string, barcode: string | null, book: string): Item =>
  ({ id, productId: 10 + id, productName, productCode: `P-${id}`, barcode, unit: "pcs", costPrice: "1000", expected: book, book, counted: null });
const WAREHOUSES = [{ id: 1, name: "Основной", isDefault: true }, { id: 2, name: "Бухара" }] as never;
const Where = () => <output data-testid="where">{useLocation().search}</output>;
const show = (ui: ReactNode, at = "/warehouse?tab=counts&count=14") => render(<MemoryRouter initialEntries={[at]}><LangProvider>{ui}<Where /></LangProvider></MemoryRouter>);
const field = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;
const scan = async (code: string) => {
  fireEvent.change(screen.getByTestId("stock-count-wedge"), { target: { value: code } });
  await act(async () => { fireEvent.keyDown(screen.getByTestId("stock-count-wedge"), { key: "Enter" }); });
};
const cells = (id: number) => within(screen.getByTestId(`count-row-${id}`)).getAllByRole("cell");
const text = (s: string | null) => (s ?? "").replace(/\s/g, " ");

beforeEach(() => {
  h.items = [item(1, "Йогурт", "0460123456789", "6"), item(2, "Кефир", "4601234567890", "10"), item(3, "Соль", null, "4")];
  h.sent = []; h.asked = []; h.toasts = []; h.refuse = null; h.catalogue = null; h.applied = 0; h.retry = 0;
  Object.assign(h.stock, { data: undefined, isLoading: false, isLoadingError: false });
  Object.assign(h.forecast, { data: undefined, isLoading: false, isLoadingError: false });
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
});
afterEach(cleanup);

describe("лист пересчёта: сканер", () => {
  it("код без потерянного нуля впереди — тот же товар, +1 на каждый писк", async () => {
    show(<StockCounts warehouses={WAREHOUSES} />);
    await scan("460123456789");
    await scan("0460123456789");
    expect(h.sent).toEqual([{ id: 14, productId: 11, delta: 1 }, { id: 14, productId: 11, delta: 1 }]);
    expect(field("Йогурт").value).toBe("2");
    expect(h.asked).toEqual([]);
    expect((screen.getByTestId("stock-count-wedge") as HTMLInputElement).value).toBe("");
  });

  it("свой код товара (P-3) тоже годится", async () => {
    show(<StockCounts warehouses={WAREHOUSES} />);
    await scan("p-3");
    expect(h.sent).toEqual([{ id: 14, productId: 13, delta: 1 }]);
  });

  it("на полке есть, по учёту нет — товар берётся из каталога и попадает в документ", async () => {
    h.catalogue = { id: 77, name: "Халва", unit: "pcs" };
    show(<StockCounts warehouses={WAREHOUSES} />);
    await scan("4780000000777");
    expect(h.asked).toEqual(["4780000000777"]);
    expect(h.sent).toEqual([{ id: 14, productId: 77, delta: 1 }]);
    expect(h.toasts.join()).toContain("Халва: по учёту на этом складе не было");
  });

  it("код никому не принадлежит — сказано, и ничего не записано", async () => {
    show(<StockCounts warehouses={WAREHOUSES} />);
    await scan("4780000000999");
    expect(h.toasts).toEqual(["Нет товара с кодом 4780000000999"]);
    expect(h.sent).toEqual([]);
  });
});

describe("лист пересчёта: числа руками", () => {
  const type = (name: string, value: string) => { fireEvent.focus(field(name)); fireEvent.change(field(name), { target: { value } }); };

  it("Enter записывает и ведёт к следующему товару; разница считается с учётом на минуту счёта", async () => {
    show(<StockCounts warehouses={WAREHOUSES} />);
    field("Йогурт").focus();
    type("Йогурт", "5,5");
    await act(async () => { fireEvent.keyDown(field("Йогурт"), { key: "Enter" }); });
    expect(document.activeElement).toBe(field("Кефир"));
    expect(h.sent).toEqual([{ id: 14, productId: 11, counted: 5.5 }]);
    expect(text(cells(11)[3].textContent)).toBe("−0,5");
    expect(screen.getByText("1 из 3")).toBeTruthy();
  });

  it("не записалось — поле держит набранное и помечено, а в итогах товар не посчитан", async () => {
    h.refuse = "Документ уже применён";
    show(<StockCounts warehouses={WAREHOUSES} />);
    type("Кефир", "9");
    await act(async () => { fireEvent.blur(field("Кефир")); });
    expect(field("Кефир").value).toBe("9");
    expect(field("Кефир").getAttribute("aria-invalid")).toBe("true");
    expect(h.toasts).toEqual(["Кефир: Документ уже применён"]);
    expect(screen.getByText("0 из 3")).toBeTruthy();
    // Причина ушла — то же число записывается со второго раза, набирать заново не надо.
    h.refuse = null;
    await act(async () => { fireEvent.blur(field("Кефир")); });
    expect(field("Кефир").getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByText("1 из 3")).toBeTruthy();
  });

  it("стёрли число — это «не считали», а не ноль; без правки ничего не шлётся", async () => {
    (h.items as Item[])[1].counted = "9.00";
    show(<StockCounts warehouses={WAREHOUSES} />);
    fireEvent.focus(field("Кефир"));
    await act(async () => { fireEvent.blur(field("Кефир")); });
    expect(h.sent).toEqual([]);
    type("Кефир", "");
    await act(async () => { fireEvent.blur(field("Кефир")); });
    expect(h.sent).toEqual([{ id: 14, productId: 12, counted: null }]);
  });

  it("«Осталось» и «Расходятся» показывают своё, а «Применить» сначала называет разницу", async () => {
    const [a, b] = h.items as Item[];
    a.counted = "6"; b.counted = "7";
    show(<StockCounts warehouses={WAREHOUSES} />);
    fireEvent.click(screen.getByRole("button", { name: "Осталось 1" }));
    expect(screen.queryByTestId("count-row-11")).toBeNull();
    expect(screen.getByTestId("count-row-13")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Расходятся 1" }));
    expect(screen.getByTestId("count-row-12")).toBeTruthy();
    expect(screen.queryByTestId("count-row-13")).toBeNull();
    fireEvent.click(screen.getByTestId("stock-count-apply"));
    const ask = await screen.findByText(/Посчитано 2 из 3/);
    expect(text(ask.textContent)).toContain("недостача 3 шт на 3 000 сум");
    expect(h.applied).toBe(0);
    const buttons = screen.getAllByRole("button", { name: "Применить" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(h.applied).toBe(1));
  });
});

describe("открытый лист живёт в адресе", () => {
  it("из списка — в адрес, «Все инвентаризации» — обратно к списку, раздел на месте", () => {
    show(<StockCounts warehouses={WAREHOUSES} />, "/warehouse?tab=counts");
    fireEvent.click(screen.getByRole("button", { name: "Продолжить" }));
    expect(screen.getByTestId("where").textContent).toBe("?tab=counts&count=14");
    expect(screen.getByTestId("count-row-11")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Все инвентаризации/ }));
    expect(screen.getByTestId("where").textContent).toBe("?tab=counts");
  });
});

describe("сравнение складов", () => {
  it("запрос упал — «не удалось» и «Повторить», а не «на складах пока нет товара»", () => {
    h.stock.isLoadingError = true;
    show(<WarehouseCompare warehouses={WAREHOUSES} />);
    expect(screen.getByText("Не удалось загрузить остатки")).toBeTruthy();
    expect(screen.queryByText(/пока нет товара/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.retry).toBe(1);
  });

  it("итог склада — по единицам: штуки с килограммами не складываются", () => {
    const at = (productId: number, productName: string, unit: string, warehouseId: number, available: string) => ({ productId, productName, productCode: null, unit, warehouseId, available, currentStock: available });
    h.stock.data = { data: [at(1, "Вода", "pcs", 1, "120"), at(2, "Сыр", "kg", 1, "38.5"), at(1, "Вода", "pcs", 2, "30")] };
    show(<WarehouseCompare warehouses={WAREHOUSES} />);
    const all = text(document.body.textContent);
    expect(all).toContain("120 шт");
    expect(all).toContain("38,5 кг");
    expect(all).not.toContain("158,5");
  });
});

describe("прогноз одного товара", () => {
  const product = { id: 1, name: "Йогурт", unit: "pcs" };
  it("показывает сумму, нижний и верхний край и говорит словами, как считали", () => {
    h.forecast.data = { method: "SMA-14", historicalPoints: 60, seasonality: false, forecast: [{ date: "2026-12-25", predicted: 10, lower: 6, upper: 15 }, { date: "2026-12-26", predicted: 12, lower: 7, upper: 16 }] };
    show(<ProductForecast product={product} onClose={() => {}} />);
    const all = text(document.body.textContent);
    expect(all).toContain("Скорее всего уйдёт22 шт");
    expect(all).toContain("Не меньше13 шт");
    expect(all).toContain("С запасом31 шт");
    expect(all).toContain("среднее за последние 14 дней");
    expect(all).not.toContain("SMA");
  });

  it("продаж мало — честный отказ, а не пустой график", () => {
    h.forecast.data = { method: null, forecast: [], message: "Not enough data" };
    show(<ProductForecast product={product} onClose={() => {}} />);
    expect(screen.getByText(/нужна хотя бы неделя истории/)).toBeTruthy();
    expect(screen.queryByTestId("forecast-chart")).toBeNull();
  });
});
