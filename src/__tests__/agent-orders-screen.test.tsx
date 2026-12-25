// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { LangProvider } from "@/i18n";

/**
 * «Мои заказы» агента (pages/AgentOrders.tsx).
 *
 * Числа считались по загруженным двумстам строкам: у агента с тысячей заказов
 * стояло «200 заказов», а старше двухсотого он не видел. Кнопок «новый заказ»
 * было две. Плашка «не отправлен» читала очередь один раз и оставалась после
 * отправки.
 */
type Asked = { page: number; pageSize: number; statuses?: string[] };
type Row = { id: number; orderNumber: string; shopName: string | null; status: string; total: string; createdAt: Date };
const h = vi.hoisted(() => ({
  role: "agent", phone: true, pending: 0,
  asked: [] as Asked[], rows: [] as unknown[],
  failPage: 0, refetched: [] as number[], statsFail: false, statsWait: false,
}));

const NOW = new Date("2026-12-24T18:00:00+05:00");
const order = (id: number, over: Partial<Row> = {}): Row =>
  ({ id, orderNumber: `ORD-${id}`, shopName: `Магазин ${id}`, status: "new", total: "1000", createdAt: NOW, ...over });

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.phone }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 7, role: h.role, name: "Азиз" } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => `${v} сум` }) }));
vi.mock("@/pages/OfflineOrders.helpers", () => ({
  getPendingOrders: () => Promise.resolve(Array.from({ length: h.pending })), onQueueChange: () => () => {},
}));
vi.mock("@/providers/trpc", () => {
  const list = (input: Asked) => {
    h.asked.push(input);
    const rows = (h.rows as Row[]).filter(r => !input.statuses || input.statuses.includes(r.status));
    const failed = h.failPage === input.page;
    const data = failed ? undefined : { data: rows.slice((input.page - 1) * input.pageSize, input.page * input.pageSize), total: rows.length };
    return { data, isLoading: false, isFetching: false, isError: failed, isSuccess: !failed, refetch: () => { h.refetched.push(input.page); return Promise.resolve({}); } };
  };
  const stats = () => {
    const n = (...s: string[]) => (h.rows as Row[]).filter(r => s.includes(r.status)).length;
    return {
      data: h.statsFail || h.statsWait ? undefined : {
        total: h.rows.length, newCount: n("new"), pendingCount: n("pending"), processingCount: n("processing"),
        shippedCount: n("shipped"), deliveredCount: n("delivered"), cancelledCount: n("cancelled"), returnedCount: n("returned"),
      },
      isError: h.statsFail, refetch: () => Promise.resolve({}),
    };
  };
  return { trpc: { order: { stats: { useQuery: stats } }, useQueries: (build: (q: unknown) => unknown[]) => build({ order: { list } }) } };
});

import AgentOrders from "@/pages/AgentOrders";

function Where() { const l = useLocation(); return <i data-testid="where">{l.pathname + l.search}</i>; }
const page = (at: string) => (
  <LangProvider><MemoryRouter initialEntries={[at]}><Routes><Route path="*" element={<><AgentOrders /><Where /></>} /></Routes></MemoryRouter></LangProvider>
);
const show = (at = "/orders") => render(page(at));
const chip = (key: string) => screen.queryByTestId(`agent-orders-${key}`);
const text = (el: HTMLElement) => el.textContent!.replace(/\s/g, " ");

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  Object.assign(h, { role: "agent", phone: true, pending: 0, asked: [], rows: [], failPage: 0, refetched: [], statsFail: false, statsWait: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("числа и отбор — по всем заказам, а не по загруженным", () => {
  it("сто первый заказ виден: число у «Все» — с сервера, список дочитывается", () => {
    h.rows = Array.from({ length: 130 }, (_, i) => order(i + 1));
    show();
    expect(text(chip("all")!)).toBe("Все130");
    expect(screen.getAllByTestId("agent-order-row")).toHaveLength(100);
    fireEvent.click(screen.getByTestId("agent-orders-more"));
    expect(screen.getAllByTestId("agent-order-row")).toHaveLength(130);
    expect(screen.queryByTestId("agent-orders-more")).toBeNull();
  });

  it("«В работе» спрашивает у сервера оба состояния, отбор стоит в адресе", async () => {
    h.rows = [order(1), order(2, { status: "processing" }), order(3, { status: "shipped" }), order(4, { status: "delivered" })];
    show();
    fireEvent.click(chip("work")!);
    await waitFor(() => expect(screen.getAllByTestId("agent-order-row")).toHaveLength(2));
    expect(h.asked.at(-1)!.statuses).toEqual(["processing", "shipped"]);
    expect(screen.getByTestId("where").textContent).toBe("/orders?show=work");
    // Ещё раз по выбранному — отбор снят.
    fireEvent.click(chip("work")!);
    await waitFor(() => expect(screen.getAllByTestId("agent-order-row")).toHaveLength(4));
  });

  it("пустых состояний не предлагает; без чисел предлагает все", () => {
    h.rows = [order(1)];
    const view = show();
    expect(chip("new")).not.toBeNull();
    expect(chip("off")).toBeNull();
    view.unmount();
    h.statsFail = true;
    show();
    expect(text(chip("off")!)).toBe("Отменены");
  });

  it("отбор из адреса стоит за краем ленты — она подъезжает к нему, когда пришли остальные состояния", () => {
    h.rows = [order(1), order(2, { status: "processing" }), order(3, { status: "cancelled" })];
    // Лента шириной в три чипа: выбранный стоит в ней четвёртым, а до ответа сервера был вторым.
    const box = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const at = this.classList.contains("pick-chip") ? [...this.parentElement!.children].indexOf(this) : 0;
      return new DOMRect(at * 100, 0, this.classList.contains("goods-chips") ? 300 : 100, 40);
    });
    try {
      h.statsWait = true;
      const view = show("/orders?show=off");
      expect(chip("off")!.parentElement!.scrollLeft).toBe(0);
      h.statsWait = false;
      view.rerender(page("/orders?show=off"));
      expect(chip("off")!.parentElement!.scrollLeft).toBe(200);
    } finally { box.mockRestore(); }
  });

  it("выбранное состояние опустело — чип и выход к полному списку остаются", async () => {
    h.rows = [order(1)];
    show("/orders?show=off");
    expect(chip("off")!.getAttribute("aria-pressed")).toBe("true");
    expect(text(screen.getByTestId("agent-orders-empty"))).toContain("Таких заказов нет");
    fireEvent.click(screen.getByText("Показать все"));
    await waitFor(() => expect(screen.getAllByTestId("agent-order-row")).toHaveLength(1));
  });
});

