// @vitest-environment jsdom
/**
 * «Заказы»: что на экране, то и на самом деле.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Страницу разобрали на части и по дороге нашли, где она говорила не то:
 *
 *   • нажали плитку «Новые» — у всех остальных плиток становился ноль: статус
 *     уходил и в запрос сводки;
 *   • плитка «Доставлены 57» и строка «Отменён» на Главной открывали пустую
 *     таблицу: вкладка «Активные» закрытых заказов не показывает;
 *   • «87 в работе» стояло рядом с суммой всех заказов месяца;
 *   • пока сводка грузилась или не пришла — «Ждут расчёта 0», «Ожидает 0»;
 *   • список не загрузился — пропадала вся страница вместе с отбором;
 *   • последнюю страницу разобрали пачкой — «Нет заказов», хотя работа ещё есть;
 *   • доска показывала первые 25 заказов и молчала об остальных;
 *   • «По агентам» не знали ни плиток, ни оплаты, ни курьера;
 *   • супервайзеру ссылка на «По агентам» открывала пустое место;
 *   • удаление грозило «нельзя отменить», а заказ лежал в архиве;
 *   • пачка: «#4711: …» вместо номера заказа, и выделение снималось;
 *   • курьер: «назначено 10» при двенадцати отмеченных;
 *   • передача агенту — без вопроса, хотя с заказами уходит и зарплата;
 *   • «Выполнить с оплатой» без ответа сервера открывало «Записать 0»;
 *   • выгрузка молчала об отказе и о пределе в пять тысяч строк.
 *
 * Настоящая страница внутри роутера; сервер — подменой tRPC, которая помнит
 * входы и отвечает тем, что велит проверка.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation, useNavigationType } from "react-router";
import { LangProvider } from "@/i18n";

Element.prototype.scrollIntoView = () => {};
window.scrollTo = (() => {}) as never;

type Input = Record<string, unknown>;
type Question = { title: string; message: string; danger?: boolean };
const h = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; input: Record<string, unknown> }>,
  sent: [] as Array<{ path: string; input: Record<string, unknown> }>,
  /** Ответы запросов: значение, функция от входа; undefined — ещё грузится. */
  answers: {} as Record<string, unknown>,
  failed: new Set<string>(),
  /** Ответы записей; Error — отказ. */
  results: {} as Record<string, unknown>,
  clientList: vi.fn(),
  asked: [] as Array<{ title: string; message: string; danger?: boolean }>,
  yes: true,
  phone: false,
  role: "operator",
  can: (() => true) as (cap: string) => boolean,
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  exportToExcel: vi.fn(async () => {}),
  exportToPDF: vi.fn(),
}));

vi.mock("@/lib/toast", () => ({ notify: h.notify }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 7, tenantId: 1, role: h.role, name: "Оператор" } }) }));
vi.mock("@/hooks/useCan", () => ({ useCan: () => (cap: string) => h.can(cap) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.phone }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => `${Number(v)} сум`, symbol: "сум", currency: "UZS" }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {}, ORDER_AFFECTED_ROUTERS: [] }));
vi.mock("@/lib/excel", async orig => ({ ...(await orig<object>()), exportToExcel: h.exportToExcel }));
vi.mock("@/lib/export", async orig => ({ ...(await orig<object>()), exportToPDF: h.exportToPDF }));
vi.mock("@/components/ConfirmDialog", () => ({
  useConfirm: () => ({ confirm: async (q: Question) => { h.asked.push(q); return h.yes; }, dialog: null }),
}));
// Окна со своими запросами — не предмет проверки.
vi.mock("@/components/orders/InvoicePrintModal", () => ({ InvoicePrintModal: () => null }));
vi.mock("@/components/orders/LoadingListModal", () => ({ LoadingListModal: () => null }));
vi.mock("@/components/orders/LoadingListsModal", () => ({ LoadingListsModal: () => null }));
vi.mock("@/components/orders/QuickOrderModal", () => ({ QuickOrderModal: () => null }));
vi.mock("@/components/orders/AcceptClaimedModal", () => ({ AcceptClaimedModal: () => null }));
vi.mock("@/components/orders/BulkCompletionModal", () => ({
  BulkCompletionModal: (p: { orders: Array<{ id: number }>; onSave: (e: unknown[]) => void }) =>
    <button type="button" onClick={() => p.onSave(p.orders.map(o => ({ orderId: o.id })))}>записать {p.orders.length}</button>,
}));
// Выбор статуса в строке — обычным списком: у настоящего своя раскладка, которой в jsdom нет.
vi.mock("@/components/orders/OrderStatusPick", () => ({
  OrderStatusPick: (p: { status: string; row?: string; onChange: (s: string) => void }) => (
    <select aria-label={`статус ${p.row}`} value={p.status} onChange={e => p.onChange(e.target.value)}>
      {["new", "processing", "shipped", "pending", "delivered", "cancelled", "returned"].map(s => <option key={s}>{s}</option>)}
    </select>
  ),
}));

