// @vitest-environment jsdom
/**
 * «Планы визитов» и день агента: назначенное правится, сбой не выдаётся за пустой день.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Поставленный по ошибке визит можно было убрать только вместе со всем месяцем
 * у всех. Не загрузилось — экран писал «На этот день планов нет · Создать
 * первый план», и сорок точек ставили второй раз. Мерчендайзер с «Моего дня»
 * закрывал визит без отчёта, и отчёт потом не принимался. На карте человек без
 * геолокации не открывался вовсе.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";

const state = vi.hoisted(() => ({
  queries: {} as Record<string, any>, results: {} as Record<string, any>, refusals: {} as Record<string, string>,
  invalidated: [] as string[], refetched: [] as string[], sent: [] as Array<[string, any]>, said: [] as string[], asked: [] as string[],
  role: "supervisor", phone: false,
}));

vi.mock("@/providers/trpc", () => {
  const utils = (path: string[]): any => new Proxy(() => {}, {
    get: (_t, k: string) => {
      if (k === "invalidate") return async () => { state.invalidated.push(path.join(".")); };
      if (k === "cancel" || k === "refetch") return async () => {};
      if (k === "getData") return () => undefined;
      if (k === "setData") return () => {};
      return utils([...path, k]);
    },
  });
  const node = (path: string[]): any => new Proxy(() => {}, {
    get: (_t, k: string) => {
      const name = path.join(".");
      if (k === "useUtils") return () => utils([]);
      if (k === "useQuery") return (_i: any, o?: any) => ({
        data: undefined, isLoading: false, isError: false, isFetching: false, error: null,
        refetch: () => { state.refetched.push(name); }, ...(o?.enabled === false ? {} : state.queries[name]),
      });
      if (k === "useMutation") return (o: any) => ({
        isPending: false,
        mutate: (v: any) => {
          state.sent.push([name, v]);
          if (state.refusals[name]) o?.onError?.(new Error(state.refusals[name]), v);
          else o?.onSuccess?.(state.results[name] ?? {}, v);
        },
        mutateAsync: async () => ({}),
      });
      return node([...path, k]);
    },
  });
  return { trpc: node([]) };
});
vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }), useTranslate: () => (ru: string) => ru }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: state.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => `${v} сум` }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => state.phone }));
vi.mock("@/lib/toast", () => ({ notify: { success: (m: string) => { state.said.push(m); }, error: (m: string) => { state.said.push(`отказ: ${m}`); }, info: vi.fn() } }));
vi.mock("@/lib/error-text", () => ({ errorText: (e: any) => e.message }));
vi.mock("@/lib/compress-image", () => ({ compressImage: async (f: File) => `data:image/jpeg;base64,${f.name}` }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => ({ dialog: null, confirm: async (o: any) => { state.asked.push(`${o.title} ${o.message}`); return true; } }) }));
// Списки и календарь — родными полями: проверяется, что уходит на сервер.
vi.mock("@/components/PremiumSelect", async () => {
  const { createElement: el } = await import("react");
  return { PremiumSelect: ({ value, onChange, options, "aria-label": label }: any) =>
    el("select", { "aria-label": label, value, onChange: (e: any) => onChange(e.target.value) }, options.map((o: any) => el("option", { key: o.value, value: o.value }, o.label))) };
});
vi.mock("@/components/DateRangePicker", async () => {
  const { createElement: el } = await import("react");
  return { DateRangePicker: ({ from, to, onChange, testId }: any) => el("input", { "data-testid": testId, value: `${from}…${to}`, onChange: (e: any) => onChange(...e.target.value.split("…")) }) };
});

const { default: SupervisorPlans } = await import("@/pages/SupervisorPlans");
const { MonthPlanner } = await import("@/components/plans/MonthPlanner");
const { ScheduleManager } = await import("@/components/plans/ScheduleManager");
const { VisitReports } = await import("@/components/plans/VisitReports");
const { default: AgentDashboard } = await import("@/pages/AgentDashboard");
const { default: AgentPlans } = await import("@/pages/AgentPlans");
const { default: MerchandiserVisit } = await import("@/pages/MerchandiserVisit");
const { default: SupervisorTracking } = await import("@/pages/SupervisorTracking");

const failed = { data: undefined, isLoading: false, isError: true, error: { message: "Нет связи с сервером" } };
const Where = () => <i data-testid="where">{useLocation().pathname + useLocation().search}</i>;
const show = (ui: any, at = "/") => render(<MemoryRouter initialEntries={[at]}>{ui}<Where /></MemoryRouter>);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const visit = (id: number, shopName: string, over = {}) => ({
  id, agentId: 10, agentName: "Ахмад", shopId: id, shopName, shopCity: "Ташкент", shopAddress: "Чиланзар", shopDebt: "0", status: "planned",
  visitedAt: null, hasOrder: false, noOrderReason: null, noOrderNote: null, notes: null, photoUrl: null, ...over,
});
const PEOPLE = [{ id: 10, name: "Ахмад", role: "agent" }, { id: 11, name: "Бобур", role: "agent" }, { id: 13, name: "Мадина", role: "merchandiser" }];

Element.prototype.scrollIntoView = () => {};
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T06:00:00Z"), toFake: ["Date"] });
  Object.assign(state, { queries: { "agent.listVisitors": { data: PEOPLE } }, results: {}, refusals: {}, invalidated: [], refetched: [], sent: [], said: [], asked: [], role: "supervisor", phone: false });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("«День»", () => {
  const day = (...rows: object[]) => { state.queries["agent.getPlans"] = { data: rows }; show(<SupervisorPlans />); };
  const boxes = () => screen.queryAllByRole("checkbox", { name: /^Выбрать: / }).map(b => b.getAttribute("aria-label"));
  const pick = (shop: string) => fireEvent.click(screen.getByRole("checkbox", { name: `Выбрать: ${shop}` }));

  it("галочка — только у незакрытых; панель появляется с выбором", () => {
    day(visit(1, "Барака"), visit(2, "Нур", { status: "visited" }), visit(3, "Олма", { status: "skipped" }), visit(4, "Файз"));
    expect(boxes()).toEqual(["Выбрать: Барака", "Выбрать: Файз"]);
    expect(screen.queryByRole("group", { name: "Выбранные визиты" })).toBeNull();
    pick("Барака");
    expect(within(screen.getByRole("group", { name: "Выбранные визиты" })).getByText("Выбрано: 1")).toBeTruthy();
  });

  it("прошедший день — история: ни галочек, ни «Вернуть в план»", () => {
    day(visit(1, "Барака"), visit(3, "Олма", { status: "skipped" }));
    expect(screen.getByRole("button", { name: "Вернуть в план" })).toBeTruthy();
    press("Предыдущий день");
    expect(boxes()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Вернуть в план" })).toBeNull();
  });

  it("передать всё незакрытое другому: в списке нет самого сотрудника, уходят ровно выбранные", () => {
    state.results["agent.movePlans"] = { moved: 1, skipped: 1 };
    day(visit(1, "Барака"), visit(2, "Нур", { status: "visited" }), visit(4, "Файз"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Выбрать все незакрытые/ }));
    press("Передать");
    const who = screen.getByLabelText("Кому");
    expect(within(who).getAllByRole("option").map(o => o.textContent)).toEqual(["Выберите сотрудника…", "Бобур", "Мадина · мерчандайзер"]);
    expect((screen.getByTestId("visits-move-save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(who, { target: { value: "11" } });
    fireEvent.click(screen.getByTestId("visits-move-save"));
    expect(state.sent).toEqual([["agent.movePlans", { planIds: [1, 4], agentId: 11 }]]);
    expect(state.said).toEqual(["Передано визитов: 1. Остались на месте: 1 — эти магазины там уже стоят в плане"]);
    expect(state.invalidated).toEqual(expect.arrayContaining(["agent.getPlans", "schedule.monthOverview"]));
    expect(screen.queryByTestId("visits-move-save")).toBeNull();
    expect(screen.queryByRole("group", { name: "Выбранные визиты" })).toBeNull();
  });

  it("перенести: предлагается следующий день, в прошлое — нельзя; отказ сервера виден, окно остаётся", () => {
    state.refusals["agent.movePlans"] = "Эти визиты уже отмечены, сняты или прошли";
    day(visit(1, "Барака"));
    pick("Барака");
    press("Перенести");
    const field = screen.getByLabelText("Новый день") as HTMLInputElement;
    expect([field.value, field.min]).toEqual(["2026-12-25", "2026-12-24"]);
    fireEvent.click(screen.getByTestId("visits-move-save"));
    expect(state.sent).toEqual([["agent.movePlans", { planIds: [1], planDate: "2026-12-25" }]]);
    expect(state.said).toEqual(["отказ: Эти визиты уже отмечены, сняты или прошли"]);
    expect(screen.getByTestId("visits-move-save")).toBeTruthy();
  });

  it("снять: сначала вопрос с именем и магазином", async () => {
    state.results["agent.removePlans"] = { removed: 1, kept: 0 };
    day(visit(1, "Барака"), visit(4, "Файз"));
    pick("Файз");
    press("Снять");
    await waitFor(() => expect(state.sent).toEqual([["agent.removePlans", { planIds: [4] }]]));
    expect(state.asked).toEqual(["Снять с плана? Ахмад: Файз. Сотрудник получит уведомление."]);
    expect(state.said).toEqual(["Снято визитов: 1"]);
  });

  it("причина «без заказа» видна у визита", () => {
    day(visit(2, "Нур", { status: "visited", noOrderReason: "competitor" }));
    expect(document.body.textContent).toMatch(/без заказа: .*конкурент/i);
  });

  it("не загрузилось — это не «планов нет · создать первый»", () => {
    state.queries["agent.getPlans"] = failed;
    show(<SupervisorPlans />);
    expect(document.body.textContent).not.toMatch(/планов нет|Создать первый план/);
    press(/Повторить/);
    expect(state.refetched).toContain("agent.getPlans");
  });
});

describe("«Месяц»", () => {
  const cell = (planned: number, visited = 0, skipped = 0) => ({ planned, visited, skipped });
  const row = (agentId: number, agentName: string, byDay: object, over = {}) => ({ agentId, agentName, templateShops: 0, active: true, planned: 3, visited: 1, skipped: 0, byDay, ...over });
  const month = (which = "2026-12") => {
    state.queries["schedule.monthOverview"] = { data: {
      days: [`${which}-23`, `${which}-24`, `${which}-30`], totals: cell(6, 2),
      rows: [row(10, "Ахмад", { [`${which}-23`]: cell(1, 1), [`${which}-24`]: cell(1), [`${which}-30`]: cell(1) }), row(12, "Дилшод", { [`${which}-23`]: cell(3, 1) }, { active: false })],
    } };
    show(<MonthPlanner month={which} lang="ru" />);
  };

  it("заболел — его дни отдают целиком: от сегодня до конца месяца, период можно сузить", () => {
    state.results["agent.movePlans"] = { moved: 2, skipped: 0 };
    month();
    // У Дилшода впереди ничего нет — и передавать нечего.
    expect(screen.getAllByRole("button", { name: "Передать визиты" })).toHaveLength(1);
    expect(screen.getByText("отключён")).toBeTruthy();
    press("Передать визиты");
    const period = screen.getByTestId("visits-move-period") as HTMLInputElement;
    expect(period.value).toBe("2026-12-24…2026-12-31");
    fireEvent.change(period, { target: { value: "2026-12-24…2026-12-26" } });
    fireEvent.change(screen.getByLabelText("Кому"), { target: { value: "11" } });
    fireEvent.click(screen.getByTestId("visits-move-save"));
    expect(state.sent).toEqual([["agent.movePlans", { fromAgentId: 10, from: "2026-12-24", to: "2026-12-26", agentId: 11 }]]);
  });

  it("убрать незакрытые можно у одного — и в вопросе сказано, у кого", async () => {
    state.results["schedule.clearMonth"] = { deleted: 2, kept: 1 };
    month();
    fireEvent.change(screen.getByLabelText("Чьи визиты убрать"), { target: { value: "10" } });
    press("Убрать незакрытые");
    await waitFor(() => expect(state.sent).toEqual([["schedule.clearMonth", { month: "2026-12", agentId: 10 }]]));
    expect(state.asked[0]).toMatch(/у сотрудника Ахмад.*прошедшие останутся/);
    expect(state.said).toEqual(["Убрано незакрытых визитов: 2, осталось отмеченных и прошедших: 1"]);
  });

  it("прошедший месяц не чистится и не передаётся", () => {
    month("2026-11");
    expect((screen.getByRole("button", { name: "Убрать незакрытые" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Передать визиты" })).toBeNull();
  });

  it("не загрузилось — сказано, и есть «Повторить»", () => {
    state.queries["schedule.monthOverview"] = failed;
    show(<MonthPlanner month="2026-12" lang="ru" />);
    expect(document.body.textContent).toContain("Нет связи с сервером");
    press(/Повторить/);
    expect(state.refetched).toContain("schedule.monthOverview");
  });
});

describe("расписание и отчёты", () => {
  it("развернули в планы — день и месяц под ним перечитаны", () => {
    state.queries["schedule.list"] = { data: [] };
    state.results["schedule.generatePlans"] = { created: 12, skipped: 3 };
    show(<ScheduleManager lang="ru" />);
    fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "10" } });
    press(/Сгенерировать|Создать планы|Развернуть/);
    expect(state.sent.map(s => s[0])).toContain("schedule.generatePlans");
    expect(state.invalidated).toEqual(expect.arrayContaining(["agent.getPlans", "schedule.monthOverview"]));
    expect(state.said.join()).toMatch(/12.*3/);
  });

  it("отчёты не загрузились — это не «отчётов нет»", () => {
    state.queries["merchandiser.getReportsByDateRange"] = failed;
    show(<VisitReports month="2026-10" lang="ru" />);
    expect(document.body.textContent).toContain("Нет связи с сервером");
    expect(document.body.textContent).not.toMatch(/отчётов (ещё )?нет/i);
  });

  describe("отчёты о визитах", () => {
    const report = (id: number, userId: number, userName: string) => ({
      id, userId, userName, shopName: `Точка ${id}`, createdAt: new Date("2026-12-10T10:00:00Z"), photoCount: 0, checklist: [], competitorNotes: null,
    });
    const month = (...rows: unknown[]) => { state.queries["merchandiser.getReportsByDateRange"] = { data: { data: rows, total: rows.length } }; };

    it("выбранный в этом месяце ничего не сдавал — видны все, а не «отчётов нет» под чужим именем", () => {
      month(report(1, 13, "Мадина"), report(2, 14, "Собир"));
      const view = render(<MemoryRouter><VisitReports month="2026-12" lang="ru" /></MemoryRouter>);
      fireEvent.change(screen.getByLabelText("Сотрудник"), { target: { value: "13" } });
      expect(screen.queryByText("Точка 2")).toBeNull();
      month(report(3, 14, "Собир"));
      view.rerender(<MemoryRouter><VisitReports month="2026-11" lang="ru" /></MemoryRouter>);
      expect(screen.getByText("Точка 3")).toBeTruthy();
      expect((screen.getByLabelText("Сотрудник") as HTMLSelectElement).value).toBe("0");
    });

    it("отчёт не открылся из-за связи — «Повторить», а не «Отчёт не найден»", () => {
      month(report(1, 13, "Мадина"));
      state.queries["merchandiser.getReportById"] = failed;
      show(<VisitReports month="2026-12" lang="ru" />);
      fireEvent.click(screen.getByText("Точка 1"));
      expect(document.body.textContent).toContain("Нет связи с сервером");
      expect(document.body.textContent).not.toContain("Отчёт не найден");
      press("Повторить");
      expect(state.refetched).toEqual(["merchandiser.getReportById"]);
    });
  });
});

describe("день на рабочем месте сотрудника", () => {
  it("мерчендайзер жмёт «Готово» — открывается отчёт, а визит без него не закрывается", () => {
    state.role = "merchandiser";
    state.queries["agent.getPlans"] = { data: [visit(5, "Хумо Маркет")] };
    show(<AgentDashboard />);
    press("Готово");
    expect(state.sent).toEqual([]);
    expect(screen.getByTestId("where").textContent).toBe("/agent/visit/5?shopId=5&shopName=%D0%A5%D1%83%D0%BC%D0%BE%20%D0%9C%D0%B0%D1%80%D0%BA%D0%B5%D1%82");
  });

  for (const [where, screenOf, phone] of [["«Мой день»", AgentDashboard, false], ["«План»", AgentPlans, false], ["«План» на телефоне", AgentPlans, true]] as const) {
    it(`${where}: пропуск можно вернуть, отказ сервера виден, норма пересчитана`, () => {
      state.role = "agent"; state.phone = phone;
      state.queries["agent.getPlans"] = { data: [visit(5, "Хумо Маркет", { status: "skipped" })] };
      const Screen = screenOf;
      show(<Screen />);
      press(/^Вернуть/);
      expect(state.sent).toEqual([["agent.updatePlanStatus", { planId: 5, status: "planned" }]]);
      expect(state.invalidated).toEqual(expect.arrayContaining(["agent.getPlans", "salesTarget.myQuota"]));
      state.refusals["agent.updatePlanStatus"] = "План не найден";
      press(/^Вернуть/);
      expect(state.said).toHaveLength(1);
      expect(state.said[0]).toMatch(/^отказ: .*План не найден$/);
    });
  }

  it("снимок полки ужат; тот же файл после «Убрать» выбирается снова", async () => {
    state.role = "merchandiser";
    const { container } = show(<Routes><Route path="/agent/visit/:planId" element={<MerchandiserVisit />} /></Routes>, "/agent/visit/5?shopId=5&shopName=X");
    const field = container.querySelector('input[type="file"]') as HTMLInputElement;
    // Браузер промолчит о повторном выборе того же файла, пока поле не очищено.
    const cleared: string[] = [];
    Object.defineProperty(field, "value", { configurable: true, get: () => "C:\\fakepath\\полка.jpg", set: v => { cleared.push(v); } });
    const add = async (name: string) => {
      fireEvent.change(field, { target: { files: [new File(["x"], name)] } });
      await waitFor(() => expect([...container.querySelectorAll("img")].map(i => i.getAttribute("src"))).toContain(`data:image/jpeg;base64,${name}`));
    };
    await add("полка.jpg");
    expect(cleared).toEqual([""]);
    press("Удалить снимок 1");
    expect(container.querySelector("img")).toBeNull();
    await add("полка.jpg");
  });
});

describe("карта слежения", () => {
  const map = () => {
    state.queries["agent.getLocations"] = { data: [{ agentId: 10, agentName: "Ахмад", lat: "41.31", lng: "69.24", at: new Date(), batteryLevel: 50, accuracy: "10" }], dataUpdatedAt: Date.now() };
    state.queries["agent.listAgents"] = { data: [{ id: 10, name: "Ахмад" }, { id: 11, name: "Бобур" }] };
  };
  const open = (name: string) => fireEvent.click(screen.getByText(name));

  it("планы дня не загрузились — это не «плана на день нет»", () => {
    map();
    state.queries["agent.getPlans"] = failed;
    state.queries["salesTarget.summary"] = failed;
    show(<SupervisorTracking />);
    open("Ахмад");
    expect(document.body.textContent).toContain("Визиты дня не загрузились");
    expect(document.body.textContent).not.toMatch(/плана на день нет|план не задан/);
    press("Повторить");
    expect(state.refetched).toEqual(expect.arrayContaining(["agent.getPlans", "salesTarget.summary"]));
  });

  it("у кого геолокация выключена, день открывается тоже; норма видна и без плана на сегодня", () => {
    map();
    state.queries["agent.getPlans"] = { data: [visit(1, "Барака", { agentId: 11, agentName: "Бобур", status: "visited" }), visit(2, "Нур", { agentId: 11, agentName: "Бобур" })] };
    state.queries["salesTarget.summary"] = { data: [{ userId: 10, revenueCompletion: 64 }] };
    show(<SupervisorTracking />);
    expect(document.body.textContent).toMatch(/без плана\s*64%/);
    open("Бобур");
    expect(document.body.textContent).toContain("из 2 точек");
  });
});
