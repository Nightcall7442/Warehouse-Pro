// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, Route, Routes } from "react-router";

/**
 * Длинные списки рисуются окном из 100 строк, а отбор идёт по всему списку.
 *
 * Что было: каталог агента, выбор товара в заказе, сравнение складов и
 * магазины прайс-листа рисовали всё разом. На тысяче товаров экран открывался
 * секундами, и каждый «+» и каждая буква поиска перерисовывали все карточки.
 *
 * Нарочная поломка: в useRenderWindow верни `shown: items` — падают все
 * «ровно 100»; в PriceListEditor дай toggleAllShops брать shopsWin.shown —
 * падает «Отметить найденные».
 */
const h = vi.hoisted(() => ({ products: [] as unknown[], stock: [] as unknown[], shops: [] as unknown[], setShops: vi.fn() }));

vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }), useTranslate: () => (ru: string) => ru }));
vi.mock("@/providers/trpc", () => {
  const q = (get: () => unknown) => ({ useQuery: () => ({ data: get(), isLoading: false, isLoadingError: false, refetch: vi.fn() }) });
  const m = (fn: (i: unknown) => unknown = () => ({})) => ({ useMutation: () => ({ mutate: fn, mutateAsync: async (i: unknown) => fn(i), isPending: false }) });
  const detail = { id: 1, name: "Опт", items: [], assignments: [] };
  const shopMap: unknown[] = [];
  return {
    trpc: {
      product: { listAll: q(() => h.products), list: q(() => ({ data: [] })) },
      warehouseMulti: { getStock: q(() => ({ data: h.stock })) },
      shop: { list: q(() => ({ data: h.shops })) },
      priceList: new Proxy({ getById: q(() => detail), shopMap: q(() => shopMap), setShops: m(h.setShops) } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? m() }),
      useUtils: () => ({ priceList: { invalidate: async () => {} } }),
    },
  };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 7, role: "agent" } }) }));
vi.mock("@/hooks/useOfflineCopy", () => ({
  useOfflineCopy: (_k: string, live: unknown) => ({ data: live, fromCopy: false, savedAt: null }),
  useShopPrices: () => ({ data: undefined }),
}));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "UZS", fmt: (v: unknown) => String(v) }) }));
vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import Catalog from "@/pages/Catalog";
import PriceListEditor from "@/pages/PriceListEditor";
import { ProductSelector } from "@/components/orders/ProductSelector";
import { WarehouseCompare } from "@/components/warehouse/WarehouseCompare";
import type { OrderItem } from "@/components/orders/types";

const N = 250;
const pad = (n: number) => String(n).padStart(3, "0");
const ids = Array.from({ length: N }, (_, i) => i + 1);
const count = (re: RegExp) => screen.queryAllByTestId(re).length;
const searchBox = () => document.querySelector("input") as HTMLInputElement;
const type = (value: string) => fireEvent.change(searchBox(), { target: { value } });

beforeEach(() => {
  cleanup();
  localStorage.clear();
  h.setShops.mockReset().mockReturnValue({ added: N, removed: 0, moved: 0 });
  h.products = ids.map(id => ({ id, name: `Товар ${pad(id)}`, code: `C${pad(id)}`, category: null, unitPrice: "100", basePrice: "100", available: "50", unit: "pcs", photoUrl: null, markdown: null, tiers: null }));
  h.stock = ids.map(id => ({ productId: id, productName: `Товар ${pad(id)}`, productCode: null, unit: "pcs", warehouseId: 1, available: "2", currentStock: "2" }));
  h.shops = ids.map(id => ({ id, name: `Магазин ${pad(id)}`, city: "Ташкент", address: null }));
});

describe("каталог агента", () => {
  it("100 карточек, дальше по кнопке; поиск видит весь каталог и сбрасывает окно", () => {
    render(<MemoryRouter><Catalog /></MemoryRouter>);
    expect(screen.getByText(/Найдено: 250/)).toBeTruthy();
    expect(count(/^catalog-card-/)).toBe(100);
    const more = screen.getByTestId("catalog-show-more");
    expect(more.textContent).toBe("Показать ещё 100 (осталось 150)");
    fireEvent.click(more);
    expect(count(/^catalog-card-/)).toBe(200);
    type("Товар");
    expect(count(/^catalog-card-/)).toBe(100);
    type("Товар 237");
    expect(screen.getByTestId("catalog-card-237")).toBeTruthy();
    expect(count(/^catalog-card-/)).toBe(1);
    expect(screen.queryByTestId("catalog-show-more")).toBeNull();
  });
});

describe("выбор товара в заказе", () => {
  it("«+» не сворачивает открытое окно; товар за окном находится поиском и кладётся", () => {
    let cart: OrderItem[] = [];
    const Host = () => { const [items, set] = useState<OrderItem[]>([]); cart = items; return <ProductSelector items={items} onChange={set} />; };
    render(<Host />);
    expect(count(/^product-row-/)).toBe(100);
    fireEvent.click(screen.getByTestId("products-show-more"));
    fireEvent.click(screen.getByTestId("product-add-150"));
    expect(count(/^product-row-/)).toBe(200);
    type("Товар 237");
    fireEvent.click(screen.getByTestId("product-add-237"));
    expect(cart.map(i => i.productId)).toEqual([150, 237]);
  });
});

describe("сравнение складов", () => {
  it("100 строк, а итог внизу — по всем найденным", () => {
    render(<WarehouseCompare warehouses={[{ id: 1, name: "Основной" }]} />);
    const table = screen.getByTestId("compare-table");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(100);
    expect(table.querySelector("tfoot")?.textContent).toContain("500");
    type("Товар 237");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  });
});

describe("магазины прайс-листа", () => {
  it("100 строк, а «Отметить найденные» берёт и ненарисованные", async () => {
    render(<MemoryRouter initialEntries={["/p/1"]}><Routes><Route path="/p/:id" element={<PriceListEditor />} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getByText(/^Магазины · /));
    expect(count(/^price-shop-\d+$/)).toBe(100);
    fireEvent.click(screen.getByTestId("price-shops-all"));
    fireEvent.click(screen.getByText("Сохранить магазины"));
    await vi.waitFor(() => expect(h.setShops).toHaveBeenCalled());
    expect((h.setShops.mock.calls[0][0] as { shopIds: number[] }).shopIds).toHaveLength(N);
  });
});