vi.mock("@/providers/trpc", () => {
  const leaf = (): unknown => new Proxy(() => {}, { get: () => leaf(), apply: () => undefined });
  const utils = new Proxy({}, { get: (_t, k) => (k === "client" ? { order: { list: { query: h.clientList } } } : leaf()) });
  const node = (path: string[]): unknown => new Proxy(() => {}, {
    get(_t, key: string) {
      const p = path.join(".");
      if (path.length === 0 && key === "useUtils") return () => utils;
      if (key === "useQuery") return (input: Input = {}, opts: { enabled?: boolean } = {}) => {
        if (opts.enabled === false) return { data: undefined, isLoading: false, isLoadingError: false, refetch: () => {} };
        h.calls.push({ path: p, input });
        if (h.failed.has(p)) return { data: undefined, isLoading: false, isLoadingError: true, error: new Error("Нет связи"), refetch: () => {} };
        const a = h.answers[p];
        const data = typeof a === "function" ? (a as (i: Input) => unknown)(input) : a;
        return { data, isLoading: data === undefined, isLoadingError: false, refetch: () => {} };
      };
      if (key === "useMutation") return (opts: { onSuccess?: (r: unknown, i: Input) => void; onError?: (e: unknown) => void } = {}) => ({
        isPending: false,
        mutate: (input: Input) => {
          h.sent.push({ path: p, input });
          const r = h.results[p];
          if (r instanceof Error) opts.onError?.(r); else opts.onSuccess?.(r ?? {}, input);
        },
        mutateAsync: async () => ({}),
      });
      return node([...path, key]);
    },
  });
  return { trpc: node([]) };
});

const { default: Orders } = await import("@/pages/Orders");

const STATS = {
  total: 128, totalRevenue: 999, awaitingMoneyCount: 12, newCount: 6, processingCount: 11, shippedCount: 8, pendingCount: 2,
  deliveredCount: 57, cancelledCount: 4, returnedCount: 3,
  sumByStatus: { new: 100, processing: 200, shipped: 300, pending: 50, delivered: 5000, cancelled: 700, returned: 40 }, awaitingMoneySum: 1234,
};
const row = (id: number, over: Input = {}): Input => ({
  id, orderNumber: `ORD-${id}`, status: "new", total: "100", createdAt: "2026-09-28T09:00:00", paymentMethod: "cash",
  shopName: "Рахмат Савдо", agentName: "Даврон", territoryName: null, deletedAt: null, closedAt: null, ...over,
});
const agent = (agentId: number, agentName: string, over: Input = {}): Input => ({
  agentId, agentName, orderCount: 3, totalValue: 900, openCount: 2, deliveredCount: 0, debt: 0, lastOrderAt: null, current: true, ...over,
});

function Probe() {
  const l = useLocation();
  return <span data-testid="where">{`${l.pathname}${l.search}|${useNavigationType()}`}</span>;
}
const show = (at = "/orders") => render(
  <LangProvider>
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route path="/orders" element={<Orders />} /><Route path="*" element={<p>другая страница</p>} /></Routes>
      <Probe />
    </MemoryRouter>
  </LangProvider>,
);
const asks = (path: string) => h.calls.filter(c => c.path === path).map(c => c.input);
const table = () => asks("order.list").filter(i => !("agentId" in i)).at(-1)!;
const tile = (label: string) => screen.getAllByRole("button").find(b => b.className === "status-chip" && b.textContent!.endsWith(label))!;
const count = (label: string) => tile(label).textContent!.slice(0, -label.length);
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el); }); };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const pickFrom = async (name: string, option: string | RegExp) => {
  await press(screen.getByRole("combobox", { name }));
  await press(screen.getByRole("option", { name: option }));
};

