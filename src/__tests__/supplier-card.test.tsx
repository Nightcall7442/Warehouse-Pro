// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LangProvider } from "@/i18n";
import { operationOf } from "@/components/counterparties/reconciliation-paper";

/**
 * Карточка поставщика.
 *
 * Раньше: на телефоне таблица на семь столбцов уезжала вбок вместе с кнопкой
 * «Оплатить», упавший запрос выглядел как «Поставок нет», возврат товара в акте
 * сверки назывался «Оплата», а стёртый телефон после «Сохранить» оставался.
 */
const h = vi.hoisted(() => {
  const s = { phone: false, manage: true, fail: false, sent: [] as [string, unknown][], refetched: 0, printed: [] as string[] };
  const answer = (data: unknown) => ({ data: s.fail ? undefined : data, isLoading: false, isError: s.fail, isLoadingError: false, error: s.fail ? new Error("fetch failed") : null, refetch: () => { s.refetched++; } });
  const SUPPLIES = [
    { id: 1, supplierId: 5, supplierName: "Завод", supplyNumber: "ПС-1", arrivalNumber: "ПР-1", amount: 5000000, paid: 2000000, debt: 3000000, currency: "UZS", supplyDate: "2026-12-01T00:00:00Z", dueDate: "2026-12-10T00:00:00Z", overdue: true },
    { id: 2, supplierId: 5, supplierName: "Завод", supplyNumber: "ПС-2", arrivalNumber: null, amount: 900000, paid: 900000, debt: 0, currency: "UZS", supplyDate: "2026-11-01T00:00:00Z", dueDate: null, overdue: false },
  ];
  const ACT = { supplier: { name: "Завод <1>", inn: "300" }, from: null, to: null, byCurrency: [{ currency: "UZS", opening: 0, turnoverDebit: 5000000, turnoverCredit: 2000000, closing: 3000000,
    rows: [
      { date: "2026-12-01T00:00:00Z", kind: "supply", docNumber: "ПС-1", debit: 5000000, credit: 0, balance: 5000000, note: "ПР-1" },
      { date: "2026-12-05T06:00:00Z", kind: "payment", docNumber: "ПС-1", debit: 0, credit: 1500000, balance: 3500000, note: "transfer" },
      { date: "2026-12-06T06:00:00Z", kind: "payment", docNumber: "ПС-1", debit: 0, credit: 500000, balance: 3000000, note: "return" },
    ] }] };
  const LIST = [{ id: 5, name: "Завод", contactName: "Азиз", phone: "+998 90 1", inn: "300", address: null, notes: "Звонить до обеда", status: "active", debtUzs: 3000000, debtUsd: 0, overdueCount: 1, suppliesCount: 2, lastPaymentAt: null }];
  const mut = (name: string) => ({ useMutation: () => ({ isPending: false, mutate: (v: unknown) => { s.sent.push([name, v]); } }) });
  const inv: unknown = new Proxy(function () {}, { get: (_t, k) => (k === "invalidate" ? () => {} : inv) });
  return {
    s, trpc: {
      useUtils: () => inv,
      supplier: {
        stats: { useQuery: () => ({ data: undefined }) },
        list: { useQuery: () => ({ data: LIST, isError: false, refetch: () => {} }) },
        supplies: { useQuery: () => answer({ data: SUPPLIES, total: 2 }) },
        payments: { useQuery: () => answer([{ id: 9, supplyNumber: "ПС-1", paymentMethod: "return", amount: 500000, currency: "UZS", paidAt: "2026-12-06T06:00:00Z", authorName: "Дилноза" }]) },
        reconciliation: { useQuery: () => answer(ACT) },
        create: mut("create"), update: mut("update"), returnGoods: mut("returnGoods"), pay: mut("pay"),
      },
    },
  };
});
vi.mock("@/providers/trpc", () => ({ trpc: h.trpc }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.s.phone }));
vi.mock("@/hooks/useCan", () => ({ useCan: () => () => h.s.manage }));
vi.mock("@/hooks/useSellerCompany", () => ({ useSellerCompany: () => ({ company: { name: "Наша фирма", inn: "301" } }) }));
vi.mock("@/components/counterparties/ReceivablesPanel", () => ({ ReceivablesPanel: () => null }));
vi.mock("@/lib/print", () => ({ printDocument: (html: string) => { h.s.printed.push(html); } }));
vi.mock("@/lib/toast", () => ({ notify: { success: () => {}, error: () => {} } }));
const { CounterpartiesSection } = await import("@/components/counterparties/CounterpartiesSection");

