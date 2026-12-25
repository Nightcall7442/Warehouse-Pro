// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LangProvider } from "@/i18n";

/**
 * Окно «Территории».
 *
 * Координаты были двумя полями `type="number"`: запятая стирала набранное, а
 * стёртый центр молча оставался прежним. «Авто-назначение» на пустом месте
 * отвечало «Назначено 0 из 0» — и человек не знал, что делать дальше.
 */
const h = vi.hoisted(() => {
  const s = {
    rows: [] as Record<string, unknown>[],
    preview: null as Record<string, unknown> | null,
    assign: { assigned: 0, total: 0 },
    sent: [] as [string, unknown][],
    toasts: [] as [string, string][],
  };
  const list = { data: [] as unknown[], isLoading: false, isError: false, error: null, refetch: () => {} };
  const mut = (name: string, answer: () => unknown = () => ({ success: true })) => ({
    useMutation: (o?: { onSuccess?: (r: unknown) => void }) => ({ isPending: false, mutate: (v?: unknown) => { s.sent.push([name, v]); o?.onSuccess?.(answer()); } }),
  });
  const inv = { invalidate: () => {} };
  return {
    s,
    trpc: {
      useUtils: () => ({ territory: { list: inv }, shop: { list: inv, territories: inv } }),
      territory: {
        list: { useQuery: () => ({ ...list, data: s.rows }) },
        create: mut("create"), update: mut("update"), delete: mut("delete"),
        autoAssign: mut("autoAssign", () => s.assign),
        createFromShops: mut("createFromShops", () => ({ created: 2, assigned: 5 })),
        previewFromShops: { useQuery: () => ({ ...list, data: s.preview, isFetching: false }) },
      },
    },
  };
});
vi.mock("@/providers/trpc", () => ({ trpc: h.trpc }));
vi.mock("@/lib/toast", () => ({ notify: { success: (m: string) => h.s.toasts.push(["ok", m]), error: (m: string) => h.s.toasts.push(["нет", m]) } }));
const { TerritoryManager } = await import("@/components/shops/TerritoryManager");

const CENTER = { id: 1, name: "Центр", color: "#3a7ca5", centerLat: "41.55340000", centerLng: "60.62070000", radiusKm: "7.50", shopCount: 21 };
const show = (canManage = true) => render(<LangProvider><TerritoryManager canManage={canManage} onClose={() => {}} /></LangProvider>);
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });
const save = () => screen.getByTestId("territory-save") as HTMLButtonElement;

beforeEach(() => { h.s.rows = [CENTER, { ...CENTER, id: 2, name: "Хива", centerLat: null, centerLng: null, shopCount: 0 }]; h.s.sent = []; h.s.toasts = []; h.s.assign = { assigned: 0, total: 0 }; h.s.preview = null; });
afterEach(cleanup);

describe("список", () => {
  it("строка называет, сколько магазинов и есть ли центр", () => {
    show();
    expect(screen.getByTestId("territory-1").textContent).toContain("21 магазин · радиус 7,5 км");
    expect(screen.getByTestId("territory-2").textContent).toContain("магазинов нет · без центра на карте");
  });

  it("удаление спрашивает и предупреждает о магазинах", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Удалить Центр" }));
    expect(h.s.sent).toEqual([]);
    expect(screen.getByText(/Магазины останутся, но без территории: 21/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    await Promise.resolve();
    expect(h.s.sent).toEqual([["delete", { id: 1 }]]);
  });
});

describe("оператор — только посмотреть", () => {
  /*
    Менять территории сервер даёт директору и супервайзеру. Оператор видел все
    кнопки окна, заполнял форму и получал отказ.
  */
  it("список на месте, кнопок нет, и сказано, к кому идти", () => {
    show(false);
    expect(screen.getByTestId("territory-1").textContent).toContain("21 магазин");
    for (const id of ["territory-new", "territory-collect", "territory-auto"]) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.queryByRole("button", { name: /Изменить|Удалить/ })).toBeNull();
    expect(screen.getByText("Меняют территории директор и супервайзер.")).toBeTruthy();
  });

  it("пустой список не зовёт заводить", () => {
    h.s.rows = [];
    show(false);
    expect(screen.getByText(/Их заводит директор или супервайзер/)).toBeTruthy();
    expect(screen.queryByText(/Заведите первую/)).toBeNull();
  });
});

