// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { onlineManager, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { LangProvider } from "@/i18n";
import { saveOfflineCopy, setSessionOwner } from "@/lib/offline-copy";

/**
 * Не загрузилось — это не «пусто».
 *
 * Без связи экраны писали пустоту новостью: курьеру — «Довезено 0, привезено
 * 0 сум», агенту — «Нет долгов, все магазины без задолженности» и «Магазины не
 * найдены, попробуйте другой поиск», директору — «0 агентов». Хуже всех были
 * зоны агента: незагруженный список стоял без галочек, и «Сохранить» стирало
 * всё, что было.
 *
 * Сервер здесь подделан по одной ручке: ответ, «ждём» или «сбой». Чего в
 * ответах нет, то не пришло — так, как бывает при обрыве.
 */
const FAIL = "сбой", WAIT = "ждём";
const h = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  role: "agent",
  asked: [] as string[],
  mutate: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock("@/providers/trpc", () => {
  const ask = (path: string, input: unknown, opts?: { enabled?: boolean }) => {
    if (opts?.enabled === false) return { data: undefined, isLoading: false, isError: false, isLoadingError: false, isPaused: false, error: null, refetch: h.refetch };
    h.asked.push(`${path} ${JSON.stringify(input ?? null)}`);
    const a = path in h.answers ? h.answers[path] : "сбой";
    const failed = a === "сбой", waiting = a === "ждём";
    return {
      data: failed || waiting ? undefined : a, isLoading: waiting, isPending: waiting, isError: failed, isLoadingError: failed, isPaused: false, isRefetching: false,
      error: failed ? new Error("Failed to fetch") : null, refetch: h.refetch, dataUpdatedAt: 0, fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false,
    };
  };
  const at = (path: string[]): unknown => new Proxy(() => undefined, {
    get: (_t, key: string) =>
      key === "useQuery" || key === "useInfiniteQuery" ? (input: unknown, opts?: { enabled?: boolean }) => ask(path.join("."), input, opts)
        : key === "useMutation" ? () => ({ mutate: (v: unknown) => h.mutate(path.join("."), v), isPending: false })
          : key === "useUtils" ? () => at(["utils"])
            : at([...path, key]),
    apply: () => undefined,
  });
  return { trpc: at([]) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 5, name: "Кто-то", role: h.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "сум", fmt: (v: unknown) => `${Number(v)} сум` }) }));

const { ShopSelector } = await import("@/components/orders/ShopSelector");
const { QuickProductPick, QuickShopPick } = await import("@/components/orders/QuickOrderPick");
const { default: AgentKpi } = await import("@/pages/AgentKpi");
const { TeamKpiView } = await import("@/components/kpi/TeamKpiView");
const { PhonePlan } = await import("@/components/phone/PhonePlan");
const { PhoneNotifications } = await import("@/components/phone/PhoneNotifications");
const { WorkZoneSelector } = await import("@/components/agents/WorkZoneSelector");
const { AgentTerritoriesSection } = await import("@/components/users/AgentTerritoriesSection");
const { ScheduleManager } = await import("@/components/plans/ScheduleManager");
const { queryClient } = await import("@/providers/trpc.client");

const show = (what: ReactNode) => render(<MemoryRouter><LangProvider>{what}</LangProvider></MemoryRouter>);
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  localStorage.clear();
  h.answers = {}; h.asked = []; h.role = "agent"; h.mutate.mockClear(); h.refetch.mockClear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SHOPS = [
  { id: 3, name: "Эски шаҳар", ownerName: "Зокир", phone: "+998 90 111 22 33", district: "Хива", city: "Хива", debt: "0.00" },
  { id: 1, name: "Барака", ownerName: "O‘tkir", phone: "+998 91 765 43 21", district: "Гулистон", city: "Ургенч", debt: "125000.00" },
  { id: 2, name: "Рахмат", ownerName: null, phone: null, district: null, city: null, debt: null },
];