beforeEach(() => {
  h.calls.length = 0; h.sent.length = 0; h.asked.length = 0; h.failed.clear();
  h.results = {}; h.yes = true; h.phone = false; h.role = "operator"; h.can = () => true;
  h.answers = {
    "order.list": { data: [row(11), row(12, { status: "delivered", paymentMethod: "debt" })], total: 87, page: 1, pageSize: 25 },
    "order.stats": STATS,
    "order.agentSummary": [agent(3, "Даврон"), agent(4, "Нилуфар", { orderCount: 0, openCount: 0, totalValue: 0 }), agent(9, "Бывший", { orderCount: 0, totalValue: 0, current: false })],
    "order.listFilters": [],
    "user.list": (i: Input) => ({ data: i.role === "agent" ? [{ id: 3, name: "Даврон" }] : [{ id: 5, name: "Санжар" }] }),
  };
  h.clientList.mockReset().mockResolvedValue({ data: [row(11), row(12, { status: "delivered" })], total: 2 });
  for (const f of [h.notify.success, h.notify.error, h.notify.info, h.exportToExcel, h.exportToPDF]) f.mockClear();
  sessionStorage.clear(); localStorage.clear();
});
afterEach(cleanup);

describe("плитки", () => {
  it("нажатая не обнуляет остальные: статус в сводку не уходит", async () => {
    show();
    await press(tile("Новые"));
    expect(table()).toMatchObject({ status: "new", archived: false });
    for (const input of asks("order.stats")) expect(input).not.toHaveProperty("status");
    expect(count("В обработке")).toBe("11");
  });

  it("не пришли — «…», отказали — «—»; нулей вместо неизвестного нет", () => {
    delete h.answers["order.stats"];
    show();
    expect(count("Ждут расчёта")).toBe("…");
    expect(count("Всего")).toBe("…");
    cleanup();
    h.failed.add("order.stats");
    show();
    expect(count("Ждут расчёта")).toBe("—");
  });

  it("закрытый статус открывает архив, снятый — возвращает вкладку", async () => {
    show();
    await press(tile("Доставлены"));
    expect(table()).toMatchObject({ status: "delivered", archived: true });
    expect(button("Архив").getAttribute("aria-pressed")).toBe("true");
    await press(tile("Доставлены"));
    expect(table()).toMatchObject({ archived: false });
    expect(table().status).toBeUndefined();
    cleanup();
    // Строка «Отменён» на Главной ведёт ссылкой без вкладки.
    show("/orders?status=cancelled");
    expect(table()).toMatchObject({ status: "cancelled", archived: true });
  });

  it("статус на экране один: выбранный в «Фильтрах» снимает плитку и наоборот", async () => {
    show();
    await press(tile("Новые"));
    await press(screen.getByTestId("orders-filters"));
    await press(within(document.querySelector<HTMLElement>(".filter-groups")!).getByRole("button", { name: "Отгружены" }));
    expect(table()).toMatchObject({ status: "shipped" });
    expect(tile("Новые").getAttribute("aria-pressed")).toBe("false");
    expect(tile("Отгружены").getAttribute("aria-pressed")).toBe("true");
    await press(tile("Ожидает"));
    expect(table()).toMatchObject({ status: "pending" });
    expect(screen.getByTestId("where").textContent).toBe("/orders?status=pending|REPLACE");
    // «Ждут расчёта» — тоже плитка: оставшись под «Новыми», она просила бы доставленные без денег И новые — пустой список.
    await press(tile("Ждут расчёта"));
    expect(table()).toMatchObject({ awaitingMoney: true });
    await press(within(document.querySelector<HTMLElement>(".filter-groups")!).getByRole("button", { name: "Новые" }));
    expect(table()).toMatchObject({ status: "new" });
    expect(table().awaitingMoney).toBeUndefined();
  });
});

