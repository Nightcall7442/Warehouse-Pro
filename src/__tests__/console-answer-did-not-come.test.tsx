// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import type { ReactNode } from "react";

/**
 * Консоль платформы, когда ответ не пришёл.
 *
 * Отказ сети читался новостью: у «Резервной копии» — «последняя удачная: не
 * было», у карточки — «Организация не найдена. Её могли удалить», в журнале —
 * «Журнал пуст», на обзоре — «Поступило 0 сум». По этим словам решают, цела ли
 * база и заплатил ли клиент.
 */
const h = vi.hoisted(() => {
  const state = { data: {} as Record<string, unknown>, down: new Set<string>(), code: undefined as string | undefined, again: [] as string[] };
  const make = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k: string | symbol) => {
      if (typeof k === "symbol") return undefined;
      const key = path.join(".");
      if (k === "useQuery") return () => {
        const down = state.down.has(key);
        return {
          data: down ? undefined : state.data[key], isLoading: false, isError: down, isLoadingError: down,
          error: down ? Object.assign(new Error("Failed to fetch"), { data: state.code ? { code: state.code } : undefined }) : null,
          refetch: () => { state.again.push(key); return Promise.resolve({}); },
        };
      };
      if (k === "useMutation") return () => ({ mutate: () => {}, isPending: false });
      if (k === "useUtils") return () => make(["utils"]);
      return make([...path, k]);
    },
  });
  return { state, trpc: make([]) };
});
vi.mock("@/providers/trpc", () => ({ trpc: h.trpc }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "superadmin", name: "Владелец" } }), hadSession: () => true }));
vi.mock("@/components/superadmin/BackupSection", () => ({ BackupSection: () => null }));
vi.mock("@/components/superadmin/SandboxSection", () => ({ SandboxSection: () => null }));
vi.mock("@/components/monitoring/PerformanceCharts", () => ({ PerformanceCharts: () => null }));

import Announcements from "@/pages/superadmin/Announcements";
import Journal from "@/pages/superadmin/Journal";
import OrgCard from "@/pages/superadmin/OrgCard";
import Orgs from "@/pages/superadmin/Orgs";
import Overview from "@/pages/superadmin/Overview";
import Sandboxes from "@/pages/superadmin/Sandboxes";
import System from "@/pages/superadmin/System";
import { LeadInbox } from "@/components/superadmin/LeadInbox";
import { SupportInbox } from "@/components/superadmin/SupportInbox";
import { PaymentsList } from "@/components/superadmin/console/Payments";
import { ErrorDetailModal } from "@/components/monitoring/ErrorDetailModal";
import { ObservabilityPanel } from "@/components/monitoring/ObservabilityPanel";
import { RawErrorLog } from "@/components/monitoring/RawErrorLog";
import { OrgSearchPalette } from "@/components/superadmin/console/OrgSearch";
import { openOrgSearch } from "@/components/superadmin/console/org-search-events";

const show = (at: string, path: string, page: ReactNode) => render(<MemoryRouter initialEntries={[at]}><Routes><Route path={path} element={page} /></Routes></MemoryRouter>);
const said = () => document.body.textContent!.replace(/\s/g, " ");
/** Сказано, что ответа нет, и «Повторить» спрашивает именно то, что не пришло. */
const retries = (key: string) => {
  expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  fireEvent.click(screen.getAllByText("Повторить")[0]);
  expect(h.state.again).toEqual([key]);
};

beforeEach(() => {
  Object.assign(h.state, { data: {}, down: new Set<string>(), code: undefined, again: [] });
  h.state.data["tenant.ownerPanel"] = {
    paying: { count: 3, mrr: 1_000, list: [] }, activeLast7: 2, clients: 4, silent: [], renewals: [], funnel: { stages: [], trials: [] },
  };
});
afterEach(cleanup);