describe("новый заказ, шаг «Магазин»", () => {
  const kept = () => { setSessionOwner(5); saveOfflineCopy("shops", 5, SHOPS); };
  const names = () => screen.getAllByRole("button").map(b => b.querySelector("b")?.textContent).filter(Boolean);

  it("связи нет — магазины с устройства, и поиск ищет по ним", async () => {
    kept();
    const onSelect = vi.fn();
    show(<ShopSelector shopId={0} onSelect={onSelect} />);
    expect(names()).toEqual(["Барака", "Рахмат", "Эски шаҳар"]);
    expect(screen.getByTestId("shop-step-copy").textContent).toContain("с устройства, связи нет");

    const type = (v: string) => fireEvent.change(screen.getByPlaceholderText("Поиск магазинов…"), { target: { value: v } });
    for (const [query, found] of [["111 22", "Эски шаҳар"], ["o'tkir", "Барака"], ["гулис", "Барака"], ["рах", "Рахмат"]] as const) {
      type(query);
      await waitFor(() => expect(names(), query).toEqual([found]));
    }
    type("нет такого");
    await screen.findByText("Магазины не найдены");
    type("рах");
    fireEvent.click(await screen.findByRole("button", { name: /Рахмат/ }));
    expect(onSelect).toHaveBeenCalledWith(2, "Рахмат");
  });

  it("чужая копия не показывается", () => {
    kept();
    localStorage.setItem("wp.offline.owner", "6");
    show(<ShopSelector shopId={0} onSelect={() => {}} />);
    expect(text()).not.toContain("Барака");
    expect(text()).toContain("Не удалось загрузить данные");
  });

  it("на устройстве списка нет — сбой, а не «Магазины не найдены» и не «0 магазинов»", () => {
    show(<ShopSelector shopId={0} onSelect={() => {}} />);
    expect(text()).toContain("Не удалось загрузить данные");
    expect(text()).not.toMatch(/не найдены|0 магазинов|другой поиск/);
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.refetch).toHaveBeenCalled();
  });

  it("выбранный магазин при сбое остаётся на экране", () => {
    show(<ShopSelector shopId={9} shopName="Мой магазин" onSelect={() => {}} />);
    expect(screen.getByRole("button", { name: /Мой магазин/ }).getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain("Не удалось загрузить данные");
  });

  it("сервер ответил — копия ни при чём, пустой ответ так и называется", () => {
    kept();
    h.answers["agent.availableShops"] = [];
    show(<ShopSelector shopId={0} onSelect={() => {}} />);
    expect(text()).toContain("Магазины не найдены");
    expect(text()).not.toContain("Барака");
    expect(screen.queryByTestId("shop-step-copy")).toBeNull();
  });
});

describe("быстрый заказ", () => {
  const goods = { products: [], inCart: () => 0, priceOf: () => 0, currency: "сум", onAdd: () => {} };
  const shops = { shops: [], more: false, picked: undefined, onPick: () => {} };

  it("ждём, сбой и пусто — три разных слова", () => {
    for (const pick of [(p: object) => <QuickProductPick {...goods} {...p} />, (p: object) => <QuickShopPick {...shops} {...p} />]) {
      show(pick({ waiting: true }));
      expect(text()).toContain("Загружаем…");
      expect(text()).not.toContain("Ничего не найдено");
      cleanup();

      const again = vi.fn();
      show(pick({ onRetry: again }));
      expect(text()).toContain("Не загрузилось");
      expect(text()).not.toContain("Ничего не найдено");
      fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
      expect(again).toHaveBeenCalled();
      cleanup();

      show(pick({}));
      expect(text()).toContain("Ничего не найдено");
      cleanup();
    }
  });
});

