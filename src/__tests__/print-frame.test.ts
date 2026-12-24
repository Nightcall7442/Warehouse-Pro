// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const h = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ notify: { error: h.error, success: vi.fn(), info: vi.fn() } }));

import { printDocument, printElement, printReceiptHtml, printSimpleReport } from "@/lib/print";
import { exportToPDF } from "@/lib/export";
import { printLabels } from "@/lib/documents";
import { reconciliationHtml } from "@/lib/reconciliation-print";

/**
 * Документ уходит на печать из рамки на странице.
 *
 * ── Жалоба владельца, 23.12.2026 ────────────────────────────────────────────
 *
 * «При печати накладных пустое окно», в адресе — about:blank#blocked. Документ
 * писали в новое окно, а браузер мог открыть его не связанным с сайтом — тогда
 * писать некуда. Отчёты и акты к тому же запускали печать скриптом внутри
 * документа, а такие скрипты сайт не выполняет. Подробно — в lib/print.ts.
 *
 * jsdom не показывает документ в рамке и не печатает, поэтому print подменён:
 * здесь проверяется то, что делает программа, — а не то, как браузер рисует лист.
 */
const frames = () => [...document.querySelectorAll("iframe")];
const frame = () => frames()[0];
/** Подменить печать в рамке и дождаться, пока программа её запустит. */
async function printedOnce(onPrint: () => void = () => {}) {
  const print = vi.fn(onPrint);
  Object.defineProperty(frame().contentWindow!, "print", { value: print, configurable: true });
  await vi.waitFor(() => expect(print).toHaveBeenCalled());
  return print;
}

beforeEach(() => {
  h.error.mockClear();
  document.body.innerHTML = "";
  document.title = "Warehouse Pro";
});

describe("печать из рамки", () => {
  it("новое окно не открывается, документ в рамке целиком, печать запускается сама и один раз", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    printDocument("<!DOCTYPE html><html><body><h1>Накладная № 7</h1></body></html>");
    expect(frame().srcdoc).toBe("<!DOCTYPE html><html><body><h1>Накладная № 7</h1></body></html>");
    const print = await printedOnce();
    await new Promise(r => setTimeout(r, 30));
    expect(print).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(h.error).not.toHaveBeenCalled();
  });

  it("рамка за краем экрана и не мешает; после печати документ в ней остаётся видимым", async () => {
    printDocument("<p>накладная</p>");
    const looks = () => {
      expect(frame().style.left).toBe("-10000px");
      expect(frame().hasAttribute("inert")).toBe(true);
      // display:none и нулевые размеры часть браузеров печатает пустым листом.
      expect(frame().style.display).not.toBe("none");
      expect(frame().style.visibility).not.toBe("hidden");
      expect(frame().style.width).toBe("210mm");
    };
    looks();
    await printedOnce();
    // iPhone и Android рисуют листы уже после print(): прятать рамку рано.
    looks();
  });

  it("имя файла — от документа, а заголовок вкладки возвращается", async () => {
    printDocument("<p>накладная</p>");
    frame().contentDocument!.title = "Накладные — 3 заказ(ов)";
    let during = "";
    await printedOnce(() => { during = document.title; });
    expect(during).toBe("Накладные — 3 заказ(ов)");
    expect(document.title).toBe("Warehouse Pro");
  });

  it("следующая печать заменяет прошлый документ, а не копит рамки", async () => {
    printDocument("<p>первая</p>");
    printDocument("<p>вторая</p>");
    expect(frames()).toHaveLength(1);
    expect(frame().srcdoc).toBe("<p>вторая</p>");
    // Нажали дважды подряд: первая рамка уже снята, и жалобы на браузер быть не должно.
    await printedOnce();
    await new Promise(r => setTimeout(r, 30));
    expect(h.error).not.toHaveBeenCalled();
  });

  it("печать не запускается внутри load: иначе Chrome берёт имя файла от вкладки", async () => {
    printDocument("<p>накладная</p>");
    const print = vi.fn();
    Object.defineProperty(frame().contentWindow!, "print", { value: print, configurable: true });
    frame().dispatchEvent(new Event("load"));
    expect(print).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(print).toHaveBeenCalled());
  });

  it("браузер без печати получает объяснение, а не тишину", async () => {
    printDocument("<p>накладная</p>");
    Object.defineProperty(frame().contentWindow!, "print", { value: undefined, configurable: true });
    await vi.waitFor(() => expect(h.error).toHaveBeenCalledTimes(1));
    expect(h.error.mock.calls[0][0]).toMatch(/не умеет печатать/);
  });
});

/**
 * Логотип лежит в хранилище. Не отвечает оно — рамка «грузится» минутами, и
 * «Печать» выглядит сломанной: нажали, а окна печати нет.
 */
describe("картинка документа не отвечает", () => {
  afterEach(() => { vi.useRealTimers(); });
  const hung = () => {
    vi.useFakeTimers();
    printDocument('<h1>Накладная № 7</h1><img src="https://storage.example/logo.png">');
    const w = frame().contentWindow!;
    const print = vi.fn(), stop = vi.fn();
    Object.defineProperty(w, "print", { value: print, configurable: true });
    Object.defineProperty(w, "stop", { value: stop, configurable: true });
    return { print, stop };
  };

  it("через шесть секунд печатаем без неё, прервав загрузку", async () => {
    const { print, stop } = hung();
    frame().onload = null;                      // событие load так и не пришло
    await vi.advanceTimersByTimeAsync(5_900);
    expect(print).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    // Порядок важен: печать во время загрузки Chrome откладывает до её конца.
    expect(stop.mock.invocationCallOrder[0]).toBeLessThan(print.mock.invocationCallOrder[0]);
    expect(print).toHaveBeenCalledTimes(1);
    expect(h.error).not.toHaveBeenCalled();
  });

  it("картинки успели — печать одна, а не вторая вдогонку", async () => {
    const { print, stop } = hung();
    frame().dispatchEvent(new Event("load"));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(print).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
  });

  it("за это время нажали «Печать» ещё раз — первый документ не печатается", async () => {
    const { print } = hung();
    frame().onload = null;
    printDocument("<p>вторая</p>");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(print).not.toHaveBeenCalled();
  });
});

describe("в документах нет скриптов: сайт их не выполняет", () => {
  const cases: Array<[string, () => void]> = [
    ["чек", () => printReceiptHtml("<html><body>чек</body></html>")],
    ["расходный ордер", () => { document.body.innerHTML = '<div id="order">Расходный ордер</div>'; printElement("order", "Расходный ордер"); }],
    ["список должников", () => printSimpleReport({ title: "Должники", headers: ["Магазин", "Долг"], rows: [["Альфа", "100"]] })],
    ["отчёт в PDF", () => exportToPDF("Отчёт", "<p>тело</p>")],
    ["этикетки", () => printLabels([{ name: "Печенье", code: "P-1", price: "1000", currency: "сум" }])],
    ["акт сверки", () => printDocument(reconciliationHtml({
      shop: { name: "Альфа", ownerName: null, taxId: null, address: null }, company: { name: "ООО Ромашка" },
      period: { from: "", to: "" }, opening: 0, rows: [], totals: { debit: 0, credit: 0 }, closing: 0, currency: "сум", inWords: true,
    }))],
  ];
  it.each(cases)("%s", (_name, run) => {
    run();
    expect(frame().srcdoc.length).toBeGreaterThan(20);
    expect(frame().srcdoc).not.toMatch(/<script/i);
  });
});
