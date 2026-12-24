// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { LangProvider } from "@/i18n";
import { placesFor } from "@/lib/palette";

/**
 * Поиск по программе (Ctrl+K).
 *
 * ── Что было ────────────────────────────────────────────────
 *
 *   · Подвал окна обещал «↑↓ навигация, ↵ выбрать» — клавиш этих не слушал
 *     никто.
 *   · Каждая буква уносила четыре запроса, в том числе закрытые роли: у
 *     агента — отказ на магазины, у курьера — отказ на всё.
 *   · Пока ответ ехал — и когда он не приехал, — окно говорило «Ничего не
 *     найдено».
 *   · Оператору находились сотрудники, а нажатие открывало «нет доступа»;
 *     директору — весь список людей вместо найденного.
 *   · Разделов было десять из девятнадцати.
 *   · Ctrl+K вставал поверх окна с набранной формой, и переход уносил её.
 */
type Answer = { data?: unknown; isPending?: boolean; isError?: boolean; isPlaceholderData?: boolean };
const h = vi.hoisted(() => ({
  role: "ceo",
  answers: {} as Record<string, unknown>,
  asked: [] as Array<{ name: string; search?: string }>,
  refetched: [] as string[],
}));
vi.mock("@/providers/trpc", () => {
  const ask = (name: string) => ({
    useQuery: (input: { search?: string } | undefined, o: { enabled?: boolean }) => {
      if (o.enabled) h.asked.push({ name, search: input?.search });
      const own = (h.answers[name] ?? { data: name === "agent.myShops" ? [] : { data: [] } }) as object;
      return { isPending: false, isError: false, isPlaceholderData: false, refetch: () => { h.refetched.push(name); }, ...(o.enabled ? own : { data: undefined, isPending: true }) };
    },
  });
  return { trpc: { shop: { list: ask("shop.list") }, order: { list: ask("order.list") }, product: { list: ask("product.list") }, user: { list: ask("user.list") }, agent: { myShops: ask("agent.myShops") } } };
});
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: h.role } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => `${Number(v)} сум` }) }));
vi.mock("@/hooks/useDebouncedValue", () => ({ useDebouncedValue: (v: unknown) => v }));
Element.prototype.scrollIntoView = () => {};

const { CommandPalette } = await import("@/components/CommandPalette");

const SHOP = { id: 7, name: "Рахмат Савдо", city: "Хива", ownerName: "Алишер", phone: "+998901234567", debt: "150000.00" };
const ORDER = { id: 31, orderNumber: "ORD-01091", shopName: "Рахмат Савдо", createdAt: "2026-12-24T06:00:00Z", total: "598500.00", status: "shipped" };
const PRODUCT = { id: 5, name: "Молоко", code: "MLK-1", category: "Молочное", unitPrice: "12000", available: "0.000", unit: "pcs" };
const PERSON = { id: 9, name: "Oʻktam & Co", role: "agent", phone: "+998915556677", email: "o@example.uz" };
const list = (row: unknown): Answer => ({ data: { data: [row] } });

beforeEach(() => {
  h.role = "ceo"; h.asked = []; h.refetched = [];
  h.answers = { "shop.list": list(SHOP), "order.list": list(ORDER), "product.list": list(PRODUCT), "user.list": list(PERSON), "agent.myShops": { data: [SHOP, { ...SHOP, id: 8, name: "Бахор", ownerName: null, phone: null }] } };
});
afterEach(cleanup);

function Where() { const at = useLocation(); return <output data-testid="where">{at.pathname + at.search}</output>; }
const ctrlK = () => act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "л", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true })); });
function open(role = "ceo", children?: React.ReactNode) {
  h.role = role;
  render(<LangProvider><MemoryRouter initialEntries={["/start"]}><Where />{children}<CommandPalette /></MemoryRouter></LangProvider>);
  ctrlK();
}
const field = () => screen.getByTestId("palette-input");
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (key: string, more = {}) => fireEvent.keyDown(field(), { key, ...more });
const chosen = () => screen.getAllByRole("option").filter(o => o.getAttribute("aria-selected") === "true").map(o => o.textContent);
const where = () => screen.getByTestId("where").textContent;
const asked = () => [...new Set(h.asked.map(a => a.name))].sort();

describe("клавиши", () => {
  it("стрелки ходят по строкам по кругу, Enter открывает выбранную", () => {
    open(); type("рахмат");
    expect(chosen()).toHaveLength(1);
    expect(chosen()[0]).toContain("Рахмат Савдо");
    press("ArrowDown");
    expect(chosen()[0], "стрелка вниз не ушла на заказ").toContain("ORD-01091");
    press("ArrowUp"); press("ArrowUp");
    expect(chosen()[0], "вверх с первой строки — на последнюю").toContain("Oʻktam");
    press("ArrowDown"); press("ArrowDown"); press("Enter");
    expect(where()).toBe("/orders/31");
    expect(screen.queryByTestId("palette"), "окно не закрылось после перехода").toBeNull();
  });
  it("Tab остаётся в окне: он тоже шагает по списку", () => {
    open(); type("рахмат");
    expect(press("Tab"), "Tab ушёл на страницу под окном").toBe(false);
    expect(chosen()[0]).toContain("ORD-01091");
    press("Tab", { shiftKey: true });
    expect(chosen()[0]).toContain("Рахмат Савдо");
  });
  it("выбор помнит строку, а не её номер: пришёл ответ — выбранное осталось выбранным", () => {
    h.answers["shop.list"] = { isPending: true };
    open(); type("рахмат"); press("ArrowDown");
    expect(chosen()[0]).toContain("Молоко");
    h.answers["shop.list"] = list(SHOP);
    fireEvent.mouseMove(screen.getByRole("option", { name: /Молоко/ }));
    expect(chosen()[0]).toContain("Молоко");
  });
  it("Escape закрывает", () => {
    open();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(screen.queryByTestId("palette")).toBeNull();
  });
  it("поверх открытого окна не встаёт: переход унёс бы набранное в нём", () => {
    open("ceo", <div role="dialog" aria-modal="true">форма</div>);
    expect(screen.queryByTestId("palette")).toBeNull();
  });
});

