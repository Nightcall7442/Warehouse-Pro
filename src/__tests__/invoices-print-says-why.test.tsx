// @vitest-environment jsdom
/**
 * Накладные не печатаются — программа говорит почему и даёт повторить.
 *
 * ── Откуда ──────────────────────────────────────────────────────────────────
 *
 * 24.12.2026: «арендатор сегодня тоже писал: не могу печатать накладные». Кроме
 * старой версии нашлись два места, где печать не работала молча:
 *
 *   · реквизиты компании не прочитались (один обрыв связи — запросы сами не
 *     повторяются) — кнопка «Печать» серая, в карточке заказа пункт меню просто
 *     ничего не делает;
 *   · сервер не подготовил накладные — сообщение гасло через пару секунд, а в
 *     окне вечно крутилось «Формируется…».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router";
import { LangProvider } from "@/i18n";

type Settings = { data?: { companyName: string; currencySymbol: string } | null; isError: boolean; isSuccess: boolean; isLoading: boolean };
const ROMASHKA = { companyName: "ООО Ромашка", currencySymbol: "сум" };

const s = vi.hoisted(() => ({
  settings: {} as unknown,
  asked: [] as unknown[],
  refetch: vi.fn(), prepare: vi.fn(), error: vi.fn(), printBatch: vi.fn(), printOne: vi.fn(),
}));

vi.mock("@/providers/trpc", () => {
  const query = (path: string) => (input?: unknown, opts?: unknown) => {
    if (path === "settings.get") { s.asked.push(opts); return { refetch: s.refetch, ...(s.settings as object) }; }
    if (path === "order.getById") return { data: ORDER, isLoading: false, isError: false, isSuccess: true, refetch: vi.fn() };
    if (path === "auth.me") return { data: { id: 1, role: "operator", name: "Дилноза" }, isLoading: false, isError: false };
    void input;
    return { data: undefined, isLoading: false, isError: false, isSuccess: false, refetch: vi.fn() };
  };
  const make = (path: string): unknown => new Proxy(() => {}, {
    get: (_t, key: string) => {
      if (key === "useQuery") return query(path);
      if (key === "useMutation") return () => ({ mutate: vi.fn(), mutateAsync: path === "order.batchPrintInvoices" ? s.prepare : vi.fn(), isPending: false });
      if (key === "useUtils") return () => make("utils");
      if (key === "invalidate") return vi.fn();
      return make(path ? `${path}.${key}` : key);
    },
  });
  return { trpc: make(""), queryClient: {} };
});
vi.mock("@/lib/toast", () => ({ notify: { success: vi.fn(), error: s.error, info: vi.fn() } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "operator", name: "Дилноза" }, isLoading: false }) }));
vi.mock("@/hooks/useCan", () => ({ useCan: () => () => true }));
vi.mock("@/lib/documents", async original => ({ ...await original<object>(), printBatchInvoices: s.printBatch, printUzWaybill: s.printOne }));

const ORDER = {
  id: 7, orderNumber: "ORD-7", status: "processing", deliveryStatus: "not_assigned", createdAt: "2026-12-24T05:00:00.000Z",
  subtotal: "100", discount: "0", total: "100", paymentMethod: "cash", shopId: 3, shop: { id: 3, name: "Альфа" },
  items: [{ id: 1, productId: 5, productName: "Печенье", productCode: "P-1", quantity: "2", unitPrice: "50", subtotal: "100", unit: "pcs" }],
};
const PREPARED = { orders: [{ ...ORDER, shopName: "Альфа", shopDebtAmount: 0, paymentHistory: [] }] };

const read: Settings = { data: ROMASHKA, isError: false, isSuccess: true, isLoading: false };
const failed: Settings = { data: undefined, isError: true, isSuccess: false, isLoading: false };

const { InvoicePrintModal } = await import("@/components/orders/InvoicePrintModal");
const { default: OrderDetail } = await import("@/pages/OrderDetail");
const openWindow = () => render(<LangProvider><InvoicePrintModal open onOpenChange={() => {}} orderIds={[7]} onDone={() => {}} /></LangProvider>);
const printButton = () => screen.getByTestId("invoices-print") as HTMLButtonElement;

beforeEach(() => {
  s.settings = read; s.asked.length = 0;
  for (const f of [s.refetch, s.prepare, s.error, s.printBatch, s.printOne]) f.mockReset();
  s.prepare.mockResolvedValue(PREPARED);
});
afterEach(cleanup);

describe("окно «Печать накладных»", () => {
  it("всё на месте — кнопка работает", async () => {
    openWindow();
    await screen.findAllByText("ORD-7");
    expect(printButton().disabled).toBe(false);
    fireEvent.click(printButton());
    expect(s.printBatch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("сервер не подготовил — причина стоит в окне, «Повторить» спрашивает снова", async () => {
    s.prepare.mockRejectedValueOnce(new Error("Failed to fetch"));
    openWindow();
    expect((await screen.findByRole("alert")).textContent).toMatch(/связ|интернет/i);
    expect(screen.queryByText(/Формируется/)).toBeNull();
    expect(printButton().disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    await screen.findAllByText("ORD-7");
    expect(s.prepare).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(printButton().disabled).toBe(false);
  });

  it("реквизиты не прочитались — сказано почему кнопка серая, и их можно спросить ещё раз", async () => {
    s.settings = failed;
    openWindow();
    await screen.findAllByText("ORD-7");
    expect(printButton().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("Не прочитались реквизиты вашей компании");
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(s.refetch).toHaveBeenCalledTimes(1);
  });

  it("название компании пустое — сказано, где его заполнить", async () => {
    s.settings = { ...read, data: null };
    openWindow();
    await screen.findAllByText("ORD-7");
    expect(screen.getByRole("alert").textContent).toContain("«Настройки» → «Компания»");
  });

  it("реквизиты ещё грузятся — не пугаем: просто ждём", async () => {
    s.settings = { data: undefined, isError: false, isSuccess: false, isLoading: true } satisfies Settings;
    openWindow();
    await screen.findAllByText("ORD-7");
    expect(printButton().disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("один обрыв связи печать не выключает: реквизиты спрашиваются ещё раз сами", () => {
    openWindow();
    expect(s.asked[0]).toMatchObject({ retry: 2 });
  });
});

describe("карточка заказа → «Печать»", () => {
  const openCard = () => {
    render(
      <QueryClientProvider client={new QueryClient()}><LangProvider><MemoryRouter initialEntries={["/orders/7"]}>
        <Routes><Route path="/orders/:id" element={<OrderDetail />} /></Routes>
      </MemoryRouter></LangProvider></QueryClientProvider>,
    );
    fireEvent.click(screen.getByTestId("order-print"));
    fireEvent.click(screen.getByRole("button", { name: /Расходная накладная/ }));
  };

  it("реквизиты есть — накладная уходит на печать", () => {
    openCard();
    expect(s.printOne).toHaveBeenCalledTimes(1);
    expect(s.error).not.toHaveBeenCalled();
  });

  it("реквизитов нет — не молчит, а говорит почему и спрашивает их снова", () => {
    s.settings = failed;
    openCard();
    expect(s.printOne).not.toHaveBeenCalled();
    expect(s.error).toHaveBeenCalledWith(expect.stringContaining("Не прочитались реквизиты вашей компании"));
    expect(s.refetch).toHaveBeenCalledTimes(1);
  });
});
