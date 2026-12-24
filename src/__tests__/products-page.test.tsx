// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { LangProvider } from "@/i18n";

/**
 * «Товары».
 *
 * Карточка товара возвращала сюда с поиском и категорией в адресе, а страница
 * читала из него только номер: «Назад» открывал третью страницу всего каталога.
 * Отказ сервера убирал страницу вместе с полем поиска, пустой список был пустым
 * экраном, пока грузилось — стояли нули. «Выбрать все» выбрасывало отмеченное на
 * других страницах, а «Удалить» под новым отбором — удаляло то, чего не видно.
 */
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  role: "ceo", can: true,
  asked: [] as Array<{ page: number; pageSize: number; search?: string; category?: string; includeAll?: boolean }>,
  list: {} as Record<string, unknown>, refetched: 0,
  all: {} as { data?: { data: unknown[] }; error?: unknown },
  sent: {} as Record<string, unknown[]>, done: {} as Record<string, (r: unknown, v: unknown) => void>, stale: [] as string[],
  said: [] as string[], errors: [] as string[], exported: [] as unknown[],
  question: undefined as undefined | { title: string; message: string }, agree: true,
}));
vi.mock("@/providers/trpc", () => {
  const write = (name: string) => ({ useMutation: (o: { onSuccess: (r: unknown, v: unknown) => void }) => {
    h.done[name] = o.onSuccess;
    return { isPending: false, mutate: (v: unknown) => { (h.sent[name] ??= []).push(v); } };
  } });
  return { trpc: {
    useUtils: () => ({ product: { invalidate: () => { h.stale.push("product"); } }, warehouse: { invalidate: () => { h.stale.push("warehouse"); } } }),
    product: {
      list: { useQuery: (input: never, o: { enabled?: boolean }) => {
        if (o.enabled === false) return { isFetching: false, refetch: async () => h.all };
        h.asked.push(input);
        return { isLoading: false, isLoadingError: false, isPlaceholderData: false, error: null, refetch: () => { h.refetched += 1; }, ...h.list };
      } },
      categories: { useQuery: () => ({ data: ["Напитки", "Снеки"], isLoading: false }) },
      create: write("create"), delete: write("delete"), bulkDelete: write("bulkDelete"), uploadPhoto: write("uploadPhoto"),
    },
  } };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: h.role } }) }));
vi.mock("@/hooks/useCan", () => ({ useCan: () => () => h.can }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => String(Number(v)) }) }));
vi.mock("@/lib/toast", () => ({ notify: { error: (m: string) => h.errors.push(m), success: (m: string) => h.said.push(m) } }));
vi.mock("@/lib/excel", () => ({ exportToExcel: async (rows: unknown) => { h.exported.push(rows); }, formatProductsForExport: (rows: unknown) => rows }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => ({ dialog: null, confirm: async (q: never) => { h.question = q; return h.agree; } }) }));
vi.mock("@/components/ExcelImport", () => ({ ExcelImport: () => <div data-testid="import" /> }));
vi.mock("@/components/products/CategoryManager", () => ({ CategoryManager: ({ onChanged }: { onChanged: (from: string, to: string | null) => void }) => (
  <div data-testid="manager">
    <button onClick={() => onChanged("Напитки", "Соки")}>переименовать</button>
    <button onClick={() => onChanged("Снеки", null)}>убрать чужую</button>
  </div>
) }));

const { default: Products } = await import("@/pages/Products");