describe("каждому — только открытое ему", () => {
  it("директор: магазины, заказы, товары, сотрудники", () => {
    open("ceo"); type("ра");
    expect(asked()).toEqual(["order.list", "product.list", "shop.list", "user.list"]);
  });
  it("оператор: сотрудников не ищет — страница «Пользователи» ему закрыта", () => {
    open("operator"); type("ра");
    expect(asked()).toEqual(["order.list", "product.list", "shop.list"]);
  });
  it("супервайзер: то же, что оператор", () => {
    open("supervisor"); type("ра");
    expect(asked()).toEqual(["order.list", "product.list", "shop.list"]);
  });
  it("агент: магазины из своего справочника — по названию, владельцу и телефону; карточка — агентская", () => {
    open("agent"); type("90 123 45");
    expect(asked()).toEqual(["agent.myShops", "order.list", "product.list"]);
    const shops = screen.getByRole("group", { name: "Магазины" });
    expect(within(shops).getAllByRole("option")).toHaveLength(1);
    fireEvent.click(within(shops).getByRole("option"));
    expect(where()).toBe("/agent/shops/7");
  });
  it("курьер: только разделы, сервер не спрашивается вовсе", () => {
    open("courier"); type("дос");
    expect(h.asked).toEqual([]);
    expect(screen.getAllByRole("option").map(o => o.textContent)).toEqual(["Доставки"]);
  });
  it("одной буквы для сервера мало — и окно не выдаёт это ни за поиск, ни за «ничего не нашлось»", () => {
    open(); type("ъ");
    expect(h.asked).toEqual([]);
    expect(screen.queryByLabelText("Ищем…"), "окно ждёт ответа, которого не спрашивало").toBeNull();
    expect(screen.getByTestId("palette-empty").textContent).toContain("Ещё одна буква");
    cleanup();
    open("agent"); type("ъ");
    expect(h.asked).toEqual([]);
  });
});

describe("окно не врёт", () => {
  it("ответ едет — не «ничего не нашлось»", () => {
    for (const k of Object.keys(h.answers)) h.answers[k] = { isPending: true };
    open(); type("ъъъ");
    expect(screen.queryByTestId("palette-empty")).toBeNull();
    expect(screen.getByLabelText("Ищем…")).toBeTruthy();
  });
  it("не ответил — так и сказано, и «Повторить» спрашивает только отказавшее", () => {
    h.answers["order.list"] = { isError: true };
    for (const k of ["shop.list", "product.list", "user.list"]) h.answers[k] = { data: { data: [] } };
    open(); type("ъъъ");
    expect(screen.getByRole("alert").textContent).toContain("Поиск не ответил");
    expect(screen.queryByTestId("palette-empty"), "отказ выдан за пустой ответ").toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(h.refetched).toEqual(["order.list"]);
  });
  it("нет ни раздела, ни находки — названо, что искали", () => {
    for (const k of Object.keys(h.answers)) h.answers[k] = { data: { data: [] } };
    open(); type(" ъъъ ");
    expect(screen.getByTestId("palette-empty").textContent).toContain("«ъъъ» — ничего не нашлось");
  });
  it("ответ на прошлые буквы по Enter не открывается", () => {
    h.answers["shop.list"] = { ...list(SHOP), isPlaceholderData: true };
    open(); type("бахор"); press("Enter");
    expect(where(), "открылся магазин, найденный по прошлому слову").toBe("/start");
  });
  it("товара нет — сказано словами; найденный человек открывается в своём списке", () => {
    open(); type("ра");
    expect(screen.getByRole("option", { name: /Молоко/ }).textContent).toContain("нет в наличии");
    fireEvent.click(screen.getByRole("option", { name: /Oʻktam/ }));
    expect(where()).toBe(`/users?search=${encodeURIComponent("Oʻktam & Co")}`);
  });
});

describe("разделы", () => {
  const found = (role: string, q: string) => placesFor(role, q, "ru").map(p => p.label);
  it("то, что видно в меню, поиск знает", () => {
    expect(found("ceo", "прих")).toEqual(["Приходы"]);
    expect(found("ceo", "зарп")).toEqual(["Зарплаты"]);
    expect(found("operator", "возв")).toEqual(["Возвраты"]);
  });
  it("находит на обоих языках и по обиходному слову; начало имени — первым", () => {
    expect(found("ceo", "Buyurtma")).toContain("Заказы");
    expect(found("ceo", "инвентар")).toEqual(["Остатки"]);
    expect(found("ceo", "поставщик")).toEqual(["Приходы"]);
    expect(found("ceo", "зак")[0]).toBe("Заказы");
    expect(found("ceo", "1с")).toEqual(["Настройки"]);
  });
  it("буквы из середины слова раздел не зовут: они отодвигали вниз то, что человек ищет", () => {
    expect(found("ceo", "ра")).toEqual([]);
    expect(found("ceo", "врат")).toEqual([]);
    expect(found("ceo", "сверк"), "второе слово имени — тоже начало").toEqual(["Акт сверки"]);
  });
});