describe("ответ не пришёл — так и сказано", () => {
  it("список организаций", () => {
    h.state.down.add("tenant.list");
    show("/super-admin/orgs", "/super-admin/orgs", <Orgs />);
    expect(said()).not.toContain("В этом фильтре пусто");
    expect(said()).not.toContain("Загрузка…");
    retries("tenant.list");
  });

  it("карточка: «могли удалить» — только когда сервер так ответил", () => {
    h.state.down.add("tenant.getDetail");
    const view = show("/super-admin/orgs/5", "/super-admin/orgs/:id", <OrgCard />);
    expect(said()).not.toContain("не найдена");
    retries("tenant.getDetail");
    view.unmount();
    h.state.code = "NOT_FOUND";
    show("/super-admin/orgs/5", "/super-admin/orgs/:id", <OrgCard />);
    expect(said()).toContain("Организация не найдена");
  });

  it("резервная копия: «не было» — только по ответу", () => {
    const early = show("/super-admin/system?tab=backup", "/super-admin/system", <System />);
    expect(said(), "ответ ещё в пути").not.toContain("не было");
    early.unmount();
    h.state.down.add("system.jobs");
    const view = show("/super-admin/system?tab=backup", "/super-admin/system", <System />);
    expect(said()).not.toContain("не было");
    retries("system.jobs");
    view.unmount();
    h.state.down.clear();
    h.state.data["system.jobs"] = { jobs: [] };
    show("/super-admin/system?tab=backup", "/super-admin/system", <System />);
    expect(said()).toContain("не было");
  });

  it("фоновые задачи и состояние сервера", () => {
    h.state.down.add("system.jobs").add("system.status");
    const view = show("/super-admin/system?tab=jobs", "/super-admin/system", <System />);
    expect(said()).not.toContain("Задач нет");
    retries("system.jobs");
    view.unmount();
    h.state.again = [];
    show("/super-admin/system", "/super-admin/system", <System />);
    expect(said()).not.toContain("0 мс");
    retries("system.status");
  });

  it("журнал и песочницы", () => {
    h.state.down.add("platform.journal").add("tenant.list");
    const view = show("/super-admin/journal", "/super-admin/journal", <Journal />);
    expect(said()).not.toContain("Журнал пуст");
    retries("platform.journal");
    view.unmount();
    h.state.again = [];
    show("/super-admin/sandboxes", "/super-admin/sandboxes", <Sandboxes />);
    expect(said()).not.toContain("Песочниц пока нет");
    retries("tenant.list");
  });

  it.each([
    ["заявки", "lead.list", "Неразобранных заявок нет", <LeadInbox />],
    ["обращения", "support.inbox", "Пока никто не писал", <SupportInbox />],
    ["объявления", "platform.announcements", "Объявлений ещё не было", <Announcements />],
    ["оплаты", "platform.payments", "Оплат пока нет", <PaymentsList tenantId={5} />],
    ["ошибка", "system.errorDetail", "Ошибка не найдена", <ErrorDetailModal errorId="e1" onClose={() => {}} />],
  ])("%s: «нет» — только по ответу", (_name, key, none, page) => {
    h.state.down.add(key);
    const view = show("/x", "/x", page);
    expect(said()).not.toContain(none);
    retries(key);
    view.unmount();
    h.state.down.clear();
    show("/x", "/x", page);
    expect(said(), "ответ пришёл пустым").toContain(none);
  });

  it("переписка не пришла — не пустое окно", () => {
    h.state.data["support.inbox"] = [{ tenantId: 5, userId: 7, userName: "Азиз", tenantName: "Фирма", plan: "trial", userRole: "ceo", unread: 0, lastAt: "2026-12-26T10:00:00Z", lastMessage: "Алло", lastFromPlatform: false, closedAt: null }];
    h.state.down.add("support.threadOf");
    show("/x?thread=5-7", "/x", <SupportInbox />);
    expect(screen.getByTestId("support-thread").textContent).toContain("Нет связи с сервером");
    retries("support.threadOf");
  });

  it("сырой журнал и приборы", () => {
    h.state.down.add("system.errors").add("system.observability");
    const view = show("/x", "/x", <RawErrorLog onSelectError={() => {}} />);
    const box = document.querySelector("details")!;
    box.open = true;
    fireEvent(box, new Event("toggle"));
    expect(said()).not.toContain("Ошибок нет");
    retries("system.errors");
    view.unmount();
    h.state.again = [];
    show("/x", "/x", <ObservabilityPanel />);
    expect(said()).not.toContain("Ничего не горит");
    retries("system.observability");
  });

  it("поиск организации: «ничего не найдено» — не про связь", async () => {
    h.state.down.add("tenant.list");
    show("/super-admin", "/super-admin", <OrgSearchPalette />);
    openOrgSearch();
    await waitFor(() => screen.getByTestId("org-search"));
    expect(screen.queryByTestId("org-search-empty")).toBeNull();
    retries("tenant.list");
  });
});

describe("обзор: число, которого не знаем, — прочерк, а не ноль", () => {
  it("оплаты и список организаций", () => {
    h.state.down.add("platform.paymentsSummary").add("tenant.list");
    show("/super-admin", "/super-admin", <Overview />);
    const tile = (id: string) => screen.getByTestId(id).querySelector(".stat-value")!.textContent;
    expect(tile("tile-mrr-payments")).toBe("—");
    expect(tile("tile-received")).toBe("—");
    expect(tile("tile-trials")).toBe("—");
    // Свои числа панели при этом на месте.
    expect(tile("tile-paying")).toBe("3");
    expect(said()).not.toContain("Организаций пока нет");
    retries("tenant.list");
  });
});
