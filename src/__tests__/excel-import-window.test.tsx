// @vitest-environment jsdom
/**
 * Окно «Загрузка из Excel».
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   · Кнопка «Импортировать» оставалась рабочей и после отказа проверки.
 *   · Файл из одних повторов не говорил ничего; повторы показывались ошибками.
 *   · Из ошибок видны были пять первых, а столбцы таблицы назывались
 *     «unitPrice» и «reorderPoint».
 *   · Исправленный файл с тем же именем выбрать второй раз было нельзя.
 *   · На телефоне предлагалось «перетащить» файл.
 */
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LangProvider } from "@/i18n";

type Answer = (input: { type: string; base64: string; filename: string }) => Promise<unknown>;
const h = vi.hoisted(() => ({
  check: (async () => ({})) as unknown, load: (async () => ({})) as unknown,
  sent: [] as Array<[string, { type: string; base64: string; filename: string }]>,
  phone: false, stale: [] as string[], saved: [] as string[], asked: 0, said: [] as string[],
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.phone }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => { h.stale.push("orders"); }, ORDER_AFFECTED_ROUTERS: [] }));
vi.mock("@/lib/save-file", () => ({ saveBase64: (_: string, name: string) => h.saved.push(name) }));
vi.mock("@/lib/toast", () => ({ notify: { error: (m: string) => h.said.push(m), success: (m: string) => h.said.push(m) } }));
vi.mock("@/providers/trpc", () => {
  /** Как у react-query: состояние — от последнего вызова, reset его забывает. */
  const mutation = (name: "check" | "load") => ({
    useMutation: (o?: { onSuccess?: (r: unknown) => void }) => {
      const [s, set] = useState<{ data?: unknown; error?: unknown; isPending: boolean }>({ isPending: false });
      return {
        ...s, isError: s.error !== undefined, reset: () => set({ isPending: false }),
        mutate: (input: never) => {
          h.sent.push([name, input]);
          set({ isPending: true });
          (h[name] as Answer)(input).then(data => { set({ data, isPending: false }); o?.onSuccess?.(data); }, error => set({ error, isPending: false }));
        },
      };
    },
  });
  return { trpc: {
    useUtils: () => ({ territory: { invalidate: () => { h.stale.push("territory"); } } }),
    import: {
      previewImport: mutation("check"), executeImport: mutation("load"),
      downloadTemplate: { useQuery: (_: unknown, o: { enabled: boolean }) => ({ enabled: o.enabled, isFetching: false, refetch: async () => { h.asked += 1; return { data: { base64: "UEs=", filename: "Шаблон товаров.xlsx" } }; } }) },
    },
  } };
});
const { ExcelImport } = await import("@/components/ExcelImport");

const SEEN = {
  headers: [], totalRows: 4, ready: 2, errors: ["Строка 4: нет названия"], errorCount: 1, skipped: ["Строка 5: «Хлеб» — уже есть"], skippedCount: 1,
  notes: ["Без цены продажи: 1."], ignored: ["Наценка"],
  columns: [{ field: "name", title: "Номенклатура", label: "Название", kind: "text" }, { field: "unitPrice", title: "Цена продажи (сум)", label: "Цена продажи (сум)", kind: "money" }],
  preview: [{ name: "Молоко", unitPrice: "11500" }],
};
const DONE = { success: 2, total: 4, errors: SEEN.errors, errorCount: 1, skipped: SEEN.skipped, skippedCount: 1, notes: [] };

const done = vi.fn(), cancel = vi.fn();
beforeEach(() => {
  h.check = async () => SEEN; h.load = async () => DONE;
  h.sent = []; h.phone = false; h.stale = []; h.saved = []; h.asked = 0; h.said = [];
  done.mockClear(); cancel.mockClear();
});
afterEach(cleanup);

const show = (type: "products" | "shops" = "products") => render(<LangProvider><ExcelImport type={type} onDone={done} onCancel={cancel} /></LangProvider>);
const choose = (name = "прайс.xlsx", content: BlobPart = "abc") => fireEvent.change(screen.getByTestId("import-file"), { target: { files: [new File([content], name)] } });
const checked = async () => { choose(); await screen.findByTestId("import-totals"); };
const plain = (s: string | null | undefined) => s?.replace(/\s+/g, " ").trim();
const text = (id: string) => plain(screen.getByTestId(id).textContent);