describe("число и сумма — об одних и тех же заказах", () => {
  const line = () => document.querySelector(".page-head p")!.textContent;
  it("активные — только незакрытые; очередь денег — её сумма; статус — его сумма", async () => {
    show();
    expect(line()).toBe("87 в работе · на сумму 650 сум");
    await press(tile("Ждут расчёта"));
    expect(line()).toBe("87 ждут расчёта · на сумму 1234 сум");
    await press(tile("Доставлены"));
    expect(line()).toBe("87 за период · на сумму 5000 сум");
  });
  it("архив — без отменённых и удалённых, и об этом сказано", () => {
    h.answers["order.list"] = { data: [row(1)], total: 64 };
    show("/orders?tab=archive");
    expect(line()).toBe("64 за период · на сумму 5040 сум без отменённых");
    cleanup();
    h.answers["order.list"] = { data: [row(1)], total: 66 };
    show("/orders?tab=archive");
    expect(line()).toBe("66 за период · на сумму 5040 сум без отменённых и удалённых");
  });
  it("сервер ещё без сумм по статусам — суммы нет, а не ноль", () => {
    h.answers["order.stats"] = { ...STATS, sumByStatus: undefined };
    show();
    expect(line()).toBe("87 в работе");
  });
});

describe("список", () => {
  it("отказ списка не уносит плитки, поиск и отбор", () => {
    h.failed.add("order.list");
    show("/orders?search=Хумо");
    expect(count("Новые")).toBe("6");
    expect((screen.getByPlaceholderText(/Поиск заказов/) as HTMLInputElement).value).toBe("Хумо");
    expect(button(/Повторить|Обновить|ещё раз/i)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("пусто по отбору — «Показать все» снимает его и чистит поиск, вид и порядок остаются", async () => {
    h.answers["order.list"] = { data: [], total: 0 };
    show("/orders?search=Хумо&status=new&agents=3&size=50&sort=total");
    await press(button("Показать все"));
    expect(screen.getByTestId("where").textContent).toBe("/orders?size=50&sort=total|PUSH");
    expect((screen.getByPlaceholderText(/Поиск заказов/) as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Незакрытых заказов нет")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Показать все" })).toBeNull();
  });

  it("последнюю страницу разобрали — открыта та, что стала последней", () => {
    h.answers["order.list"] = (i: Input) => (Number(i.page) > 3 ? { data: [], total: 60 } : { data: [row(51)], total: 60 });
    show("/orders?page=4");
    expect(table()).toMatchObject({ page: 3 });
    expect(screen.getByText("ORD-51")).toBeTruthy();
  });

  it("доска просит двести и говорит об остальных", () => {
    h.answers["order.list"] = { data: [row(1), row(2)], total: 340 };
    show("/orders?view=kanban&page=3");
    expect(table()).toMatchObject({ page: 1, pageSize: 200 });
    expect(screen.getByText(/первые 2 из 340/)).toBeTruthy();
  });

  it("супервайзер: вместо «По агентам» — таблица, без галочек, пачки и листов", () => {
    h.role = "supervisor";
    sessionStorage.setItem("order_selection", "[11]");
    show("/orders?view=agents");
    expect(screen.getByText("ORD-11")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Отметить/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Снять выделение" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Погрузочные листы" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "По агентам" })).toBeNull();
    expect(asks("order.agentSummary")).toEqual([]);
  });
});

describe("по агентам", () => {
  it("тот же отбор, что у таблицы: плитка, оплата и курьер доходят до сводки и до заказов агента", async () => {
    show("/orders?view=agents&status=new&pay=debt&courier=5");
    expect(asks("order.agentSummary").at(-1)).toMatchObject({ status: "new", paymentMethod: "debt", courierId: 5, archived: false });
    await press(button(/^Д?.*Даврон/));
    expect(asks("order.list").at(-1)).toMatchObject({ agentId: 3, status: "new", paymentMethod: "debt", courierId: 5, pageSize: 200 });
  });
  it("без отбора пустой агент виден, бывший — нет; с отбором пустые только посчитаны", () => {
    show("/orders?view=agents");
    expect(screen.getByText("Нилуфар")).toBeTruthy();
    expect(screen.getByText("Нет заказов за период")).toBeTruthy();
    expect(screen.queryByText("Бывший")).toBeNull();
    // Среди незакрытых доставленных не бывает.
    expect(screen.queryByText(/доставлено/)).toBeNull();
    cleanup();
    show("/orders?view=agents&status=new");
    expect(screen.queryByText("Нилуфар")).toBeNull();
    expect(screen.getByText("Ещё у 1 агента таких заказов нет")).toBeTruthy();
  });
  it("сводка не пришла — отказ с повтором, а не «ни у кого нет»", () => {
    h.failed.add("order.agentSummary");
    show("/orders?view=agents");
    expect(screen.getByText("Агенты не загрузились")).toBeTruthy();
    expect(screen.queryByText("Таких заказов ни у кого нет")).toBeNull();
  });
});

