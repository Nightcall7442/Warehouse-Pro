// @vitest-environment jsdom
/**
 * «Excel» на странице «Магазины».
 *
 * Кнопка уносила всю сеть, что бы ни было выбрано на экране; территория стояла
 * отдельной строкой, между группами — пустая, долг — текстом; отказ сервера не
 * говорил ничего.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";

const h = vi.hoisted(() => ({ list: vi.fn(), exportToExcel: vi.fn(), said: [] as string[] }));

vi.mock("@/providers/trpc", () => {
  const data: Record<string, unknown> = {
    "agent.listAgents": [{ id: 7, name: "Азиз" }],
    "territory.list": [{ id: 3, name: "Чиланзар" }],
    "shop.list": { data: [], total: 0 },
  };
  const deep = (path: string[]): unknown => new Proxy(() => {}, {
    get: (_t, k) => (typeof k === "symbol" || k === "then" ? undefined : deep([...path, k])),
    apply: (_t, _this, args: unknown[]) => {
      const last = path.at(-1);
      if (last === "useUtils") return deep(["utils"]);
      if (path.join(".") === "utils.client.shop.list.query") return h.list(args[0]);
      if (last === "useMutation") return { mutate: () => {}, mutateAsync: async () => {}, isPending: false };
      if (last === "useQuery") return { data: data[path.slice(0, -1).join(".")], isLoading: false, isError: false, isLoadingError: false, isPlaceholderData: false, refetch: () => {} };
      return Promise.resolve();
    },
  });
  return { trpc: deep([]) };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "ceo", tenantId: 1 } }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {}, ORDER_AFFECTED_ROUTERS: [] }));
vi.mock("@/lib/toast", () => ({ notify: { info: (m: string) => h.said.push(m), error: (m: string) => h.said.push(m), success: () => {} } }));
vi.mock("@/lib/excel", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/excel")>(), exportToExcel: h.exportToExcel }));

import { LangProvider } from "@/i18n";
import Shops from "@/pages/Shops";

const show = (url: string) => render(<MemoryRouter initialEntries={[url]}><LangProvider><Shops /></LangProvider></MemoryRouter> as ReactNode);
const press = () => act(async () => { fireEvent.click(screen.getByRole("button", { name: /Excel/ })); });
const shop = (id: number, name: string, territoryName: string | null, debt = "0.00") => ({ id, name, territoryName, debt, status: "active" });
type Args = [Array<Record<string, unknown>>, string, string, string];

beforeEach(() => { h.list.mockReset(); h.exportToExcel.mockReset(); h.said.length = 0; localStorage.clear(); });
afterEach(cleanup);

describe("магазины в Excel", () => {
  it("уходит то, что выбрано на экране, и файл говорит, что в нём", async () => {
    h.list.mockResolvedValue({ data: [shop(1, "Барака", "Чиланзар", "1500.50")], total: 1 });
    show("/shops?search=Бар&debtors=1&agent=7&territory=3");
    await press();
    expect(h.list.mock.calls[0][0]).toMatchObject({ search: "Бар", onlyDebtors: true, agentId: 7, territoryId: 3, archived: "hide", page: 1 });
    const [rows, name, , title] = h.exportToExcel.mock.calls[0] as Args;
    expect(rows).toEqual([expect.objectContaining({ Территория: "Чиланзар", Название: "Барака", Долг: 1500.5 })]);
    expect(name).toBe("shops-filtered");
    expect(title).toBe("Магазины: «Бар», Чиланзар, Азиз, только с долгом (1)");
  });

  it("без фильтров — вся сеть, страницами, пока не кончится", async () => {
    h.list.mockResolvedValueOnce({ data: [shop(1, "Б", null), shop(2, "А", null)], total: 3 }).mockResolvedValueOnce({ data: [shop(3, "Я", "Алмазар")], total: 3 });
    show("/shops");
    await press();
    expect(h.list.mock.calls.map(c => (c[0] as { page: number }).page)).toEqual([1, 2]);
    const [rows, name, , title] = h.exportToExcel.mock.calls[0] as Args;
    expect(rows.map(r => r["Название"]), "без территории — в конце").toEqual(["Я", "А", "Б"]);
    expect([name, title]).toEqual(["shops-all", "Все магазины (3)"]);
  });

  it("сервер отказал — сказано словами, файла нет", async () => {
    h.list.mockRejectedValue(new Error("Сервер занят, повторите"));
    show("/shops");
    await press();
    expect(h.said).toHaveLength(1);
    expect(h.exportToExcel).not.toHaveBeenCalled();
  });
});
