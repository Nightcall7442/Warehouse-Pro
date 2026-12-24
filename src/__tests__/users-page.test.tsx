// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { LangProvider } from "@/i18n";

/**
 * «Пользователи».
 *
 * Отбор лежал в useState: поиск по программе не мог открыть найденного
 * человека, F5 и «Назад» сбрасывали набранное. Отказ сервера на новый запрос
 * убирал страницу целиком — вместе с полем, в котором запрос исправляют.
 * Выгрузка при отказе говорила «выгружать нечего».
 */
const h = vi.hoisted(() => ({
  asked: [] as Array<{ page: number; pageSize: number; search?: string; role?: string }>,
  answer: {} as Record<string, unknown>,
  refetched: 0,
  exportAnswer: {} as { data?: unknown; error?: unknown },
  exported: [] as unknown[],
  errors: [] as string[],
}));
vi.mock("@/providers/trpc", () => ({
  trpc: {
    useUtils: () => ({ user: { list: { invalidate: () => {} } } }),
    user: {
      list: {
        useQuery: (input: { page: number; pageSize: number }, o: { enabled?: boolean }) => {
          if (o.enabled === false) return { isFetching: false, refetch: async () => h.exportAnswer };
          h.asked.push(input);
          return { isLoading: false, isLoadingError: false, refetch: () => { h.refetched += 1; }, ...h.answer };
        },
      },
      update: { useMutation: () => ({ mutate: () => {} }) },
      deactivate: { useMutation: () => ({ mutate: () => {} }) },
    },
  },
}));
vi.mock("@/lib/toast", () => ({ notify: { error: (m: string) => h.errors.push(m), success: () => {} } }));
vi.mock("@/lib/excel", () => ({ exportToExcel: async (rows: unknown) => { h.exported.push(rows); }, formatUsersForExport: (rows: unknown) => rows }));
vi.mock("@/components/users/PendingInvites", () => ({ PendingInvites: () => null }));
vi.mock("@/components/users/InviteForm", () => ({ InviteForm: () => null }));
vi.mock("@/components/users/AgentTerritoriesSection", () => ({ AgentTerritoriesSection: () => null }));

const { default: Users } = await import("@/pages/Users");

const PERSON = { id: 9, name: "Дилноза Юсупова", email: "sardor.toshmatov@example.uz", phone: "+998915556677", role: "agent", status: "active", lastSignInAt: null };
const LIST = { data: { data: [PERSON], total: 134, active: 129 } };
beforeEach(() => { h.asked = []; h.answer = LIST; h.refetched = 0; h.exportAnswer = {}; h.exported = []; h.errors = []; });
afterEach(cleanup);

function Where() { const at = useLocation(); return <output data-testid="where">{decodeURIComponent(at.search)}</output>; }
const show = (at = "/users") => render(<LangProvider><MemoryRouter initialEntries={[at]}><Where /><Users /></MemoryRouter></LangProvider>);
const field = () => screen.getByLabelText("Поиск пользователей") as HTMLInputElement;
const last = () => h.asked[h.asked.length - 1];

describe("отбор живёт в адресе", () => {
  it("найденный через Ctrl+K человек открывается сразу", () => {
    show(`/users?search=${encodeURIComponent("Дилноза Юсупова")}`);
    expect(field().value).toBe("Дилноза Юсупова");
    expect(last()).toMatchObject({ page: 1, search: "Дилноза Юсупова" });
  });
  it("набранное и страница пишутся в адрес; новый поиск — с первой страницы", () => {
    show("/users?page=3&role=agent");
    expect(last()).toMatchObject({ page: 3, role: "agent" });
    fireEvent.change(field(), { target: { value: "Сардор" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(screen.getByTestId("where").textContent).toBe("?role=agent&search=Сардор");
    expect(last()).toMatchObject({ page: 1, role: "agent", search: "Сардор" });
  });
  it("чужое слово в адресе должностью не считается", () => {
    show("/users?role=cat");
    expect(last().role).toBeUndefined();
  });
});

describe("страница не врёт", () => {
  it("список не загрузился — поле поиска на месте, числа не нули, «Повторить» спрашивает снова", () => {
    h.answer = { data: undefined, isLoadingError: true };
    show("/users?search=ъъъ");
    expect(field().value, "вместе со списком пропало поле, в котором запрос исправляют").toBe("ъъъ");
    expect(screen.getByRole("alert").textContent).toContain("не загрузился");
    expect(screen.queryByText("0"), "отказ выдан за «0 сотрудников»").toBeNull();
    expect(screen.queryByTestId("users-empty")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.refetched).toBe(1);
  });
  it("никого не нашлось — отбор снимается одной кнопкой", () => {
    h.answer = { data: { data: [], total: 0, active: 0 } };
    show("/users?search=ъъъ&role=agent&page=2");
    fireEvent.click(screen.getByRole("button", { name: "Показать всех" }));
    expect(screen.getByTestId("where").textContent).toBe("");
  });
  it("без отбора снимать нечего", () => {
    h.answer = { data: { data: [], total: 0, active: 0 } };
    show();
    expect(screen.getByTestId("users-empty")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Показать всех" })).toBeNull();
  });
  it("выгрузка не удалась — сказано об этом, а не «выгружать нечего»", async () => {
    h.exportAnswer = { error: Object.assign(new Error("Сервер занят"), { data: { code: "SERVICE_UNAVAILABLE" } }) };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.exported).toEqual([]);
  });
  it("выгрузка удалась — уходит весь отбор", async () => {
    h.exportAnswer = { data: { data: [PERSON] } };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(h.exported).toEqual([[PERSON]]));
    expect(h.errors).toEqual([]);
  });
});
