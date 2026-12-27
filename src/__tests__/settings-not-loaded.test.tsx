// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { LangProvider } from "@/i18n";
import { WAIT } from "./helpers/fake-trpc";
import { OPERATOR_CAPABILITIES } from "@contracts/constants";

/**
 * Настройки, которые не загрузились, нельзя сохранить поверх настоящих.
 *
 * Форма, чей «Сохранить» отправляет всё состояние целиком, без ответа сервера
 * стояла с умолчаниями — и одно нажатие клало их поверх: оператору открывалось
 * всё, что директор у него забрал, накладные становились «Классической» без
 * своих галочек, курьеру обнулялась ставка за доставку от правки обеда.
 */
const h = await vi.hoisted(async () => (await import("./helpers/fake-trpc")).fakeServer());
vi.mock("@/providers/trpc", async () => (await import("./helpers/fake-trpc")).fakeTrpc(h));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 2, name: "Директор", role: h.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "сум", fmt: (v: unknown) => `${Number(v)} сум` }) }));

const { OperatorAccess } = await import("@/components/settings/OperatorAccess");
const { InvoiceSettings } = await import("@/components/settings/InvoiceSettings");
const { OneCSettings } = await import("@/components/settings/OneCSettings");
const { OneCJournal } = await import("@/components/settings/OneCJournal");
const { ControlSettings } = await import("@/components/settings/ControlSettings");
const { VanSettings } = await import("@/components/settings/VanSettings");
const { WarehouseSettings } = await import("@/components/settings/WarehouseSettings");
const { TelegramSettings } = await import("@/components/settings/TelegramSettings");
const { TelegramTeam } = await import("@/components/settings/TelegramTeam");
const { TelegramRules } = await import("@/components/settings/TelegramRules");
const { ExportHealth } = await import("@/components/settings/ExportHealth");
const { SalaryConfig } = await import("@/components/kpi/SalaryConfig");

const show = (what: ReactNode) => render(<MemoryRouter><LangProvider>{what}</LangProvider></MemoryRouter>);
const text = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const tr = (ru: string) => ru;
const save = () => screen.queryByRole("button", { name: /Сохранить/ });
/** Ничего, что можно нажать и чем испортить настройку: одно «Повторить», и оно спрашивает именно это. */
const onlyRetry = (...paths: string[]) => {
  expect(screen.getAllByRole("button").map(b => b.textContent?.trim())).toEqual(["Повторить"]);
  expect(document.querySelectorAll("input, textarea, [role=switch], [role=radio]")).toHaveLength(0);
  h.refetch.mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
  expect(h.refetch.mock.calls.flat()).toEqual(paths);
};

