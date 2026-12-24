// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LangProvider } from "@/i18n";
import { fitEm } from "@/lib/fit-em";

/**
 * Таблица влезает в ноутбук и планшет.
 *
 * Обход сайта 25.12.2026 на 1280 точках с раскрытым меню: у «Возвратов» и
 * «Приходов» правый край был срезан вместе с кнопками — «Одобрить» и
 * «Отклонить» не нажать, по-узбекски за краем оказывалось 124 точки. На 1440
 * всё помещалось, поэтому никто этого не видел.
 *
 * Второстепенное уходит строкой под главное, ниже 1024 список идёт карточками,
 * а рамка таблицы в любом случае прокручивается, а не режет.
 */
vi.mock("@/providers/trpc", () => {
  const rows = [{
    id: 1, status: "pending", returnNumber: "RET-1", arrivalNumber: "ARR-1", createdAt: new Date("2026-12-24T10:00:00Z"), arrivalDate: new Date("2026-12-24"),
    supplierName: "Завод", supplyAmount: 900, supplyPaid: 400, supplyDebt: 500, supplyCurrency: "UZS", totalExpense: "0", shopName: "Хумо", reason: "defect", totalAmount: "100",
  }];
  const past = [
    { id: 1, vanName: "Дамас", driverName: "Рустам", createdAt: new Date("2026-12-24T14:00:00Z"), salesTotal: 5000, salesCount: 3, cashReceived: 1200, cashClaimed: 1500, goodsShortage: 0, lines: [], createdByName: null },
    { id: 2, vanName: "Лабо", driverName: "Санжар", createdAt: new Date("2026-12-23T14:00:00Z"), salesTotal: 7000, salesCount: 4, cashReceived: 7000, cashClaimed: 7000, goodsShortage: 0, lines: [], createdByName: null },
  ];
  const utils: unknown = new Proxy(() => {}, { get: (_t, k: string) => (k === "invalidate" ? async () => {} : k === "setData" ? () => {} : utils) });
  const node = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k: string) => {
      const name = path.join(".");
      if (k === "useUtils") return () => utils;
      if (k === "useQuery") return () => ({
        data: name === "returns.list" || name === "arrival.list" ? { data: rows, total: 1, summary: { total: 1, expenses: 0, completed: 0, debtUzs: 500, debtUsd: 0 } }
          : name === "van.settlements" ? past : name === "van.debts" ? { people: [] } : undefined,
        isLoading: false, isError: false, isLoadingError: false, isPlaceholderData: false, error: null, refetch: () => {},
      });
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
import { VanHistory } from "@/components/van/VanHistory";

/** Окно заданной ширины: запросы max-width/min-width отвечают честно. */
const windowOf = (width: number) => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.matchMedia = ((query: string) => {
    const max = /max-width: ([\d.]+)px/.exec(query), min = /min-width: ([\d.]+)px/.exec(query);
    return { matches: (!max || width <= Number(max[1])) && (!min || width >= Number(min[1])), media: query, addEventListener: () => {}, removeEventListener: () => {} };
  }) as never;
};
const show = (ui: ReactNode) => render(<LangProvider><MemoryRouter>{ui}</MemoryRouter></LangProvider>);
const heads = () => screen.queryAllByRole("columnheader").map(h => h.textContent);
const plain = (el: Element) => (el.textContent ?? "").replace(/\s/g, " ");

beforeEach(() => { window.scrollTo = () => {}; });
afterEach(() => { cleanup(); windowOf(1024); delete (window as { matchMedia?: unknown }).matchMedia; });

describe("«Возвраты»", () => {
  it("1280: причина — под магазином, раскрытый состав занимает все шесть столбцов", () => {
    windowOf(1280); show(<Returns />);
    expect(heads()).not.toContain("Причина");
    const row = screen.getAllByRole("row")[1];
    expect(plain(within(row).getByText("Хумо").closest("td")!)).toMatch(/^Хумо.+/);
    expect(within(row).getAllByRole("cell")).toHaveLength(heads().length);
  });
  it("1440: причина — своим столбцом", () => {
    windowOf(1440); show(<Returns />);
    expect(heads()).toContain("Причина");
    expect(within(screen.getAllByRole("row")[1]).getAllByRole("cell")).toHaveLength(heads().length);
  });
});

describe("«Приходы»", () => {
  it("1280: дата — под номером, оплаченное — под суммой", () => {
    windowOf(1280); show(<Arrivals />);
    expect(heads()).not.toContain("Дата");
    expect(heads()).not.toContain("Оплачено");
    const row = screen.getAllByRole("row")[1];
    expect(plain(within(row).getByText("ARR-1").closest("td")!)).toContain("24.12.2026");
    expect(plain(row)).toMatch(/оплачено 400/);
    expect(within(row).getAllByRole("cell")).toHaveLength(heads().length);
  });
  it("1440: все столбцы", () => {
    windowOf(1440); show(<Arrivals />);
    expect(heads()).toEqual(expect.arrayContaining(["Дата", "Оплачено"]));
  });
  it("768: карточками, как на телефоне", () => {
    windowOf(768); show(<Arrivals />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/ARR-1/)).toBeTruthy();
  });
});

describe("«Машины», прошлые расчёты", () => {
  it("недосданное — второй строкой, а не «1200 из 1500» в одну", () => {
    windowOf(1280); show(<VanHistory canRepay={false} />);
    const [short, full] = screen.getAllByRole("row").slice(1);
    expect(plain(short)).toContain("1200 сумк сдаче 1500 сум");
    expect(plain(full)).not.toContain("к сдаче");
  });
});

describe("рамка таблицы", () => {
  const css = readFileSync(join(process.cwd(), "src/index.css"), "utf8");
  it("прокручивает, а не режет", () => {
    expect(/\.table-card \{[^}]*overflow: auto hidden;/.test(css)).toBe(true);
  });
});

describe("крупное число встаёт в плитку", () => {
  const ems = (s: string) => Number(/100cqw \/ ([\d.]+)/.exec(s)![1]);
  it("чем длиннее число, тем мельче — но не крупнее своего кегля", () => {
    expect(fitEm("18,5")).toMatch(/^min\(1em, /);
    expect(ems(fitEm("1 234 567 890"))).toBeGreaterThan(ems(fitEm("18,5")) * 2);
  });
  it("единица измерения тоже занимает место", () => {
    expect(ems(fitEm("36,6", " млн сум"))).toBeGreaterThan(ems(fitEm("36,6")) + 1);
  });
  it("короткое число не раздувается", () => {
    expect(ems(fitEm("7"))).toBe(1);
  });
});