const row = (id: number, name: string, over: Row = {}): Row => ({ id, code: `A-${id}`, name, category: "Напитки", unit: "pcs", unitPrice: "12000.00", costPrice: "9000.00", available: "40.000", reorderPoint: "5.000", ...over });
const THREE = [row(1, "Сок яблочный"), row(2, "Сок вишнёвый"), row(3, "Морс")];
const answer = (data: Row[], total = data.length) => ({ data: { data, total, lowStock: 0 } });
beforeEach(() => {
  h.role = "ceo"; h.can = true; h.asked = []; h.list = answer(THREE); h.refetched = 0; h.all = {}; h.sent = {}; h.stale = []; h.said = []; h.errors = []; h.exported = []; h.question = undefined; h.agree = true;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

function Where() { const at = useLocation(); return <output data-testid="where">{at.pathname + decodeURIComponent(at.search)}</output>; }
const page = (at: string) => <LangProvider><MemoryRouter initialEntries={[at]}><Where /><Products /></MemoryRouter></LangProvider>;
const show = (at = "/products") => render(page(at));
const where = () => screen.getByTestId("where").textContent;
const field = () => screen.getByLabelText("Поиск товаров") as HTMLInputElement;
const search = (text: string) => { fireEvent.change(field(), { target: { value: text } }); fireEvent.keyDown(field(), { key: "Enter" }); };
const last = () => h.asked[h.asked.length - 1];
const pick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name: `Выбрать: ${name}` }));
const ticked = () => screen.getAllByRole("checkbox", { name: /^Выбрать: / }).filter(b => b.getAttribute("aria-checked") === "true").length;

describe("отбор живёт в адресе", () => {
  it("«Назад» из карточки возвращает тот же поиск, категорию и страницу", () => {
    h.list = answer(THREE, 90);
    show(`/products?page=2&search=${encodeURIComponent("сок")}&category=${encodeURIComponent("Напитки")}`);
    expect(field().value).toBe("сок");
    expect(last()).toMatchObject({ page: 2, search: "сок", category: "Напитки" });
    fireEvent.click(screen.getAllByTestId("product-row")[0]);
    expect(where()).toBe("/products/1?fromPage=2&search=сок&category=Напитки");
  });
  it("новый поиск — с первой страницы", () => {
    h.list = answer(THREE, 90);
    show("/products?page=3");
    search("морс");
    expect(where()).toBe("/products?search=морс");
    expect(last()).toMatchObject({ page: 1, search: "морс" });
  });
  it("страницы, на которой стояли, больше нет — открывается последняя", async () => {
    h.list = answer([], 50);
    show("/products?page=3");
    await waitFor(() => expect(where()).toBe("/products?page=2"));
  });
  it("ответа на новый отбор ещё нет — со страницы не уводит", () => {
    h.list = { ...answer([], 50), isPlaceholderData: true };
    show("/products?page=3");
    expect(where()).toBe("/products?page=3");
  });
  it("переименовали категорию, по которой отобрано, — отбор идёт за ней; чужую — остаётся", () => {
    show(`/products?category=${encodeURIComponent("Напитки")}`);
    fireEvent.click(screen.getByRole("button", { name: "Категории" }));
    fireEvent.click(screen.getByText("убрать чужую"));
    expect(where()).toBe("/products?category=Напитки");
    fireEvent.click(screen.getByText("переименовать"));
    expect(where()).toBe("/products?category=Соки");
    // Списка новых имён ещё нет — а в отборе уже видно, что выбрано.
    expect(screen.getByRole("combobox", { name: "Категория" }).textContent).toContain("Соки");
  });
});