describe("новая и правка", () => {
  it("уходит настоящий цвет, даже если его не выбирали, а без точки — без центра", () => {
    show();
    fireEvent.click(screen.getByTestId("territory-new"));
    expect(save().disabled).toBe(true);
    type("territory-name", "  Гурлен ");
    fireEvent.click(save());
    const [name, v] = h.s.sent[0] as [string, { name: string; color: string }];
    expect(name).toBe("create");
    expect(v).toMatchObject({ name: "Гурлен", centerLat: undefined, centerLng: undefined, radiusKm: undefined });
    expect(v.color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("точка — одной строкой из карты; непонятное не отправляется и названо", () => {
    show();
    fireEvent.click(screen.getByTestId("territory-new"));
    type("territory-name", "Гурлен");
    type("territory-place", "где-то в центре");
    expect(save().disabled).toBe(true);
    expect(screen.getByText(/Не похоже на координаты/)).toBeTruthy();
    type("territory-place", "41.8449, 60.3919");
    type("territory-radius", "2,5");
    fireEvent.click(save());
    expect(h.s.sent[0][1]).toMatchObject({ centerLat: 41.8449, centerLng: 60.3919, radiusKm: 2.5 });
  });

  it("стёртый центр уходит как «убрать», а не молчит", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Изменить Центр" }));
    expect((screen.getByTestId("territory-place") as HTMLInputElement).value).toBe("41.5534, 60.6207");
    type("territory-place", "");
    fireEvent.click(save());
    expect(h.s.sent[0]).toEqual(["update", { id: 1, name: "Центр", color: "#3a7ca5", centerLat: null, centerLng: null, radiusKm: undefined }]);
  });
});

describe("разложить по карте — ответ говорит, что делать", () => {
  const press = () => { show(); fireEvent.click(screen.getByTestId("territory-auto")); return h.s.toasts[0]; };

  it("нет ни одного центра", () => { h.s.rows = [h.s.rows[1]]; expect(press()).toEqual(["нет", expect.stringMatching(/нет центра на карте/)]); });
  it("раскладывать нечего", () => { expect(press()).toEqual(["ok", expect.stringMatching(/уже в территориях/)]); });
  it("никто не попал в радиус", () => { h.s.assign = { assigned: 0, total: 9 }; expect(press()).toEqual(["нет", expect.stringMatching(/9, но ни один не попал/)]); });
  it("разложили", () => { h.s.assign = { assigned: 4, total: 9 }; expect(press()).toEqual(["ok", "Разложено магазинов: 4 из 9"]); });
});

describe("собрать из магазинов", () => {
  it("кнопка названа делом, города видны списком, пустой город — предупреждение", () => {
    h.s.preview = { items: [{ name: "Ургенч", shops: 12, exists: true }, { name: "Хива", shops: 3, exists: false }], toCreate: 1, toAssign: 3, withoutPlace: 2, totalShops: 17 };
    show();
    fireEvent.click(screen.getByTestId("territory-collect"));
    expect(screen.getByTestId("territory-from-shops").textContent).toBe("Создать 1 и привязать 3");
    expect(screen.getByText(/У 2 из 17 магазинов город не заполнен/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("territory-from-shops"));
    expect(h.s.sent).toEqual([["createFromShops", { by: "city" }]]);
  });

  it("делать нечего — кнопка молчит, причина названа", () => {
    h.s.preview = { items: [{ name: "Ургенч", shops: 12, exists: true }], toCreate: 0, toAssign: 0, withoutPlace: 0, totalShops: 12 };
    show();
    fireEvent.click(screen.getByTestId("territory-collect"));
    expect((screen.getByTestId("territory-from-shops") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/уже заведены, и магазины по ним разложены/)).toBeTruthy();
  });
});
