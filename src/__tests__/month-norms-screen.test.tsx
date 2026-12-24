// @vitest-environment jsdom
/**
 * «Планы визитов» → «Нормы» и карточка «План месяца» у агента.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Нормы не загрузились — стояла пустая таблица. Поправили в ней одно
 *     число, и на сервер ушли нули поверх пятидесяти миллионов.
 *   · Стёртая норма не уходила вовсе: «Нормы сохранены», а она на месте.
 *   · «5.000.000» читалось как ноль.
 *   · На декабрь норму не завели — «нормы нет», хотя действует ноябрьская.
 *   · Норма только по выручке, выполнена — «50 %»: заказы и визиты без цели
 *     шли в счёт нулями.
 *
 * Нарочная поломка: сними failure в MonthNorms; шли все поля вместо изменённых;
 * верни overall = 0.5/0.3/0.2 в PhonePlan.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

const state = vi.hoisted(() => ({ queries: {} as Record<string, any>, sent: [] as any[], refetched: [] as string[] }));
vi.mock("@/providers/trpc", () => {
  const node = (path: string[]): any => new Proxy(() => {}, {
    get: (_t, k: string) => {
      const name = path.join(".");
      if (k === "useUtils") return () => node([]);
      if (k === "invalidate") return async () => {};
      if (k === "useQuery") return () => ({ data: undefined, error: null, isLoading: false, isFetching: false, refetch: async () => { state.refetched.push(name); return {}; }, ...state.queries[name] });
      if (k === "useMutation") return () => ({ isPending: false, mutate: (v: any) => { state.sent.push(v); } });
      return node([...path, k]);
    },
  });
  return { trpc: node([]) };
});
vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }), useTranslate: () => (ru: string) => ru }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "agent" } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => `${v} сум` }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("@/lib/toast", () => ({ notify: toast }));

const { MonthNorms } = await import("@/components/plans/MonthNorms");
const { QuotaCard } = await import("@/components/phone/PhonePlan");

const TEAM = { data: { rows: [{ agentId: 10, agentName: "Ахмад", planned: 80 }, { agentId: 11, agentName: "Сардор", planned: 60 }] } };
const norm = (userId: number, over = {}) => ({
  id: userId, userId, since: "2026-12-01", targetAmount: "50000000.00", orderCountTarget: 100, visitTarget: "90.00",
  actualAmount: "12000000.00", actualOrderCount: 30, actualVisitPct: "70.00", ...over,
});
const open = (norms: any) => {
  state.queries = { "schedule.monthOverview": TEAM, "salesTarget.summary": norms };
  render(<MonthNorms month="2026-12" lang="ru" />);
};
const row = (name: string) => screen.getByText(name).closest("tr")!;
const field = (name: string, i: number) => row(name).querySelectorAll("input")[i];
const type = (name: string, i: number, value: string) => fireEvent.change(field(name, i), { target: { value } });
const saveButton = () => screen.getByText("Сохранить нормы").closest("button")!;
const save = () => fireEvent.click(saveButton());

beforeEach(() => { state.sent = []; state.refetched = []; Object.values(toast).forEach(f => f.mockReset()); });
afterEach(cleanup);

describe("«Нормы»", () => {
  it("не загрузились — вместо пустых полей отказ с «Повторить»", () => {
    open({ error: { message: "Failed to fetch" } });
    expect(document.querySelectorAll("input")).toHaveLength(0);
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByText("Повторить"));
    expect(state.refetched).toEqual(["salesTarget.summary", "schedule.monthOverview"]);
  });

  it("поправили одно число — ушло одно число одного человека", () => {
    open({ data: [norm(10), norm(11)] });
    type("Ахмад", 1, "120");
    save();
    expect(state.sent).toEqual([{ periodStart: "2026-12-01", periodEnd: "2026-12-31", targets: [{ userId: 10, orderCountTarget: 120 }] }]);
  });

  it("стёрли — на сервер ушло «нормы больше нет»", () => {
    open({ data: [norm(10), norm(11)] });
    [0, 1, 2].forEach(i => type("Ахмад", i, ""));
    save();
    expect(state.sent[0].targets).toEqual([{ userId: 10, targetAmount: 0, orderCountTarget: null, visitTarget: null }]);
  });

  it("поменяли и вернули как было — сохранять нечего", () => {
    open({ data: [norm(10)] });
    type("Ахмад", 0, "1"); type("Ахмад", 0, "50 000 000");
    save();
    expect(state.sent).toEqual([]);
    expect(toast.info).toHaveBeenCalled();
  });

  it("«5.000.000» — пять миллионов; буквы — отказ, а не ноль", () => {
    open({ data: [norm(10)] });
    type("Ахмад", 0, "5.000.000");
    save();
    expect(state.sent[0].targets).toEqual([{ userId: 10, targetAmount: 5_000_000 }]);
    type("Ахмад", 0, "5 млн");
    save();
    expect(state.sent).toHaveLength(1);
    expect(toast.error).toHaveBeenCalledWith("Проверьте числа: Ахмад");
  });

  it("на декабрь не завели — видна ноябрьская; правка заводит декабрьскую целиком", () => {
    open({ data: [norm(10, { since: "2026-11-01" })] });
    expect(row("Ахмад").textContent).toContain("действует норма за ноябрь 2026");
    expect((field("Ахмад", 0) as HTMLInputElement).value.replace(/\s/g, "")).toBe("50000000");
    expect(row("Сардор").textContent).toContain("нормы нет");
    type("Ахмад", 0, "60000000");
    save();
    expect(state.sent[0].targets).toEqual([{ userId: 10, targetAmount: 60_000_000, orderCountTarget: 100, visitTarget: 90 }]);
  });
});

describe("«План месяца» у агента", () => {
  const part = (target: number, actual: number, pct: number) => ({ target, actual, pct });

  it("норма только по выручке и закрыта — 100 %, а заказов и визитов в карточке нет", () => {
    state.queries = { "salesTarget.myQuota": { data: { revenue: part(30_000_000, 30_000_000, 100), orders: part(0, 12, 0), visits: part(0, 70, 0) } } };
    const { container } = render(<QuotaCard />);
    expect(container.textContent).toContain("100%");
    expect(container.textContent).not.toContain("50%");
    expect(screen.queryByText("Заказы")).toBeNull();
  });
});
