// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, act } from "@testing-library/react";
import { LangProvider } from "@/i18n";

/**
 * Окно «Категории».
 *
 * После переименования в нём оставалось старое имя, сохранялось оно только по
 * Enter, Escape в поле закрывал всё окно, а имя другой категории молча
 * сливало обе. Отказ сервера выглядел как «Категорий пока нет».
 */
type Done = { onSuccess: (r: unknown, v: unknown) => void };
const h = vi.hoisted(() => ({
  list: {} as Record<string, unknown>, refetched: 0,
  sent: [] as Array<[string, unknown]>, done: {} as Record<string, unknown>, stale: 0, said: [] as string[],
  question: undefined as undefined | { title: string; message: string }, agree: true,
}));
vi.mock("@/providers/trpc", () => {
  const write = (name: string) => ({ useMutation: (o: unknown) => { h.done[name] = o; return { isPending: false, mutate: (v: unknown) => { h.sent.push([name, v]); } }; } });
  return { trpc: {
    useUtils: () => ({ product: { invalidate: () => { h.stale += 1; } } }),
    product: { categoryStats: { useQuery: () => ({ isLoading: false, isLoadingError: false, error: null, refetch: () => { h.refetched += 1; }, ...h.list }) }, renameCategory: write("rename"), deleteCategory: write("remove") },
  } };
});
vi.mock("@/lib/toast", () => ({ notify: { error: () => {}, success: (m: string) => h.said.push(m) } }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => ({ dialog: null, confirm: async (q: never) => { h.question = q; return h.agree; } }) }));

const { CategoryManager } = await import("@/components/products/CategoryManager");
const LIST = { data: [{ name: "Напитки", productCount: 41 }, { name: "напитки б/а", productCount: 2 }] };
const closed = vi.fn(), changed = vi.fn();
beforeEach(() => { h.list = LIST; h.refetched = 0; h.sent = []; h.stale = 0; h.said = []; h.question = undefined; h.agree = true; closed.mockClear(); changed.mockClear(); });
afterEach(cleanup);
const show = () => render(<LangProvider><CategoryManager onClose={closed} onChanged={changed} /></LangProvider>);
const edit = (from: string, to: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Переименовать «${from}»` }));
  const input = screen.getByLabelText(`Новое название для «${from}»`) as HTMLInputElement;
  expect(input.value, "правят старое имя, а не пишут заново").toBe(from);
  fireEvent.change(input, { target: { value: to } });
  return input;
};
const save = () => fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));

describe("переименовать", () => {
  it("кнопкой, а не только Enter; окно, список товаров и отбор узнают сразу", async () => {
    show();
    edit("напитки б/а", "  Соки  ");
    save();
    await waitFor(() => expect(h.sent).toEqual([["rename", { from: "напитки б/а", to: "Соки" }]]));
    expect(h.question, "новое имя — переспрашивать не о чем").toBeUndefined();
    act(() => (h.done.rename as Done).onSuccess({ category: "Соки", products: 2 }, { from: "напитки б/а", to: "Соки" }));
    expect(h.stale).toBe(1);
    expect(changed).toHaveBeenCalledWith("напитки б/а", "Соки");
    expect(h.said).toEqual(["Категория «Соки»: 2 товара"]);
    expect(screen.queryByRole("button", { name: "Сохранить" })).toBeNull();
  });
  it("сменить только регистр букв — тоже переименование, без вопроса", async () => {
    show();
    edit("напитки б/а", "Напитки б/а");
    save();
    await waitFor(() => expect(h.sent).toEqual([["rename", { from: "напитки б/а", to: "Напитки б/а" }]]));
    expect(h.question).toBeUndefined();
  });
  it("имя занято другой — спрашивает, сколько товаров сольётся; отказ ничего не меняет", async () => {
    h.agree = false;
    show();
    edit("напитки б/а", "НАПИТКИ");
    save();
    await waitFor(() => expect(h.question).toBeDefined());
    expect(h.question!.title).toBe("Объединить категории?");
    expect(h.question!.message).toContain("«Напитки» уже есть, в ней 41 товар. Туда же перейдёт всё из «напитки б/а»: 2 товара");
    expect(h.sent).toEqual([]);
  });
  it("Escape в поле отменяет правку, а не закрывает окно; имя не тронули — ничего не уходит", () => {
    show();
    const input = edit("Напитки", "Соки");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Сохранить" })).toBeNull();
    expect(closed).not.toHaveBeenCalled();
    // Имя ещё не тронули: окну «терять нечего», и Escape закрывал бы его целиком.
    fireEvent.keyDown(edit("Напитки", "Напитки"), { key: "Escape" });
    expect(closed).not.toHaveBeenCalled();
    edit("Напитки", "Напитки");
    save();
    expect(h.sent).toEqual([]);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("удалить, пусто, отказ", () => {
  it("говорит, что товары останутся без категории", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Удалить «напитки б/а»" }));
    await waitFor(() => expect(h.sent).toEqual([["remove", { category: "напитки б/а" }]]));
    expect(h.question!.message).toBe("Товары останутся в каталоге, но без категории: 2 товара.");
    act(() => (h.done.remove as Done).onSuccess({ products: 2 }, { category: "напитки б/а" }));
    expect(changed).toHaveBeenCalledWith("напитки б/а", null);
  });
  it("отказ сервера — не «Категорий пока нет»", () => {
    h.list = { data: undefined, isLoadingError: true, error: new Error("Нет связи") };
    show();
    expect(screen.queryByText("Категорий пока нет")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(h.refetched).toBe(1);
    cleanup();
    h.list = { data: [] };
    show();
    expect(screen.getByText("Категорий пока нет")).toBeTruthy();
  });
});