describe("одна строка", () => {
  const setStatus = async (to: string) => { await act(async () => { fireEvent.change(screen.getByLabelText("статус ORD-11"), { target: { value: to } }); }); };
  it("отмена и возврат спрашивают, назвав заказ; остальное меняется сразу", async () => {
    show();
    await setStatus("processing");
    expect(h.asked).toEqual([]);
    expect(h.sent.at(-1)).toEqual({ path: "order.updateStatus", input: { id: 11, status: "processing" } });
    h.yes = false;
    await setStatus("cancelled");
    expect(h.asked.at(-1)).toMatchObject({ title: "Отменить заказ ORD-11?", danger: true });
    expect(h.sent).toHaveLength(1);
    h.yes = true;
    await setStatus("returned");
    expect(h.sent.at(-1)).toEqual({ path: "order.updateStatus", input: { id: 11, status: "returned" } });
  });
  it("закрытый и удалённый заказ уходит из отмеченных", async () => {
    sessionStorage.setItem("order_selection", "[11,12]");
    show();
    await setStatus("cancelled");
    expect(sessionStorage.getItem("order_selection")).toBe("[12]");
  });
  it("удаление говорит правду: заказ уйдёт в архив и вернётся кнопкой", async () => {
    show();
    await press(screen.getAllByRole("button", { name: "Удалить заказ" })[0]);
    expect(h.asked[0].title).toBe("Удалить заказ ORD-11?");
    expect(h.asked[0].message).toContain("«Восстановить»");
    expect(h.asked[0].message).not.toMatch(/нельзя отменить/);
  });
});

describe("пачка", () => {
  beforeEach(() => { sessionStorage.setItem("order_selection", "[11,12]"); });
  const more = () => press(button("Ещё действия"));

  it("что не прошло — по номерам, с причиной и дорогой к заказу; отмеченными остаются только эти", async () => {
    h.results["order.bulkUpdateStatus"] = { updated: 1, failed: [{ orderId: 12, orderNumber: "ORD-12", error: "Заказ уже отменён" }] };
    show();
    await pickFrom("Изменить статус", "Отгружен");
    const box = await screen.findByRole("dialog");
    expect(box.textContent).toContain("Не получилось: 1");
    expect(box.textContent).toContain("Остальные записаны: 1");
    const link = within(box).getByRole("link");
    expect(link.textContent).toBe("ORD-12Заказ уже отменён");
    expect(link.getAttribute("href")).toBe("/orders/12");
    expect(sessionStorage.getItem("order_selection")).toBe("[12]");
    expect(h.notify.success).not.toHaveBeenCalled();
  });
  it("прошла целиком — выделение снято", async () => {
    h.results["order.bulkUpdateStatus"] = { updated: 2, failed: [] };
    show();
    await pickFrom("Изменить статус", "Отгружен");
    expect(h.notify.success).toHaveBeenCalledWith("Записано: 2 заказа");
    expect(screen.queryByRole("button", { name: "Снять выделение" })).toBeNull();
  });
  it("курьер: пропущенные названы; не назначен никому — отказ, отметки на месте", async () => {
    h.results["order.bulkAssignCourier"] = { updated: 1, skipped: 1 };
    show();
    await more();
    await pickFrom("Назначить курьера", "Санжар");
    expect(h.notify.success).toHaveBeenCalledWith("Курьер назначен: 1 заказ. Пропущено 1 — уже закрыты");
    cleanup();
    sessionStorage.setItem("order_selection", "[11,12]");
    h.results["order.bulkAssignCourier"] = { updated: 0, skipped: 2 };
    show();
    await more();
    await pickFrom("Назначить курьера", "Санжар");
    expect(h.notify.error).toHaveBeenCalledWith(expect.stringContaining("уже закрыты"));
    expect(button("Снять выделение")).toBeTruthy();
  });
  it("передача агенту спрашивает: кому, сколько и что будет с зарплатой", async () => {
    h.yes = false;
    show();
    await more();
    await pickFrom("Передать агенту", "Даврон");
    expect(h.asked[0].title).toBe("Передать 2 заказа — Даврон?");
    expect(h.asked[0].message).toContain("зарплата");
    expect(h.asked[0].message).toContain("Из них 1 уже доставлен");
    expect(h.sent).toEqual([]);
  });
  it("вопросу нужны сами заказы; не пришли — вопроса нет, есть отказ", async () => {
    h.clientList.mockRejectedValue(new Error("Нет связи"));
    show();
    await press(button("Выполнить"));
    expect(h.asked).toEqual([]);
    expect(h.notify.error).toHaveBeenCalledTimes(1);
    // Передача агенту — тоже: «Передать 2 заказа?» без слов о доставленных обманул бы насчёт зарплаты.
    await more();
    await pickFrom("Передать агенту", "Даврон");
    expect(h.asked).toEqual([]);
    expect(h.notify.error).toHaveBeenCalledTimes(2);
    expect(h.sent).toEqual([]);
  });
  it("«Выполнить с оплатой»: ждёт, говорит об отказе и только потом даёт записать", async () => {
    show();
    await press(button("Выполнить с оплатой"));
    expect(screen.getByRole("dialog").textContent).toContain("Завершение заказов");
    expect(screen.queryByText(/^записать/)).toBeNull();
    cleanup();
    h.failed.add("order.getManyForCompletion");
    show();
    await press(button("Выполнить с оплатой"));
    expect(screen.getByRole("dialog").textContent).toContain("Нет связи");
    cleanup();
    h.failed.clear();
    h.answers["order.getManyForCompletion"] = [{ id: 11 }, { id: 12 }];
    h.results["order.bulkCompleteDetailed"] = { updated: 0, failed: [{ orderId: 11, orderNumber: "ORD-11", error: "Заказ уже доставлен" }, { orderId: 12, orderNumber: null, error: "Заказ не найден" }] };
    show();
    await press(button("Выполнить с оплатой"));
    await press(screen.getByText("записать 2"));
    const box = await screen.findByRole("dialog");
    expect(box.textContent).toContain("Ни один заказ не изменился");
    expect(within(box).getAllByRole("link").map(a => a.textContent)).toEqual(["ORD-11Заказ уже доставлен", "№12Заказ не найден"]);
  });
  it("нет права принимать оплату — нет и кнопок про неё", async () => {
    h.can = cap => cap !== "payments.accept";
    show();
    expect(screen.queryByRole("button", { name: "Выполнить с оплатой" })).toBeNull();
    expect(button("Выполнить").className).toContain("neo-btn-primary");
    await more();
    expect(screen.queryByTestId("bulk-accept-claimed")).toBeNull();
  });
});

