// @vitest-environment jsdom
/**
 * «Отчёты» → «Долги»: каждая роль видит то, что сервер ей отдаст.
 *
 * Должников (shop.receivablesAging) сервер отдаёт директору, оператору и
 * супервайзеру, журнал задолженности (shop.debtJournal) — только директору и
 * супервайзеру. Экран рисовал обе части всем: оператор и мерчендайзер видели
 * «не загрузилось», и «Повторить» повторял отказ.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router";

const h = vi.hoisted(() => ({ role: "ceo" }));

vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }), useTranslate: () => (ru: string) => ru }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: h.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => String(v) }) }));
vi.mock("@/providers/trpc", () => {
  const deep = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k) => (typeof k === "symbol" || k === "then" ? undefined : deep([...path, k])),
    apply: () => ((path.at(-1) ?? "").startsWith("use")
      ? { data: undefined, isLoading: false, isFetching: false, isError: false, isLoadingError: false, error: null, refetch: async () => ({}) }
      : deep(path)),
  });
  return { trpc: deep([]) };
});
vi.mock("@/components/reports/OverviewTab", () => ({ OverviewTab: () => <p>обзор</p> }));
vi.mock("@/components/debts/DebtorsPanel", () => ({ DebtorsPanel: () => <p>должники</p> }));
vi.mock("@/components/debts/DebtJournalPanel", () => ({ DebtJournalPanel: () => <p>журнал</p> }));

const { default: Reports } = await import("@/pages/Reports");

afterEach(cleanup);
const open = (role: string) => {
  h.role = role;
  render(<MemoryRouter initialEntries={["/reports?tab=debts"]}><Reports /></MemoryRouter>);
  return { tab: !!screen.queryByRole("tab", { name: "Долги" }), debtors: !!screen.queryByText("должники"), journal: !!screen.queryByText("журнал"), overview: !!screen.queryByText("обзор") };
};

describe("долги в отчётах — по роли", () => {
  it("директор и супервайзер видят должников и журнал", () => {
    for (const role of ["ceo", "supervisor"]) {
      expect(open(role), role).toEqual({ tab: true, debtors: true, journal: true, overview: false });
      cleanup();
    }
  });

  it("оператор — должников без журнала", () => {
    expect(open("operator")).toEqual({ tab: true, debtors: true, journal: false, overview: false });
  });

  it("мерчендайзеру вкладки нет, и ссылка на неё открывает «Обзор»", () => {
    expect(open("merchandiser")).toEqual({ tab: false, debtors: false, journal: false, overview: true });
  });
});