const open = () => { render(<LangProvider><CounterpartiesSection /></LangProvider>); fireEvent.click(screen.getByTestId("counterparty-row-5")); return screen.getByRole("dialog"); };
const plain = (s: string | null) => (s ?? "").replace(/\s/g, " ");
beforeEach(() => { Object.assign(h.s, { phone: false, manage: true, fail: false, sent: [], refetched: 0, printed: [] }); });
afterEach(cleanup);

describe("карточка поставщика", () => {
  it("кто это и сколько должны — видно сразу: имя, телефон, ИНН, заметка, долг", () => {
    const text = plain(open().textContent);
    for (const part of ["Завод", "Азиз · +998 90 1 · ИНН 300", "Звонить до обеда", "3 000 000 сум", "просрочено: 1"]) expect(text).toContain(part);
  });

  it("телефон — карточками, и обе кнопки на экране", () => {
    h.s.phone = true;
    const card = open();
    expect(card.querySelector("table")).toBeNull();
    expect(within(card).getByTestId("cp-pay-1").textContent).toBe("Оплатить");
    expect(within(card).getByTestId("cp-return-2").textContent).toBe("Вернуть товар");
    expect(within(card).queryByTestId("cp-pay-2"), "платить нечего").toBeNull();
    expect(plain(card.textContent)).toContain("оплачено 2 000 000 сум из 5 000 000 сум");
  });

  it("упавший запрос — отказ с повтором, а не «поставок не было»", () => {
    h.s.fail = true;
    const card = open();
    expect(card.textContent).not.toContain("ещё не было");
    fireEvent.click(within(within(card).getByRole("alert")).getByRole("button"));
    expect(h.s.refetched).toBe(1);
  });

  it("возврат товара и на экране, и на бумаге назван возвратом, а не оплатой", () => {
    const card = open();
    fireEvent.click(within(card).getByTestId("cp-tab-payments"));
    expect(card.textContent).toContain("Возврат товара");
    fireEvent.click(within(card).getByTestId("cp-tab-reconciliation"));
    expect([...card.querySelectorAll("tbody tr td:nth-child(2)")].map(td => td.firstChild?.textContent)).toEqual(["Поставка", "Оплата", "Возврат товара"]);
    fireEvent.click(within(card).getByRole("button", { name: "Печать" }));
    const paper = h.s.printed[0];
    expect(paper).toContain("<td>Возврат товара</td>");
    expect(paper).toContain("Расчёты в сумах");
    expect(paper, "имя контрагента экранировано").toContain("Завод &lt;1&gt;");
    expect(paper).toContain("Наша фирма");
    expect(operationOf({ kind: "payment", note: "cash" }).ru).toBe("Оплата");
  });

  it("стёртое поле уходит пустым, а не пропускается", () => {
    const card = open();
    fireEvent.click(within(card).getByRole("button", { name: "Изменить" }));
    fireEvent.change(screen.getByLabelText("Телефон"), { target: { value: " " } });
    fireEvent.click(screen.getByTestId("counterparty-save"));
    expect(h.s.sent).toEqual([["update", { id: 5, name: "Завод", contactName: "Азиз", phone: null, inn: "300", address: null, notes: "Звонить до обеда" }]]);
  });

  it("кому поставщики закрыты — ни правки, ни оплаты, ни возврата", () => {
    h.s.manage = false;
    const card = open();
    for (const name of ["Изменить", "Оплатить", "Вернуть товар"]) expect(within(card).queryByRole("button", { name })).toBeNull();
  });
});