describe("выгрузки", () => {
  it("больше пяти тысяч — сказано, что вошло; отказ — сказан словами", async () => {
    h.clientList.mockResolvedValue({ data: [row(1)], total: 7200 });
    show();
    await press(button("Excel"));
    expect(h.notify.info.mock.calls[0][0].replace(/\s/g, " ")).toContain("первые 5 000 заказов из 7 200");
    expect(h.exportToExcel).toHaveBeenCalledTimes(1);
    h.clientList.mockRejectedValue(new Error("Нет связи"));
    await press(button("Excel"));
    expect(h.notify.error).toHaveBeenCalledTimes(1);
  });
  it("итог PDF — без отменённых, и об этом написано", async () => {
    h.clientList.mockResolvedValue({ data: [row(1, { status: "delivered", total: "1000" }), row(2, { status: "cancelled", total: "500" })], total: 2 });
    show("/orders?tab=archive");
    await press(button("PDF"));
    const html = String(h.exportToPDF.mock.calls[0][1]).replace(/\s/g, " ");
    expect(html).toContain("Итого: 1 000 сум · 2 заказа · отменённые (1) в сумму не входят");
  });
});

describe("телефон", () => {
  it("число и сумма, фильтры и выгрузки на месте; «Погрузочные листы» — в фильтрах", async () => {
    h.phone = true;
    show();
    expect([...document.querySelector(".orders-phone p")!.children].map(x => x.textContent!.replace(/\s/g, " "))).toEqual(["87 в работе", expect.stringMatching(/^650/)]);
    await press(screen.getByTestId("orders-filters"));
    const sheet = screen.getByRole("dialog", { name: "Фильтры" });
    for (const name of ["Excel", "PDF", "Погрузочные листы"]) expect(within(sheet).getByRole("button", { name })).toBeTruthy();
    expect(within(sheet).getByTestId("orders-range")).toBeTruthy();
  });
});