describe("проверка до загрузки", () => {
  it("файл уходит на проверку сразу, а загружается только по кнопке", async () => {
    show();
    await checked();
    expect(h.sent).toEqual([["check", { type: "products", base64: btoa("abc"), filename: "прайс.xlsx" }]]);
    expect(text("import-totals")).toBe("Новых2Уже есть1С ошибкой1");
    expect(text("import-danger")).toContain("Исправьте в файле: 1");
    expect(text("import-danger")).toContain("Строка 4: нет названия");
    expect(text("import-warning")).toContain("Без цены продажи: 1.");
    // Столбцы — человеческими словами, и видно, что останется за бортом.
    expect(text("import-columns")).toBe("Как поняты столбцыНазваниев файле «Номенклатура»Цена продажи (сум)Не загрузятся: Наценка");
    expect(within(screen.getByRole("table")).getAllByRole("columnheader").map(c => c.textContent)).toEqual(["Название", "Цена продажи (сум)"]);

    fireEvent.click(screen.getByRole("button", { name: "Загрузить 2 товара" }));
    await screen.findByTestId("import-result");
    expect(h.sent[1]).toEqual(["load", { type: "products", base64: btoa("abc"), filename: "прайс.xlsx" }]);
    expect(text("import-result")).toBe("Загружено: 2 товара");
    expect(h.stale, "остатки, долги и территории на соседних экранах устарели").toEqual(["orders", "territory"]);
    expect(done).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("import-done"));
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("отказ проверки назван, и загружать после него нечего", async () => {
    h.check = async () => { throw Object.assign(new Error("Файл повреждён"), { data: { code: "BAD_REQUEST" } }); };
    show();
    choose();
    expect((await screen.findByRole("alert")).textContent).toContain("Файл повреждён");
    expect(screen.queryByRole("button", { name: /Загрузить/ })).toBeNull();
    expect(screen.getByTestId("import-pick").textContent).toContain("Выбрать файл");
  });

  it("всё уже заведено: кнопка так и говорит, повторы — не ошибка", async () => {
    h.check = async () => ({ ...SEEN, ready: 0, errors: [], errorCount: 0, skippedCount: 4 });
    show();
    await checked();
    expect(screen.queryByTestId("import-danger")).toBeNull();
    expect((screen.getByTestId("import-start") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("import-start").textContent).toBe("Загружать нечего");
    expect(screen.getByText(/Уже есть — пропустим: 4/)).toBeTruthy();
  });

  it("ошибки видны все: первые двадцать, остальные — по кнопке; список копируется", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s: string) => { copied.push(s); } } });
    const errors = Array.from({ length: 30 }, (_, i) => `Строка ${i + 2}: нет названия`);
    h.check = async () => ({ ...SEEN, errors, errorCount: 412 });
    show();
    await checked();
    const box = within(screen.getByTestId("import-danger"));
    expect(box.getAllByRole("listitem")).toHaveLength(20);
    fireEvent.click(screen.getByTestId("import-more"));
    expect(box.getAllByRole("listitem")).toHaveLength(30);
    // Сервер прислал не все — сказано, сколько осталось.
    expect(text("import-danger")).toContain("И ещё 382");
    await act(async () => { fireEvent.click(box.getByRole("button", { name: "Скопировать" })); });
    expect(copied).toEqual([errors.join("\n")]);
    expect(h.said).toEqual(["Список скопирован"]);
  });
});