describe("дни", () => {
  it("над днём — сколько и на сколько; отменённый и возвращённый в сумму не входят", () => {
    const yesterday = new Date("2026-12-23T12:00:00+05:00");
    h.rows = [order(1, { total: "100" }), order(2, { total: "50", status: "cancelled" }), order(3, { total: "7", createdAt: yesterday, status: "returned" })];
    show();
    const heads = screen.getAllByRole("heading", { level: 2 }).map(text);
    expect(heads).toEqual(["Сегодня2 заказа · 100 сум", "Вчера1 заказ"]);
  });

  it("последний день дочитан не весь — числа над ним нет", () => {
    h.rows = Array.from({ length: 130 }, (_, i) => order(i + 1));
    show();
    expect(screen.getAllByRole("heading", { level: 2 }).map(text)).toEqual(["Сегодня"]);
  });

  it("полночь — по часам организации: 00:30 в Ташкенте уже сегодня", () => {
    h.rows = [order(1, { createdAt: new Date("2026-12-23T19:30:00Z") })];
    show();
    expect(text(screen.getAllByRole("heading", { level: 2 })[0])).toContain("Сегодня");
    expect(text(screen.getByTestId("agent-order-row"))).toContain("00:30 · ORD-1");
  });
});

describe("сбой и очередь", () => {
  it("не загрузилась вторая страница — первая остаётся, повторяют только её", () => {
    h.rows = Array.from({ length: 130 }, (_, i) => order(i + 1));
    show();
    h.failPage = 2;
    fireEvent.click(screen.getByTestId("agent-orders-more"));
    expect(screen.getAllByTestId("agent-order-row")).toHaveLength(100);
    fireEvent.click(within(screen.getByRole("alert")).getByText("Повторить"));
    expect(h.refetched).toEqual([2]);
  });

  it("сбой не выдаётся за «заказов пока нет»", () => {
    h.failPage = 1;
    show();
    expect(screen.getByRole("alert").textContent).toContain("Не удалось загрузить заказы");
    expect(screen.queryByTestId("agent-orders-empty")).toBeNull();
  });

  it("неотправленные — плашкой, она ведёт в очередь", async () => {
    h.pending = 2;
    show();
    const note = await screen.findByTestId("agent-orders-pending");
    expect(text(note)).toContain("2 заказа не отправлены");
    fireEvent.click(note);
    expect(screen.getByTestId("where").textContent).toBe("/offline-orders");
  });
});

describe("новый заказ", () => {
  it("на телефоне кнопка одна — круглая, на планшете — в строке заголовка", () => {
    const view = show();
    expect(screen.getAllByRole("button", { name: "Новый заказ" })).toHaveLength(1);
    expect(screen.queryByRole("link", { name: "Новый заказ" })).toBeNull();
    view.unmount();
    h.phone = false;
    show();
    expect(screen.queryByTestId("agent-orders-fab")).toBeNull();
    expect(screen.getByRole("link", { name: "Новый заказ" }).getAttribute("href")).toBe("/orders/new");
  });

  it("мерчандайзер не продаёт — кнопки у него нет", () => {
    h.role = "merchandiser";
    show();
    expect(screen.queryByTestId("agent-orders-fab")).toBeNull();
  });
});
