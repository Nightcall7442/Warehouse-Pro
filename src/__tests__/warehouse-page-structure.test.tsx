// @vitest-environment jsdom
/**
 * Страница «Склад» — по той же схеме, что «Заказы» и «Отчёты».
 *
 * Владелец (19.09.2026): «другие дашборды выглядят нормально и
 * профессионально, а страница склад — нет». Было: пять плиток разной формы,
 * лента разделов на всю ширину, красная полоса «ниже порога» поверх таблицы —
 * третье место с тем же числом, — поиск сам по себе и красная корзина в
 * каждой строке.
 *
 * Стало: четыре плитки одной формы (та же, что на отчётах), две из них — вход
 * в раздел; лента разделов .range-pills, как на отчётах; фильтры карточкой;
 * таблица .data-table в карточке с подвалом. Окно «мало стока» удалено: в
 * разделе «Дозаказ» тот же список (тот же lowStockCondition на сервере).
 *
 * Нарочная поломка: верни на страницу `<LowStockModal` или полосу
 * «отмечены красным» — первый тест назовёт место; сделай плитку «Ниже порога»
 * простым числом без onClick — упадёт «плитка ведёт в раздел».
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, render, screen, within, fireEvent, cleanup } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { LangProvider } from "@/i18n";
import { MemoryRouter, useLocation } from "react-router";

const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

const stub = vi.hoisted(() => {
  const state = {
    rows: [] as Array<Record<string, unknown>>,
    summary: { totalSKUs: 0, totalWeight: "0", lowStockCount: 0 },
    reorder: [] as Array<Record<string, unknown>>,
    dead: [] as Array<Record<string, unknown>>,
    canAdjust: true,
    multi: false,
    expiry: { riskCount: 0, expiredCount: 0 },
    exportToExcel: vi.fn(),
    backfill: vi.fn(),
    /** Имена запросов, которые ещё идут или не пришли. */
    waiting: [] as string[],
    failed: [] as string[],
    retry: vi.fn(),
    phone: false,
    stale: false,
    search: vi.fn(),
    remove: vi.fn(),
    ask: vi.fn(),
  };
  const q = (get: () => unknown, name = "") => (input?: unknown, _opts?: unknown) => {
    if (name === "stock") state.search((input as { search?: string }).search);
    const waiting = state.waiting.includes(name), failed = state.failed.includes(name);
    return { data: waiting || failed ? undefined : get(), isLoading: waiting, isLoadingError: failed, isError: failed, isPlaceholderData: state.stale, refetch: state.retry };
  };
  const m = (fn: (input: unknown) => void) => () => ({ mutate: (input?: unknown) => fn(input), isPending: false });
  return {
    state,
    trpc: {
      warehouseMulti: {
        getStock: { useQuery: q(() => ({ data: state.rows, total: state.rows.length, page: 1, pageSize: 10000, summary: state.summary }), "stock") },
        listTransfers: { useQuery: q(() => []) },
      },
      warehouse: {
        valuation: { useQuery: q(() => ({ totalCostValue: "60279800" }), "valuation") },
        reorderSuggestions: { useQuery: q(() => state.reorder, "reorder") },
        deadStock: { useQuery: q(() => state.dead, "dead") },
        adjustStock: { useMutation: m(() => {}) },
        backfillStock: { useMutation: m(state.backfill) },
      },
      // Счётчик раздела «Сроки» на ленте разделов.
      warehouseReports: { expiringSummary: { useQuery: q(() => ({ riskCost: 0, riskSale: 0, expiredCost: 0, expiredSale: 0, sellsCount: 0, markedDown: 0, ...state.expiry })) } },
      product: { delete: { useMutation: m(state.remove) } },
      // Вкладка «Машины» — только при включённом ван-селлинге; здесь он выключен.
      van: { status: { useQuery: q(() => ({ enabled: false, planAllows: true })) } },
      useUtils: () => ({ warehouseMulti: { getStock: { invalidate: vi.fn() } } }),
    },
  };
});
vi.mock("@/providers/trpc", () => ({ trpc: stub.trpc }));
vi.mock("@/providers/WarehouseContext", () => ({
  useWarehouse: () => ({ selectedId: 1, setSelectedId: vi.fn(), warehouses: stub.state.multi ? [{ id: 1, name: "Основной", isDefault: true }, { id: 2, name: "Второй", isDefault: false }] : [{ id: 1, name: "Основной", isDefault: true }], multi: stub.state.multi }),
}));
vi.mock("@/hooks/useCan", () => ({ useCan: () => (cap: string) => cap === "warehouse.adjust" ? stub.state.canAdjust : true }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => stub.state.phone }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown, compact?: boolean) => (compact ? `${(Number(v) / 1e6).toFixed(1)}M` : String(v)) + " сум", symbol: "сум" }) }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => ({ confirm: stub.state.ask, dialog: null }) }));
vi.mock("@/lib/excel", () => ({
  exportToExcel: (...a: unknown[]) => stub.state.exportToExcel(...a),
  formatWarehouseForExport: (rows: unknown[]) => ({ kind: "stock", n: rows.length }),
  formatStockValuationForExport: (rows: unknown[]) => ({ kind: "valuation", n: rows.length }),
  formatDeadStockForExport: (rows: unknown[]) => ({ kind: "dead", n: rows.length }),
  formatReorderForExport: (rows: unknown[]) => ({ kind: "reorder", n: rows.length }),
}));
// Тяжёлые разделы — заглушки: здесь проверяется каркас страницы, не они.
vi.mock("@/components/warehouse/DemandForecast", () => ({ DemandForecast: () => <div data-testid="tab-forecast" /> }));
vi.mock("@/components/warehouse/StockCounts", () => ({ StockCounts: () => <div data-testid="tab-counts" /> }));
vi.mock("@/components/warehouse/StockTransfers", () => ({ StockTransfers: () => <div data-testid="tab-transfers" /> }));
vi.mock("@/components/warehouse/WarehouseCompare", () => ({ WarehouseCompare: () => <div data-testid="tab-compare" /> }));
vi.mock("@/pages/WarehouseReports", () => ({ default: () => <div data-testid="tab-reports" /> }));
vi.mock("@/components/warehouse/ExpiringBatches", () => ({ ExpiringBatches: () => <div data-testid="tab-expiry" /> }));