describe("пусто, отказ, загрузка", () => {
  it("отказ — на месте списка: поиск остаётся, есть «Повторить», нулей нет", () => {
    h.list = { data: undefined, isLoadingError: true, error: new Error("Нет связи") };
    show("/products?search=abc");
    expect(field().value).toBe("abc");
    expect(screen.queryByTestId("products-empty")).toBeNull();
    expect(screen.getByText("Всего товаров").closest(".stat")!.textContent).toContain("—");
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /Повторить/ }));
    expect(h.refetched).toBe(1);
  });
  it("ничего не нашлось — так и сказано, и отбор снимается одной кнопкой", () => {
    h.list = answer([]);
    show("/products?search=abc");
    expect(screen.getByTestId("products-empty").textContent).toContain("Таких товаров не нашлось");
    fireEvent.click(screen.getByRole("button", { name: "Показать все" }));
    expect(where()).toBe("/products");
    expect(field().value).toBe("");
  });
  it("пустой каталог зовёт добавить или загрузить; агенту — просто «товаров пока нет»", () => {
    h.list = answer([]);
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: "Загрузить из Excel" }));
    expect(screen.getByTestId("import")).toBeTruthy();
    view.unmount();
    h.role = "agent";
    show();
    const card = screen.getByTestId("products-empty");
    expect(card.textContent).toBe("Товаров пока нет");
    expect(screen.queryByRole("button", { name: "Категории" })).toBeNull();
  });
  it("выгрузка не прошла — говорит об этом, а не «выгружать нечего»", async () => {
    h.all = { error: new Error("Сервер занят") };
    show();
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    await waitFor(() => expect(h.errors).toHaveLength(1));
    expect(h.exported).toEqual([]);
  });
});

describe("отметки и удаление", () => {
  it("«Выбрать все» не трогает отмеченное на других страницах, а вопрос о нём говорит", async () => {
    h.list = answer(THREE, 90);
    const view = show();
    pick("Морс");
    h.list = answer([row(7, "Чай")], 90);
    view.rerender(page("/products"));
    const all = screen.getByRole("checkbox", { name: "Выбрать все" });
    fireEvent.click(all);
    expect(all.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("2 выбрано")).toBeTruthy();
    fireEvent.click(within(screen.getByText("2 выбрано").parentElement!).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(h.sent.bulkDelete).toEqual([{ ids: [3, 7] }]));
    expect(h.question!.title).toBe("Удалить 2 товара?");
    expect(h.question!.message).toContain("Из них на других страницах: 1.");
    // Снять «все» — снять видимые, а не чужие.
    fireEvent.click(all);
    expect(screen.getByText("1 выбрано")).toBeTruthy();
  });
  it("сменили отбор — отметки сняты: удалить можно только то, что видно", () => {
    show();
    pick("Морс");
    expect(ticked()).toBe(1);
    search("сок");
    expect(ticked()).toBe(0);
    expect(screen.queryByText(/выбрано/)).toBeNull();
  });
  it("больше двухсот сервер за раз не удалит — сказано до вопроса", async () => {
    h.list = answer(Array.from({ length: 201 }, (_, i) => row(i + 1, `Товар ${i + 1}`)));
    show();
    fireEvent.click(screen.getByRole("checkbox", { name: "Выбрать все" }));
    fireEvent.click(within(screen.getByText("201 выбрано").parentElement!).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(h.errors).toEqual(["За один раз удаляется не больше 200 товаров"]));
    expect(h.question).toBeUndefined();
  });
  it("один товар: вопрос о прошлых заказах, отказ не удаляет, удалённый уходит из отмеченных", async () => {
    show();
    pick("Морс");
    h.agree = false;
    const bin = () => fireEvent.click(within(screen.getAllByTestId("product-row")[2]).getByRole("button", { name: "Удалить" }));
    bin();
    await waitFor(() => expect(h.question).toBeDefined());
    expect(h.question!.message).toContain("«Морс» исчезнет из каталога и остатков");
    expect(h.question!.message).toContain("Прошлые заказы и приходы с ним останутся");
    expect(h.sent.delete).toBeUndefined();
    h.agree = true;
    bin();
    await waitFor(() => expect(h.sent.delete).toEqual([{ id: 3 }]));
    const { act } = await import("@testing-library/react");
    act(() => h.done.delete({ success: true, hidden: true }, { id: 3 }));
    expect(ticked()).toBe(0);
    expect(h.stale).toEqual(["product", "warehouse"]);
  });
  it("без права на каталог — ни корзинок, ни отметок, ни «Добавить»", () => {
    h.can = false; h.role = "operator";
    show();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByRole("button", { name: "Удалить" })).toBeNull();
    expect(screen.queryByTestId("product-new")).toBeNull();
  });
});
