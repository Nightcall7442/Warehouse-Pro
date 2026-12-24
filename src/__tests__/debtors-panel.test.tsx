// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { LangProvider } from "@/i18n";

/**
 * Кто нам должен и как давно — два места, одни числа.
 *
 * Под словами «Самые старые долги» стояли самые большие; на печати возраст
 * долга выходил деньгами («47 сум»); до магазина из обоих списков было не
 * дойти, а номера телефона не было ни на экране, ни в файле.
 */
const SHOP = (shopId: number, shopName: string, debt: number, oldestDays: number | null, over: object = {}) => ({
  shopId, shopName, debt, oldestDays, phone: `+998 90 00${shopId}`, agentName: "Нодира Каримова",
  buckets: { d0_7: 0, d8_30: 0, d31_60: debt, d60plus: 0 }, unattributed: 0, ...over,
});
const DATA = {
  totalDebt: 16_500_000, debtorCount: 4, unattributed: 0,
  buckets: { d0_7: 1_000_000, d8_30: 0, d31_60: 12_000_000, d60plus: 3_500_000 },
  // Так отдаёт сервер: сначала самые большие.
  shops: [
    SHOP(1, "Рахмат Савдо", 12_000_000, 34),
    SHOP(2, "Ойбек-маркет", 3_000_000, 75),
    SHOP(3, "Свежий долг", 1_000_000, 3, { phone: null, agentName: null }),
    SHOP(4, "Давний хвост", 500_000, 181),
    SHOP(5, "Уже рассчитались", 0, 90),
  ],
};
const h = vi.hoisted(() => ({ q: {} as Record<string, unknown>, phone: false, again: 0, printed: [] as { headers: string[]; rows: string[][]; subtitle?: string }[], files: [] as Record<string, unknown>[][] }));
vi.mock("@/providers/trpc", () => ({ trpc: { shop: { receivablesAging: { useQuery: () => ({ ...h.q, refetch: () => { h.again++; } }) } } } }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.phone }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (n: number) => `${n.toLocaleString("ru-RU")} сум`, symbol: "сум" }) }));
vi.mock("@/lib/print", () => ({ printSimpleReport: (o: never) => { h.printed.push(o); } }));
vi.mock("@/lib/excel", () => ({ exportToExcel: (rows: never) => { h.files.push(rows); } }));
const { ReceivablesPanel } = await import("@/components/counterparties/ReceivablesPanel");
const { DebtorsPanel } = await import("@/components/debts/DebtorsPanel");

const show = (node: React.ReactNode) => render(<LangProvider><MemoryRouter>{node}</MemoryRouter></LangProvider>);
const list = () => show(<DebtorsPanel t={ru => ru} lang="ru" />);
const text = () => (document.body.textContent ?? "").replace(/\s/g, " ");
beforeEach(() => { Object.assign(h, { q: { data: DATA, isLoading: false, isLoadingError: false }, phone: false, again: 0, printed: [], files: [] }); });
afterEach(cleanup);

describe("«Контрагенты»: магазины должны нам", () => {
  it("«Самые старые» — это самые старые, а не самые большие", () => {
    show(<ReceivablesPanel />);
    const rows = screen.getAllByTestId("oldest-debt");
    expect(rows.map(r => r.querySelector("b")!.textContent)).toEqual(["Давний хвост", "Ойбек-маркет", "Рахмат Савдо"]);
    expect(rows[0].textContent).toContain("181 дн. · Нодира Каримова");
    expect(rows[0].getAttribute("href"), "дозвониться можно с карточки магазина").toBe("/shops/4");
    expect(screen.getByText("Все должники").closest("a")!.getAttribute("href")).toBe("/shops?debtors=1");
  });

  it("пока считается — не «ничего не должны», упало — отказ с повтором", () => {
    h.q = { data: undefined, isLoading: true, isLoadingError: false };
    show(<ReceivablesPanel />);
    expect(text()).not.toContain("не должны");
    expect(document.querySelector("[aria-busy]")).toBeTruthy();
    cleanup();
    h.q = { data: undefined, isLoading: false, isLoadingError: true };
    show(<ReceivablesPanel />);
    expect(text()).toContain("Не удалось загрузить долги магазинов");
    fireEvent.click(screen.getByText("Повторить"));
    expect(h.again).toBe(1);
  });

  it("долгов нет — так и сказано, без нулей и ссылок", () => {
    h.q = { data: { ...DATA, totalDebt: 0, debtorCount: 0, shops: [] }, isLoading: false, isLoadingError: false };
    show(<ReceivablesPanel />);
    expect(text()).toContain("Магазины ничего не должны");
    expect(screen.queryByText("Все должники")).toBeNull();
  });

  it("что нельзя состарить — названо, иначе корзины не дают итог", () => {
    h.q = { data: { ...DATA, unattributed: 250_000 }, isLoading: false, isLoadingError: false };
    show(<ReceivablesPanel />);
    expect(text()).toContain("Не привязано к заказу: 250 000 сум");
  });
});

describe("«Отчёты»: должники", () => {
  it("из строки — в магазин, рядом телефон и агент", () => {
    list();
    const link = screen.getByText("Ойбек-маркет").closest("a")!;
    expect(link.getAttribute("href")).toBe("/shops/2");
    const row = link.closest("tr")!.textContent!;
    expect(row).toContain("+998 90 002");
    expect(row).toContain("Нодира Каримова");
    expect(screen.queryByText("Уже рассчитались"), "нулевой долг — не должник").toBeNull();
  });

  it("телефон: те же сведения карточками", () => {
    h.phone = true;
    list();
    expect(document.querySelector("table")).toBeNull();
    expect(text()).toContain("75 дн. · больше 60 · Нодира Каримова");
  });

  it("печать: возраст — днями, валюта — один раз, пустых столбцов нет", () => {
    list();
    fireEvent.click(screen.getByText("Печать"));
    const [sheet] = h.printed;
    expect(sheet.headers).toEqual(["Магазин", "Телефон", "Агент", "Долг", "Дней с самого старого", "до 7 дней", "8–30 дней", "31–60 дней", "больше 60"]);
    expect(sheet.rows[1].map(c => c.replace(/\s/g, " "))).toEqual(["Ойбек-маркет", "+998 90 002", "Нодира Каримова", "3 000 000", "75", "0", "0", "3 000 000", "0"]);
    expect(sheet.subtitle!.replace(/\s/g, " ")).toContain("16 500 000 сум");
    expect(sheet.rows).toHaveLength(4);
  });

  it("печать: начисления без заказа есть хоть у одного — столбец на месте", () => {
    h.q = { ...h.q, data: { ...DATA, shops: [SHOP(1, "Рахмат Савдо", 900, null, { unattributed: 900 })] } };
    list();
    fireEvent.click(screen.getByText("Печать"));
    expect(h.printed[0].headers.at(-1)).toBe("Не привязано к заказу");
    expect(h.printed[0].rows[0][4], "возраста нет").toBe("—");
  });

  it("файл: номер и агент — в той же строке, числа — числами", () => {
    list();
    fireEvent.click(screen.getByText("Excel"));
    expect(h.files[0][1]).toMatchObject({ "Магазин": "Ойбек-маркет", "Телефон": "+998 90 002", "Агент": "Нодира Каримова", "Долг": 3_000_000, "Дней с самого старого": 75 });
    expect(h.files[0][2]).toMatchObject({ "Телефон": "", "Агент": "" });
  });
});