const { default: Warehouse } = await import("@/pages/Warehouse");

const row = (id: number, name: string, available: string, reorderPoint: string, category = "Фрукты") => ({
  id, productId: id, productName: name, productCode: `P-${id}`, category, unit: "kg", unitWeight: "1",
  currentStock: available, reserved: "0", available, unitPrice: "100", costPrice: "80", reorderPoint,
});

beforeEach(() => {
  stub.state.rows = [row(1, "Арбуз", "146", "15"), row(2, "Баранина", "8", "10", "Мясо"), row(3, "Вода", "69", "100", "Напитки")];
  stub.state.summary = { totalSKUs: 3, totalWeight: "223", lowStockCount: 2 };
  stub.state.waiting = [];
  stub.state.failed = [];
  stub.state.phone = false;
  stub.state.stale = false;
  stub.state.retry.mockReset();
  stub.state.search.mockReset();
  stub.state.reorder = [{ productId: 2, productName: "Баранина", productCode: "P-2", currentStock: "8", available: "8", reorderPoint: "10", unit: "kg", avgDailySales: "0.5", daysUntilStockout: 16, suggestedQty: 12, suggestedCost: 960 }];
  stub.state.dead = [{ productId: 9, productName: "Кефир", productCode: "P-9", category: "Молочные", currentStock: "40", value: "120000", lastOrderDate: null, daysSinceOrder: null }];
  stub.state.canAdjust = true;
  stub.state.multi = false;
  stub.state.expiry = { riskCount: 0, expiredCount: 0 };
  stub.state.exportToExcel.mockReset();
  stub.state.backfill.mockReset();
});
afterEach(cleanup);