describe("KPI", () => {
  it.each([["agent", "kpi.agentKpi"], ["courier", "kpi.courierKpi"], ["ceo", "kpi.agentList"], ["supervisor", "kpi.agentList"]])("%s: не загрузилось — сбой, а не нули и не пустой лист", (role, path) => {
    h.role = role;
    show(<AgentKpi />);
    expect(h.asked.some(a => a.startsWith(path)), path).toBe(true);
    expect(text()).toContain("Не удалось загрузить данные");
    expect(text()).not.toMatch(/0 агентов|Довезено|Выручка|нет в отборе|считать нечего/);
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.refetch).toHaveBeenCalled();
  });

  const team = () => show(
    <TeamKpiView kpi={[]} period="month" selectedKpi={null} detailLoading={false} onSelect={() => {}} selectedAgentId={null} fmt={v => String(v)} t={ru => ru} lang="ru" />);

  it.each([[FAIL, "Не удалось загрузить данные"], [WAIT, ""]])("курьеры — %s: ни «Курьеров 0», ни «Курьеров нет»", (how, words) => {
    h.role = "ceo";
    h.answers["kpi.courierList"] = how;
    team();
    expect(text()).toContain("Агентов в этом отборе нет");
    fireEvent.click(screen.getByRole("button", { name: "Курьеры" }));
    expect(text()).not.toMatch(/Курьеров|Довезено/);
    expect(text()).toContain(words);
  });

  it("курьеры пришли пустым списком — так и сказано", () => {
    h.role = "ceo";
    h.answers["kpi.courierList"] = [];
    team();
    fireEvent.click(screen.getByRole("button", { name: "Курьеры" }));
    expect(text()).toContain("Курьеров нет");
  });
});

describe("«План» агента на телефоне", () => {
  const PLAN = { id: 1, shopId: 3, shopName: "Барака", shopAddress: "Хонқа йўли, 5", shopDebt: "0", status: "visited", hasOrder: true, notes: null };

  it("план не загрузился — ни «Нет долгов», ни «0/0»", () => {
    show(<PhonePlan />);
    expect(text()).toContain("Не удалось загрузить план");
    expect(text()).not.toMatch(/Нет долгов|без задолженности|0\/0/);
  });

  it("загрузился — долги и счёт на месте", () => {
    h.answers["agent.getPlans"] = [PLAN];
    show(<PhonePlan />);
    expect(text()).toContain("1/1 · 100%");
    expect(text()).toContain("Все магазины без задолженности");
  });

  it("визитов нет — о долгах ни слова; два визита в один магазин — долг один", () => {
    h.answers["agent.getPlans"] = [];
    show(<PhonePlan />);
    expect(text()).toContain("На сегодня визитов нет");
    expect(text()).not.toMatch(/Нет долгов|без задолженности/);
    cleanup();

    h.answers["agent.getPlans"] = [{ ...PLAN, shopDebt: "5000" }, { ...PLAN, id: 2, shopDebt: "5000" }, { ...PLAN, id: 3, shopId: 4, shopName: "Рахмат", shopDebt: "700" }];
    show(<PhonePlan />);
    expect(text()).toContain("2 маг. · 5700 сум");
  });
});

describe("уведомления на телефоне", () => {
  it("не загрузились — не «Всё прочитано», и есть «Повторить»", () => {
    show(<PhoneNotifications />);
    expect(text()).not.toContain("Всё прочитано");
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.refetch).toHaveBeenCalled();
  });

  it("ответ пришёл, непрочитанных нет — «Всё прочитано»", () => {
    h.answers["notification.counts"] = { unread: 0, byType: {} };
    h.answers["notification.list"] = { pages: [{ items: [], hasMore: false }] };
    show(<PhoneNotifications />);
    expect(text()).toContain("Всё прочитано");
  });
});

describe("зоны агента: сохранение заменяет их целиком", () => {
  const LAND = [{ id: 1, name: "Ургенч" }, { id: 2, name: "Хива" }, { id: 3, name: "Гурлан" }];
  const open = () => show(<WorkZoneSelector agentId={7} agentName="Жасур" lang="ru" onClose={() => {}} onSaved={() => {}} />);
  const save = () => screen.getByRole<HTMLButtonElement>("button", { name: "Сохранить" });
  const ticked = () => screen.getAllByRole("checkbox").filter(b => b.getAttribute("aria-checked") === "true").map(b => b.textContent);

  it.each([[FAIL, "сбой"], [WAIT, "ждём"]])("нынешние зоны не пришли (%s) — сохранить нечего", how => {
    h.answers = { "territory.list": LAND, "agent.listWorkZones": how };
    open();
    expect(save().disabled).toBe(true);
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
  });

  it("второе открытие окна: ответ уже в кэше, галочки стоят", () => {
    h.answers = { "territory.list": LAND, "agent.listWorkZones": [LAND[0], LAND[2]] };
    open();
    expect(ticked()).toEqual(["Ургенч", "Гурлан"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /Хива/ }));
    fireEvent.click(save());
    expect(h.mutate).toHaveBeenCalledWith("agent.setWorkZones", { agentId: 7, territoryIds: [1, 3, 2] });
  });

  it("зон у агента нет — это ответ: сохранить можно", () => {
    h.answers = { "territory.list": LAND, "agent.listWorkZones": [] };
    open();
    expect(ticked()).toEqual([]);
    expect(save().disabled).toBe(false);
  });

  it("список на «Пользователях» не загрузился — не «Нет агентов»", () => {
    show(<AgentTerritoriesSection lang="ru" />);
    expect(text()).not.toContain("Нет агентов");
    expect(screen.getByRole("button", { name: /Повторить/ })).toBeTruthy();
  });
});