describe("выбор файла", () => {
  it("исправленный файл с тем же именем проверяется заново", async () => {
    show();
    // Поле помнит выбранное имя, и на то же самое имя браузер «change» не присылает — значит, его надо очистить.
    let kept = "C:\\fakepath\\прайс.xlsx";
    Object.defineProperty(screen.getByTestId("import-file"), "value", { configurable: true, get: () => kept, set: (v: string) => { kept = v; } });
    await checked();
    expect(kept).toBe("");
    h.check = async () => ({ ...SEEN, ready: 3, errors: [], errorCount: 0 });
    choose("прайс.xlsx", "abcd");
    await screen.findByRole("button", { name: "Загрузить 3 товара" });
    expect(h.sent.map(([name, i]) => [name, i.base64])).toEqual([["check", btoa("abc")], ["check", btoa("abcd")]]);
  });

  it("после загрузки можно взять следующий файл — итог прежнего уходит", async () => {
    show("shops");
    await checked();
    fireEvent.click(screen.getByRole("button", { name: "Загрузить 2 магазина" }));
    await screen.findByTestId("import-result");
    choose("ещё.csv");
    await screen.findByTestId("import-totals");
    expect(screen.queryByTestId("import-result")).toBeNull();
  });

  it("слишком большой файл не отправляется", async () => {
    show();
    const big = new File(["x"], "каталог с фото.xlsx");
    Object.defineProperty(big, "size", { value: 7 * 1024 * 1024 });
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [big] } });
    expect((await screen.findByRole("alert")).textContent).toContain("Файл больше 6 МБ");
    expect(h.sent).toEqual([]);
  });

  it("брошенный мышью файл проверяется так же", async () => {
    show();
    fireEvent.drop(screen.getByTestId("import-drop"), { dataTransfer: { files: [new File(["abc"], "прайс.csv")] } });
    await screen.findByTestId("import-totals");
    expect(h.sent[0][1].filename).toBe("прайс.csv");
  });

  it("шаблон запрашивается по нажатию, а не при каждом открытии окна", async () => {
    show();
    expect(h.asked).toBe(0);
    await act(async () => { fireEvent.click(screen.getByTestId("import-template")); });
    expect(h.saved).toEqual(["Шаблон товаров.xlsx"]);
  });
});

describe("закрыть окно", () => {
  const cross = () => fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
  it("до загрузки — просто закрыть; после — ещё и обновить список под окном", async () => {
    show();
    cross();
    expect([cancel.mock.calls.length, done.mock.calls.length]).toEqual([1, 0]);
    await checked();
    fireEvent.click(screen.getByTestId("import-start"));
    await screen.findByTestId("import-result");
    cross();
    expect([cancel.mock.calls.length, done.mock.calls.length]).toEqual([1, 1]);
  });

  it("связь оборвалась посреди загрузки: повтор — той же кнопкой, и он ничего не удвоит", async () => {
    h.load = async () => { throw new TypeError("Failed to fetch"); };
    show();
    await checked();
    fireEvent.click(screen.getByTestId("import-start"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Нет связи с сервером");
    expect(alert.textContent).toContain("Уже заведённое второй раз не запишется");
    h.load = async () => DONE;
    fireEvent.click(within(alert).getByRole("button", { name: "Повторить" }));
    await screen.findByTestId("import-result");
    expect(h.sent.map(([name]) => name)).toEqual(["check", "load", "load"]);
  });

  it("посреди загрузки окно не уходит, пока не покажет итог", async () => {
    let finish = (_: unknown) => {};
    h.load = () => new Promise(r => { finish = r; });
    show();
    await checked();
    fireEvent.click(screen.getByTestId("import-start"));
    await waitFor(() => expect(screen.getByText(/Не закрывайте страницу/)).toBeTruthy());
    cross();
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(cancel).not.toHaveBeenCalled();
    await act(async () => finish(DONE));
    expect(screen.getByTestId("import-result")).toBeTruthy();
  });
});

describe("телефон", () => {
  it("строки — карточками, и никто не предлагает перетаскивать", async () => {
    h.phone = true;
    show();
    expect(screen.getByTestId("import-drop").textContent).not.toContain("Перетащите");
    await checked();
    expect(screen.queryByRole("table")).toBeNull();
    // Число — как его поняла программа, с разрядами: «150.000» в цене иначе не отличить от 150.
    expect(plain(screen.getByText("Молоко").parentElement?.textContent)).toBe("МолокоЦена продажи (сум): 11 500");
  });
});