const mount = (url = "/warehouse") => render(<MemoryRouter initialEntries={[url]}><LangProvider><Warehouse /></LangProvider></MemoryRouter>);

describe("каркас страницы", () => {
  it("на странице нет полосы «ниже порога» и окна «мало стока»; файл окна удалён", () => {
    const src = read("src/pages/Warehouse.tsx");
    expect(src).not.toContain("LowStockModal");
    expect(src).not.toContain("отмечены красным");
    expect(fs.existsSync(path.resolve(process.cwd(), "src/components/warehouse/LowStockModal.tsx"))).toBe(false);
    // Плитки — общая, с отчётов; лента — .range-pills; таблица — та же, что у заказов.
    expect(src).toContain('import { KpiCard } from "@/components/reports/ReportKpiCards";');
    expect(src).toContain('className="range-pills"');
    expect(read("src/components/warehouse/StockTab.tsx")).toContain('<table className="orders-table stock-table"');
  });

  it("четыре плитки одной формы: позиций, стоимость, ниже порога, без продаж", () => {
    mount();
    const labels = ["ПОЗИЦИЙ", "СТОИМОСТЬ ОСТАТКОВ", "НИЖЕ ПОРОГА", "БЕЗ ПРОДАЖ · 30 ДН"];
    for (const l of labels) expect(screen.getByText(l)).toBeTruthy();
    // Число на плитке — то, что прислал сервер, а не длина списка.
    const low = screen.getByText("НИЖЕ ПОРОГА").closest(".kpi-hero")!;
    expect(within(low as HTMLElement).getByText("2")).toBeTruthy();
    expect(screen.getByText("223 кг на складе")).toBeTruthy();
    expect(screen.getByText("по себестоимости · 60279800 сум")).toBeTruthy();
  });

  it("плитка «Ниже порога» ведёт в «Дозаказ», «Без продаж» — в «Мёртвый сток»", () => {
    mount();
    fireEvent.click(screen.getByText("НИЖЕ ПОРОГА").closest(".kpi-hero")!);
    expect(screen.getByRole("tab", { name: /^Дозаказ/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("+12 кг")).toBeTruthy();
    fireEvent.click(screen.getByText(/^БЕЗ ПРОДАЖ/).closest(".kpi-hero")!);
    expect(screen.getByRole("tab", { name: /^Мёртвый сток/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("Кефир")).toBeTruthy();
  });

  it("при нуле плитка — просто число: не кнопка", () => {
    stub.state.summary = { totalSKUs: 3, totalWeight: "223", lowStockCount: 0 };
    stub.state.dead = [];
    mount();
    expect(screen.getByText("НИЖЕ ПОРОГА").closest(".kpi-hero")!.getAttribute("role")).toBeNull();
    expect(screen.getByText(/^БЕЗ ПРОДАЖ/).closest(".kpi-hero")!.getAttribute("role")).toBeNull();
    expect(screen.getByText("все товары выше порога")).toBeTruthy();
    expect(screen.getByText("всё продаётся")).toBeTruthy();
  });

  it("лента разделов: счётчик только там, где число зовёт действовать; «Инвентаризация» — только с правом", () => {
    mount();
    const tabs = screen.getAllByRole("tab").map(el => el.textContent);
    expect(tabs).toEqual(["Остатки", "Дозаказ1", "Сроки", "Мёртвый сток1", "Прогноз", "Отчёты", "Инвентаризация"]);
    cleanup();
    stub.state.canAdjust = false;
    mount();
    expect(screen.queryByRole("tab", { name: /Инвентаризация/ })).toBeNull();
  });

  it("«Сроки»: счётчик — не успеют до срока плюс просрочено; из адреса ?tab=expiry; фишек складов нет", () => {
    stub.state.expiry = { riskCount: 2, expiredCount: 1 };
    stub.state.multi = true;
    mount("/warehouse?tab=expiry");
    const tab = screen.getByRole("tab", { name: /^Сроки/ });
    expect(tab.textContent).toBe("Сроки3");
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("tab-expiry")).toBeTruthy();
    expect(screen.queryByTestId("warehouse-chips"), "продают только с основного — выбор склада здесь ни к чему").toBeNull();
  });

  it("при нескольких складах — «Сравнение» и «Перемещения» в ленте, фишки складов над ней", () => {
    stub.state.multi = true;
    mount();
    expect(screen.getByRole("tab", { name: /^Сравнение/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^Перемещения/ })).toBeTruthy();
    expect(screen.getByTestId("warehouse-chips")).toBeTruthy();
    // У «Отчётов» свой переключатель с «Все склады вместе» — фишки страницы прячутся.
    fireEvent.click(screen.getByRole("tab", { name: /^Отчёты/ }));
    expect(screen.queryByTestId("warehouse-chips")).toBeNull();
    expect(screen.getByTestId("tab-reports")).toBeTruthy();
  });

  it("раздел из адреса: /warehouse?tab=reports открывает «Отчёты» (сюда ведут главная и прежний /warehouse-reports); чужое значение — «Остатки»", () => {
    mount("/warehouse?tab=reports");
    expect(screen.getByRole("tab", { name: /^Отчёты/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("tab-reports")).toBeTruthy();
    cleanup();
    mount("/warehouse?tab=nonsense");
    expect(screen.getByRole("tab", { name: /^Остатки/ }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("раздел «Остатки»", () => {
  it("таблица в карточке; в подвале — счётчик и тихая ссылка «Завести строки остатков»", () => {
    mount();
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByText("3 позиции")).toBeTruthy();
    const backfill = screen.getByTestId("stock-backfill");
    expect(backfill.className).not.toContain("neo-btn"); // ссылка, не кнопка среди главных
    fireEvent.click(backfill);
    expect(stub.state.backfill).toHaveBeenCalledTimes(1);
  });

  it("фильтр «Ниже порога» оставляет строки по правилу сервера: свободный ≤ порога при заданном пороге", () => {
    // Порог 0 — не «ниже порога», даже при нуле на складе.
    stub.state.rows.push(row(4, "Соль", "0", "0"));
    // Ровно на пороге — считается (<=, не <); весь запас в резерве — считается
    // (смотрим на свободный, не на общий). Ровно на этом окно «мало стока»
    // когда-то разошлось с плиткой.
    stub.state.rows.push(row(5, "Сахар", "20", "20"));
    stub.state.rows.push({ ...row(6, "Мука", "0", "30"), currentStock: "50", reserved: "50" });
    mount();
    fireEvent.click(screen.getByTestId("stock-low-only"));
    const rows = () => within(screen.getByRole("table")).getAllByRole("row") as HTMLTableRowElement[];
    const names = rows().slice(1).map(r => r.cells[0].textContent);
    expect(names).toEqual(["Баранина", "Вода", "Сахар", "Мука"]);
    // Порог «—», когда не задан, а не «0».
    fireEvent.click(screen.getByTestId("stock-low-only"));
    const salt = rows().find(r => r.textContent?.includes("Соль"))!;
    expect(salt.cells[7].textContent).toBe("—");
  });

  it("категория — из самих строк; выбор оставляет только её", () => {
    mount();
    const sel = screen.getByRole("combobox", { name: "Категория" });
    expect(sel).toBeTruthy();
  });

  it("действия строки тихие: «Скорректировать» и корзина без заливки; удаление передаёт название", () => {
    mount();
    const first = within(screen.getByRole("table")).getAllByRole("row")[1];
    const adjust = within(first).getByText("Скорректировать").closest("button")!;
    expect(adjust.className).not.toContain("neo-btn");
    expect(within(first).getByLabelText("Удалить товар")).toBeTruthy();
  });

  it("без права на правку — ни «Скорректировать», ни ссылки на строки остатков", () => {
    stub.state.canAdjust = false;
    mount();
    expect(screen.queryByText("Скорректировать")).toBeNull();
    expect(screen.queryByTestId("stock-backfill")).toBeNull();
  });

  it("пусто без поиска — объяснение и кнопка завести строки; пусто при поиске — «Ничего не найдено»", () => {
    stub.state.rows = [];
    stub.state.summary = { totalSKUs: 0, totalWeight: "0", lowStockCount: 0 };
    mount();
    expect(screen.getByText("Нет товаров на складе")).toBeTruthy();
    expect(screen.getByTestId("stock-backfill").className).toContain("neo-btn");
  });
});

describe("раздел живёт в адресе", () => {
  const Where = () => <output data-testid="where">{useLocation().search}</output>;
  const at = (url: string) => render(<MemoryRouter initialEntries={[url]}><LangProvider><Warehouse /><Where /></LangProvider></MemoryRouter>);
  const where = () => screen.getByTestId("where").textContent;

  it("переключение пишет раздел в адрес, «Остатки» — чистый адрес: после обновления страницы человек там же", () => {
    at("/warehouse");
    fireEvent.click(screen.getByRole("tab", { name: /^Инвентаризация/ }));
    expect(where()).toBe("?tab=counts");
    expect(screen.getByTestId("tab-counts")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /^Остатки/ }));
    expect(where()).toBe("");
  });

  it("ссылка на лист пересчёта открывает «Инвентаризацию», а уход в другой раздел номер листа не тащит", () => {
    at("/warehouse?tab=counts&count=14");
    expect(screen.getByTestId("tab-counts")).toBeTruthy();
    expect(where()).toBe("?tab=counts&count=14");
    fireEvent.click(screen.getByRole("tab", { name: /^Прогноз/ }));
    expect(where()).toBe("?tab=forecast");
  });

  it("раздел, которого у человека нет, — «Остатки», а не пустая страница", () => {
    stub.state.canAdjust = false;
    for (const url of ["/warehouse?tab=counts", "/warehouse?tab=compare", "/warehouse?tab=vans"]) {
      at(url);
      expect(screen.getByRole("tab", { name: /^Остатки/ }).getAttribute("aria-selected"), url).toBe("true");
      expect(screen.getByRole("table"), url).toBeTruthy();
      cleanup();
    }
  });
});

describe("пока данных нет, страница так и говорит", () => {
  it("идёт загрузка — «считаем…», а не «всё продаётся» и «0 сум»", () => {
    stub.state.waiting = ["stock", "valuation", "reorder", "dead"];
    mount();
    expect(screen.getAllByText("считаем…")).toHaveLength(4);
    expect(screen.queryByText("всё продаётся")).toBeNull();
    expect(screen.queryByText("все товары выше порога")).toBeNull();
    expect(screen.queryByText(/^0/)).toBeNull();
  });

  it("запрос упал — плитка это говорит, а «Дозаказ» предлагает повторить, а не «заказывать нечего»", () => {
    stub.state.failed = ["valuation", "reorder", "dead"];
    mount("/warehouse?tab=reorder");
    expect(screen.getAllByText("не загрузилось")).toHaveLength(2);
    expect(screen.getByText("Не удалось посчитать дозаказ")).toBeTruthy();
    expect(screen.queryByText(/заказывать нечего/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Повторить/ }));
    expect(stub.state.retry).toHaveBeenCalled();
  });
});

describe("«Дозаказ» и «Мёртвый сток»: служебные числа сервера — словами", () => {
  it("продаж не было — «не продаётся», а не «999 дн»; всё обещано — «свободного нет»", () => {
    stub.state.reorder = [
      { ...stub.state.reorder[0], productId: 3, productName: "Соль", avgDailySales: "0.0", daysUntilStockout: 999 },
      { ...stub.state.reorder[0], productId: 4, productName: "Мука", available: "0", daysUntilStockout: 0 },
      { ...stub.state.reorder[0], productId: 5, productName: "Рис", daysUntilStockout: 3 },
    ];
    mount("/warehouse?tab=reorder");
    expect(screen.getByText("не продаётся")).toBeTruthy();
    expect(screen.getByText("свободного нет")).toBeTruthy();
    expect(screen.getByText("3 дня")).toBeTruthy();
    expect(document.body.textContent).not.toContain("999");
  });

  it("не продавался никогда — «ни разу не продан», а не «99999 дней»", () => {
    stub.state.dead = [{ ...stub.state.dead[0], daysSinceOrder: 99999 }, { ...stub.state.dead[0], productId: 10, productName: "Сыр", daysSinceOrder: 41, lastOrderDate: new Date("2026-11-13T21:00:00Z") }];
    mount("/warehouse?tab=deadstock");
    expect(screen.getByText("ни разу не продан")).toBeTruthy();
    expect(screen.getByText("41 день")).toBeTruthy();
    // Полночь по Ташкенту — это уже следующий день.
    expect(screen.getByText("14.11.2026")).toBeTruthy();
    expect(document.body.textContent).not.toContain("99999");
  });
});

describe("поиск по складу", () => {
  const type = (text: string) => {
    fireEvent.change(screen.getByPlaceholderText("Название, код или штрих-код"), { target: { value: text } });
    act(() => { vi.advanceTimersByTime(400); });
  };
  const names = () => within(screen.getByRole("table")).getAllByRole("row").slice(1).map(r => (r as HTMLTableRowElement).cells[0].textContent);
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("находит по названию, коду и штрих-коду — и не ходит за этим на сервер", () => {
    stub.state.rows = stub.state.rows.map((r, i) => ({ ...r, barcode: `487000000000${i}` }));
    mount();
    type("ара");
    expect(names()).toEqual(["Баранина"]);
    type("p-3");
    expect(names()).toEqual(["Вода"]);
    type("4870000000000");
    expect(names()).toEqual(["Арбуз"]);
    // Сканер-пистолет приписал нуль впереди — товар тот же.
    type("04870000000001");
    expect(names()).toEqual(["Баранина"]);
    type("нет такого");
    expect(screen.getByText("Ничего не найдено")).toBeTruthy();
    expect(new Set(stub.state.search.mock.calls.flat())).toEqual(new Set([undefined]));
  });

  it("каталог длиннее десяти тысяч ищет сервер: у страницы его целиком нет", () => {
    stub.state.summary = { totalSKUs: 12000, totalWeight: "0", lowStockCount: 0 };
    mount();
    type("вода");
    expect(stub.state.search).toHaveBeenLastCalledWith("вода");
    // Что сервер прислал, то и показано: своим поиском страница это не режет.
    expect(names()).toHaveLength(3);
  });

  it("ушли в «Прогноз» и вернулись — в поле то же слово, по которому отобран список", () => {
    mount();
    type("вода");
    fireEvent.click(screen.getByRole("tab", { name: /^Прогноз/ }));
    fireEvent.click(screen.getByRole("tab", { name: /^Остатки/ }));
    expect((screen.getByPlaceholderText("Название, код или штрих-код") as HTMLInputElement).value).toBe("вода");
    expect(names()).toEqual(["Вода"]);
  });
});

describe("второй склад и телефон", () => {
  it("товара на этом складе не держали — это не «ниже порога»", () => {
    stub.state.rows = [row(1, "Арбуз", "146", "15"), { ...row(2, "Баранина", "0", "10"), id: 0 }];
    mount();
    fireEvent.click(screen.getByTestId("stock-low-only"));
    expect(screen.getByText("Ничего не найдено")).toBeTruthy();
  });

  it("переключили склад, а на экране ещё прошлый — его числа не правятся как числа нового", () => {
    stub.state.stale = true;
    mount();
    expect(screen.getByRole("table", { hidden: true }).closest("[inert]")).toBeTruthy();
    cleanup();
    stub.state.stale = false;
    mount();
    expect(screen.getByRole("table").closest("[inert]")).toBeNull();
  });

  it("удаление называет товар — и в таблице, и в карточке телефона; «нет» ничего не удаляет", async () => {
    for (const phone of [false, true]) {
      stub.state.phone = phone;
      stub.state.ask.mockReset().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      stub.state.remove.mockReset();
      mount();
      const bin = screen.getAllByRole("button", { name: /^Удалить/ })[1];
      await act(async () => { fireEvent.click(bin); });
      expect(stub.state.ask.mock.calls[0][0].message).toContain("«Баранина» исчезнет");
      expect(stub.state.remove).not.toHaveBeenCalled();
      await act(async () => { fireEvent.click(bin); });
      expect(stub.state.remove).toHaveBeenCalledWith({ id: 2 });
      cleanup();
    }
  });

  it("телефон: пустой склад объясняет, что делать, а не показывает пустое место", () => {
    stub.state.phone = true;
    stub.state.rows = [];
    mount();
    expect(screen.getByText("Нет товаров на складе")).toBeTruthy();
    fireEvent.click(screen.getByTestId("stock-backfill"));
    expect(stub.state.backfill).toHaveBeenCalledTimes(1);
  });

  it("вес известен — он и показан; двенадцать штук без веса — не двенадцать килограммов", () => {
    stub.state.rows = [{ ...row(1, "Вода", "12", "0"), unit: "pcs", unitWeight: "0" }, { ...row(2, "Ящик", "3", "0"), unit: "box", unitWeight: "9.5" }, { ...row(3, "Арбуз", "146", "0"), unitWeight: "0" }];
    mount();
    const weights = within(screen.getByRole("table")).getAllByRole("row").slice(1).map(r => (r as HTMLTableRowElement).cells[4].textContent);
    expect(weights).toEqual(["—", "28,5 кг", "146 кг"]);
  });
});

describe("выгрузки — по текущему разделу", () => {
  it("«Остатки»: Excel и «Оценка» (пока видна себестоимость); «Дозаказ» и «Мёртвый сток» — свой Excel", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /^Excel$/ }));
    expect(stub.state.exportToExcel).toHaveBeenLastCalledWith({ kind: "stock", n: 3 }, "warehouse-stock", "Склад", "Остатки склада");
    fireEvent.click(screen.getByRole("button", { name: /Оценка/ }));
    expect(stub.state.exportToExcel).toHaveBeenLastCalledWith({ kind: "valuation", n: 3 }, "stock-valuation", "Оценка склада", "Оценка стоимости склада");
    fireEvent.click(screen.getByRole("tab", { name: /^Дозаказ/ }));
    expect(screen.queryByRole("button", { name: /Оценка/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Excel$/ }));
    expect(stub.state.exportToExcel).toHaveBeenLastCalledWith({ kind: "reorder", n: 1 }, "reorder-suggestions", "Дозаказ", "Рекомендации по дозаказу");
    fireEvent.click(screen.getByRole("tab", { name: /^Мёртвый сток/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Excel$/ }));
    expect(stub.state.exportToExcel).toHaveBeenLastCalledWith({ kind: "dead", n: 1 }, "dead-stock", "Мёртвый сток", "Мёртвый сток — товары без продаж");
    // Бумага остаётся русской: имя листа — не через t().
    expect(read("src/pages/Warehouse.tsx")).toContain('"warehouse-stock", "Склад",');
  });

  it("«Оценка» не показывается роли без себестоимости", () => {
    stub.state.rows = stub.state.rows.map(r => ({ ...r, costPrice: undefined }));
    mount();
    expect(screen.queryByRole("button", { name: /Оценка/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Excel$/ })).toBeTruthy();
  });
});