beforeEach(() => {
  localStorage.clear();
  h.clear();
  h.role = "ceo";
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("права оператора", () => {
  const PATH = "access.operatorAccess";
  const all = (off: string[] = []) => Object.fromEntries(OPERATOR_CAPABILITIES.map(c => [c, !off.includes(c)]));
  const [first, second] = OPERATOR_CAPABILITIES;
  const states = () => screen.getAllByRole("switch").map(s => (s as HTMLInputElement).checked);

  it("не пришли — ни переключателей, ни «Сохранить»", () => {
    show(<OperatorAccess />);
    onlyRetry(PATH);
    cleanup();
    h.answers[PATH] = WAIT;
    show(<OperatorAccess />);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(save()).toBeNull();
  });

  it("пришли — забранное остаётся забранным, а после сохранения переключатели не отскакивают", () => {
    h.answers[PATH] = { tenantId: 1, role: "operator", capabilities: all([first]) };
    show(<OperatorAccess />);
    expect(states()).toEqual(OPERATOR_CAPABILITIES.map(c => c !== first));
    fireEvent.click(screen.getAllByRole("switch")[1]);
    fireEvent.click(save()!);
    const sent = { capabilities: all([first, second]) };
    expect(h.mutate).toHaveBeenCalledWith("access.setOperatorAccess", sent);
    act(() => h.after["access.setOperatorAccess"]!.onSuccess!({ tenantId: 1, role: "operator", ...sent }));
    expect(states()).toEqual(OPERATOR_CAPABILITIES.map(c => c !== first && c !== second));
  });
});

describe("ставки сотрудников", () => {
  const PEOPLE = { data: [
    { id: 5, name: "Жасур", role: "agent", status: "active" },
    { id: 13, name: "Дилшод", role: "courier", status: "active" },
  ] };
  const MONTH = { courierPayMode: "per_delivery", periodStart: "2026-12-01", periodEnd: "2026-12-31", salesAmount: "0.00", commissionAmount: "0.00", status: "pending" };
  const RATES = [
    { ...MONTH, id: 1, userId: 5, commissionRate: "7.50", deliveryRate: "0.00", mealAllowance: "0.00", travelAllowance: "0.00" },
    { ...MONTH, id: 2, userId: 13, commissionRate: "0.00", deliveryRate: "15000.00", mealAllowance: "30000.00", travelAllowance: "20000.00" },
  ];
  const field = (name: RegExp) => screen.getByRole("textbox", { name });
  const put = (name: RegExp, value: string) => { fireEvent.change(field(name), { target: { value } }); fireEvent.blur(field(name)); };

  it("не пришли — ни одного поля с нулём", () => {
    h.answers["user.list"] = PEOPLE;
    show(<SalaryConfig t={tr} />);
    onlyRetry("commission.list");
    cleanup();
    h.answers["commission.list"] = WAIT;
    show(<SalaryConfig t={tr} />);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    cleanup();
    h.answers = { "commission.list": RATES };
    show(<SalaryConfig t={tr} />);
    expect(text(), "список людей не пришёл — это не «агентов нет»").not.toContain("Активных агентов нет");
    onlyRetry("user.list");
  });

  it("уходит только то число, которое поменяли", () => {
    Object.assign(h.answers, { "user.list": PEOPLE, "commission.list": RATES, "commission.productRates": [], "product.list": { data: [] } });
    show(<SalaryConfig t={tr} />);
    put(/Комиссия агентов: Жасур/, "8");
    put(/за доставку: Дилшод/, "18000");
    put(/Обед и дорожные: Дилшод, обед/, "35000");
    put(/Обед и дорожные: Дилшод, дорога/, "25000");
    fireEvent.click(within(screen.getByRole("group", { name: "Чем платить" })).getByRole("button", { name: "%" }));
    expect(h.mutate.mock.calls.filter(c => c[0] === "commission.setRate").map(c => c[1])).toEqual([
      { userId: 5, commissionRate: 8 },
      { userId: 13, deliveryRate: 18_000 },
      { userId: 13, mealAllowance: 35_000 },
      { userId: 13, travelAllowance: 25_000 },
      { userId: 13, courierPayMode: "percent" },
    ]);
  });
});

describe("накладные", () => {
  it("выбор не пришёл — «Классическая» не выдаёт себя за сохранённую", () => {
    show(<InvoiceSettings />);
    onlyRetry("branding.get");
    cleanup();
    h.answers["branding.get"] = WAIT;
    show(<InvoiceSettings />);
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(save()).toBeNull();
  });

  it("пришёл — стоит сохранённый шаблон", () => {
    h.answers["branding.get"] = { invoiceTemplate: "compact", invoiceOptions: null };
    show(<InvoiceSettings />);
    expect(screen.getByTestId("invoice-template-compact").getAttribute("aria-checked")).toBe("true");
    expect(save()).toBeTruthy();
  });
});

describe("обмен с 1С", () => {
  it("подключение не пришло — пустой формы нет; не заведено — форма есть", () => {
    show(<OneCSettings />);
    onlyRetry("onec.wizard.getConfig");
    cleanup();
    h.answers["onec.wizard.getConfig"] = WAIT;
    show(<OneCSettings />);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    cleanup();
    h.answers["onec.wizard.getConfig"] = null;
    show(<OneCSettings />);
    expect(screen.getAllByRole("textbox").length).toBeGreaterThan(0);
  });

  it("журнал не пришёл — не пустая таблица", () => {
    show(<OneCJournal onChanged={() => {}} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(text()).not.toContain("Пусто.");
  });
});

describe("выключатели: «выключено» — только по ответу", () => {
  it("контроль и ван-селлинг", () => {
    show(<ControlSettings />);
    onlyRetry("control.status");
    cleanup();
    show(<VanSettings />);
    onlyRetry("van.status");
    cleanup();
    h.answers["control.status"] = WAIT;
    show(<ControlSettings />);
    expect((screen.getByRole("switch") as HTMLInputElement).disabled, "пока ответа нет, нажать нельзя").toBe(true);
  });

  it("машины не пришли — сказано, что не пришли", () => {
    h.answers["van.status"] = { enabled: true, available: true };
    show(<VanSettings />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

describe("склады", () => {
  const chosen = () => screen.getAllByRole("radio").filter(r => (r as HTMLInputElement).checked).map(r => (r as HTMLInputElement).value);

  it("список не пришёл — не «Склады не добавлены»", () => {
    show(<WarehouseSettings />);
    expect(text()).not.toContain("Склады не добавлены");
    onlyRetry("warehouseMulti.list");
  });

  it("правило себестоимости не пришло — не отмечено ни одно, и выбрать нельзя", () => {
    h.answers["warehouseMulti.list"] = [];
    show(<WarehouseSettings />);
    expect(chosen()).toEqual([]);
    expect(screen.getAllByRole("radio").every(r => (r as HTMLInputElement).disabled)).toBe(true);
    expect(screen.getByRole("alert")).toBeTruthy();
    cleanup();
    h.answers["settings.get"] = { costMethod: "average" };
    show(<WarehouseSettings />);
    expect(chosen()).toEqual(["average"]);
  });
});

describe("Telegram и выгрузка", () => {
  it("не знаем, подключён ли человек, — не зовём подключаться заново", () => {
    const connect = /Подключить вручную|Подключить в 1 клик|Telegram подключён/;
    show(<TelegramSettings />);
    expect(text()).not.toMatch(connect);
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
    cleanup();
    h.answers["telegram.myStatus"] = { connected: false, chatId: null };
    show(<TelegramSettings />);
    expect(text()).toMatch(connect);
  });

  it("сотрудники, группа, код и правила", () => {
    show(<TelegramTeam />);
    expect(text()).not.toMatch(/Сотрудников нет|Получить код/);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
    cleanup();
    Object.assign(h.answers, { "telegram.groupStatus": { linked: false }, "telegram.teamStatus": [] });
    show(<TelegramTeam />);
    expect(text()).toContain("Сотрудников нет");
    fireEvent.click(screen.getByRole("button", { name: "Получить код для группы" }));
    expect(text(), "код не пришёл — пустой «/link» копировать нечего").not.toContain("/link");
    expect(screen.getByRole("alert")).toBeTruthy();
    cleanup();
    show(<TelegramRules />);
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("состояние выгрузки и её журнал", () => {
    show(<ExportHealth />);
    onlyRetry("apiKey.exportHealth");
    cleanup();
    h.answers["apiKey.exportHealth"] = { lastSuccessAt: null, requests24h: 4, rows24h: 90, errors24h: 0, lastError: null, lastCursor: null };
    show(<ExportHealth />);
    fireEvent.click(screen.getByRole("button", { name: "Показать обращения" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(text()).not.toContain("Обращений не было");
  });
});