describe("расписание визитов", () => {
  it("не загрузилось — ошибка, а не пустая сетка, которую заполнили бы заново", () => {
    h.answers = { "agent.listVisitors": [{ id: 7, name: "Жасур", role: "agent" }], "agent.availableShops": [SHOPS[1]] };
    show(<ScheduleManager lang="ru" />);
    fireEvent.click(screen.getByRole("combobox", { name: "Сотрудник" }));
    fireEvent.click(within(screen.getByRole("listbox")).getByText(/Жасур/));
    expect(text()).toContain("Расписание не загрузилось");
    expect(screen.queryByTestId("schedule-1-1")).toBeNull();

    cleanup();
    h.answers["schedule.list"] = [];
    show(<ScheduleManager lang="ru" />);
    fireEvent.click(screen.getByRole("combobox", { name: "Сотрудник" }));
    fireEvent.click(within(screen.getByRole("listbox")).getByText(/Жасур/));
    expect(screen.getByTestId("schedule-1-1")).toBeTruthy();
  });
});

describe("связь пропала на открытой вкладке", () => {
  let answer: () => Promise<string>;
  let sent = 0;
  // Поля читаются при отрисовке: useQuery перерисовывает только ради прочитанных.
  const ask = (key: string) => renderHook(() => {
    const { data, isError, isLoadingError, isPaused, refetch } = useQuery({ queryKey: [key], queryFn: () => { sent++; return answer(); }, staleTime: 0 });
    return { data, isError, isLoadingError, isPaused, refetch };
  }, {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  beforeEach(() => { queryClient.clear(); sent = 0; answer = () => Promise.reject(new TypeError("Failed to fetch")); vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { onlineManager.setOnline(true); vi.restoreAllMocks(); });

  it("данных ещё нет — запрос уходит и честно срывается, а не ждёт молча", async () => {
    onlineManager.setOnline(false);
    const { result } = ask("нет данных");
    await waitFor(() => expect(result.current.isLoadingError).toBe(true));
    expect(result.current.isPaused).toBe(false);
  });

  it("данные на экране — сорванное обновление их не сменяет", async () => {
    answer = () => Promise.resolve("есть");
    const { result } = ask("есть данные");
    await waitFor(() => expect(result.current.data).toBe("есть"));
    onlineManager.setOnline(false);
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    act(() => { void result.current.refetch(); });
    await waitFor(() => expect(result.current.isPaused).toBe(true));
    expect(result.current).toMatchObject({ data: "есть", isError: false });
    expect(sent).toBe(1);
  });

  it("связь вернулась — само спрашивается только то, что не пришло", async () => {
    answer = () => Promise.resolve("есть");
    const loaded = ask("было");
    await waitFor(() => expect(loaded.result.current.data).toBe("есть"));
    onlineManager.setOnline(false);
    answer = () => Promise.reject(new TypeError("Failed to fetch"));
    const missing = ask("не было");
    await waitFor(() => expect(missing.result.current.isError).toBe(true));
    sent = 0;
    answer = () => Promise.resolve("новое");
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(missing.result.current.data).toBe("новое"));
    expect(loaded.result.current.data).toBe("есть");
    expect(sent).toBe(1);
  });
});
