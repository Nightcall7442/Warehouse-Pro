// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { LangProvider } from "@/i18n";
import { FAIL, WAIT } from "./helpers/fake-trpc";

/**
 * Главная без ответа сервера.
 *
 * Без связи директор видел на телефоне «Выручка 0 сум», «Открытых заказов
 * нет» и «Заказов пока нет», курьер — «Нет заказов на сегодня» и «0/0». С этих
 * слов начинают день: по ним звонят агентам и решают, ехать ли на склад.
 */
const h = await vi.hoisted(async () => (await import("./helpers/fake-trpc")).fakeServer());
vi.mock("@/providers/trpc", async () => (await import("./helpers/fake-trpc")).fakeTrpc(h));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 2, name: "Акбар", role: h.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "сум", fmt: (v: unknown) => `${Number(v)} сум` }) }));

const { OversightHome } = await import("@/components/phone/OversightHome");
const { default: Dashboard } = await import("@/pages/Dashboard");
const { default: CourierHome } = await import("@/pages/CourierHome");
const { SalesChart } = await import("@/components/home/SalesChart");
const { MovementHistory } = await import("@/components/warehouse/MovementHistory");

const show = (what: ReactNode) => render(<MemoryRouter><LangProvider>{what}</LangProvider></MemoryRouter>);
const text = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const alerts = () => screen.queryAllByRole("alert").length;
const again = () => { h.refetch.mockClear(); fireEvent.click(screen.getByRole("button", { name: "Повторить" })); return h.refetch.mock.calls.flat(); };
const wide = (on: boolean) => {
  vi.stubGlobal("innerWidth", on ? 1366 : 390);
  vi.stubGlobal("matchMedia", () => ({ matches: !on, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
};

beforeEach(() => {
  localStorage.clear();
  h.clear();
  h.role = "ceo";
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  wide(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const KPIS = {
  todayRevenue: 1_500_000, yesterdayRevenue: 1_000_000, todayOrders: 4, yesterdayOrders: 3, deliveredToday: 2, deliveryPending: 1,
  marginHidden: true, grossMargin: 0, customerDebt: 0, totalDebt: 0,
};
const HOME = {
  "dashboard.kpis": KPIS, "dashboard.trends": [{ date: "2026-12-26", orderCount: 3, revenue: "1000000" }],
  "dashboard.statusBreakdown": [{ status: "new", count: 7 }], "dashboard.activity": [], "notification.smartAlerts": [],
};
const FALSE_NEWS = /Открытых заказов нет|Заказов пока нет|0 заказов|\b0 сум/;

describe("директор на телефоне", () => {
  it("ничего не пришло — одно «не загрузилось» на всю главную, и «Повторить» спрашивает всё", () => {
    show(<OversightHome />);
    expect(text()).not.toMatch(FALSE_NEWS);
    expect(alerts()).toBe(1);
    expect(again()).toEqual(["dashboard.kpis", "dashboard.trends", "dashboard.statusBreakdown", "dashboard.activity"]);
    expect(screen.getByTestId("oversight-new-order"), "заказ берётся и без связи").toBeTruthy();
  });

  it("ответ в пути — заготовки, а не нули", () => {
    for (const path of Object.keys(HOME)) h.answers[path] = WAIT;
    show(<OversightHome />);
    expect(text()).not.toMatch(FALSE_NEWS);
    expect(alerts()).toBe(0);
  });

  it("не пришёл один раздел — остальные на месте", () => {
    Object.assign(h.answers, HOME, { "dashboard.statusBreakdown": FAIL });
    show(<OversightHome />);
    expect(screen.getByTestId("oversight-today")).toBeTruthy();
    expect(text(), "ответ пришёл пустым — так и сказано").toContain("Заказов пока нет");
    expect(text()).not.toContain("Статусы заказов");
    expect(again()).toEqual(["dashboard.statusBreakdown"]);
  });
});

describe("директор на компьютере", () => {
  beforeEach(() => wide(true));

  it("каждый раздел отвечает за себя", () => {
    Object.assign(h.answers, HOME, { "dashboard.statusBreakdown": FAIL, "dashboard.activity": FAIL, "dashboard.trends": FAIL });
    show(<Dashboard />);
    expect(alerts()).toBe(3);
    expect(text()).not.toContain("Заказов пока нет");
    expect(text()).not.toMatch(/\d+ ?в работе/);
  });

  it("ответ в пути — в круге не «1», а многоточие", () => {
    Object.assign(h.answers, HOME, { "dashboard.statusBreakdown": WAIT, "dashboard.activity": WAIT, "dashboard.trends": WAIT });
    show(<Dashboard />);
    expect(text()).toContain("…в работе");
    expect(text()).not.toMatch(/Заказов пока нет|1в работе/);
  });
});

describe("курьер", () => {
  const LIST = [{ id: 9, orderNumber: "ORD-9", deliveryStatus: "assigned", shopName: "Барака" }];

  it("ничего не пришло — не «Нет заказов на сегодня»", () => {
    show(<CourierHome />);
    expect(text()).not.toMatch(/Нет заказов на сегодня|Доставок пока нет|0\/0|0 заказов/);
    expect(alerts()).toBe(1);
    expect(again()).toEqual(["courier.listMyDeliveries", "kpi.courierKpi"]);
    expect(screen.getByTestId("courier-deliveries")).toBeTruthy();
  });

  it("не пришёл счёт за сегодня — доставки видны, «Доставлено 0» не пишем", () => {
    h.answers["courier.listMyDeliveries"] = LIST;
    show(<CourierHome />);
    expect(text()).toContain("ORD-9");
    expect(text()).not.toMatch(/Доставлено|Прогресс дня/);
    expect(again()).toEqual(["kpi.courierKpi"]);
  });

  it("всё пришло — день посчитан", () => {
    Object.assign(h.answers, { "courier.listMyDeliveries": LIST, "kpi.courierKpi": { delivered: 3 } });
    show(<CourierHome />);
    expect(text()).toContain("3/4 · 75%");
    expect(alerts()).toBe(0);
  });
});

it("график без ответа — заготовка без единой цифры", () => {
  show(<SalesChart data={undefined} />);
  expect(text()).toBe("");
});

it("история движений: «Движений нет» — только по ответу", () => {
  const open = () => { show(<MovementHistory productId={1} productName="Сок" />); fireEvent.click(screen.getByRole("button", { name: "История движений" })); };
  open();
  expect(text()).not.toContain("Движений нет");
  expect(again()).toEqual(["warehouse.movements"]);
  cleanup();
  h.answers["warehouse.movements"] = WAIT;
  open();
  expect(text()).not.toContain("Движений нет");
  cleanup();
  h.answers["warehouse.movements"] = [];
  open();
  expect(text()).toContain("Движений нет");
});
