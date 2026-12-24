// @vitest-environment jsdom
/**
 * Деньги набирают с разрядами: «150 000», «150.000», «1.250.000».
 *
 * Общее поле чисел видело в точке дробь, и оплата «150.000» записывалась как
 * сто пятьдесят сум. Здесь закреплено, что денежное поле отдаёт форме готовое
 * число, а показывает — набранное, пока набирают, и число с разрядами после.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SumInput } from "@/components/ui/SumInput";
import { QuantityInput, DecimalInput } from "@/components/ui/DecimalInput";
import { PercentField } from "@/components/price-lists/PercentField";
import { parseSum, sumText, sumView } from "@/lib/decimal-input";
import { normalizeSum } from "@/lib/grid-nav";
import { pasteRange, rowFromProduct } from "@/lib/arrival-sheet";

vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }), useTranslate: () => (ru: string) => ru }));
afterEach(cleanup);

const plain = (s: string) => s.replace(/[\u00A0\u202F]/g, " ");
const field = () => screen.getByTestId("f") as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

describe("разбор суммы", () => {
  it.each([
    ["150.000", "150000"], ["1.250.000", "1250000"], ["1 250 000", "1250000"], ["50,000", "50000"],
    ["5000,50", "5000.5"], ["12.5", "12.5"], ["0,125", "0.125"], ["", ""],
  ])("«%s» → «%s»", (raw, out) => expect(sumText(raw)).toBe(out));

  it("непонятное не превращается в ноль — его назовёт проверка формы", () => {
    expect(sumText("1.2.3")).toBe("1.2.3");
    expect(parseSum("1.2.3")).toBeNaN();
  });

  it("минус читается только там, где он разрешён", () => {
    expect(sumText("−50.000", true)).toBe("-50000");
    expect(sumText("-", true)).toBe("-");
    expect(plain(sumView("-50000"))).toBe("-50 000");
  });

  it("столбец денег из Excel — тем же правилом, количество — как было", () => {
    expect(normalizeSum("12.500")).toBe("12500");
    expect(normalizeSum("12 500,00")).toBe("12500");
    expect(normalizeSum("нет")).toBeNull();
    const row = rowFromProduct({ id: 1, name: "Сахар" });
    const [out] = pasteRange([row], 0, "quantity", [["2.500", "12.500", "15.000"]]);
    expect([out.quantity, out.costPrice, out.sellingPrice]).toEqual(["2.500", "12500", "15000"]);
  });
});

function Money({ start = "", signed, onOut }: { start?: string; signed?: boolean; onOut?: (v: string) => void }) {
  const [v, setV] = useState(start);
  return (
    <>
      <SumInput data-testid="f" value={v} signed={signed} onValueChange={x => { setV(x); onOut?.(x); }} />
      <button onClick={() => setV("900000")}>Вся сумма</button>
    </>
  );
}

describe("денежное поле", () => {
  it("пока набирают — набранное, форме — число, после — число с разрядами", () => {
    const out = vi.fn();
    render(<Money onOut={out} />);
    type("150.000");
    expect(out).toHaveBeenLastCalledWith("150000");
    expect(field().value).toBe("150.000");
    fireEvent.blur(field());
    expect(plain(field().value)).toBe("150 000");
  });

  it("правка уже показанного числа не теряет разряды", () => {
    const out = vi.fn();
    render(<Money start="150000.00" onOut={out} />);
    expect(plain(field().value)).toBe("150 000");
    type(field().value + "0");
    expect(out).toHaveBeenLastCalledWith("1500000");
  });

  it("кнопка «Вся сумма» видна в поле сразу, даже если в нём печатали", () => {
    render(<Money />);
    type("5");
    fireEvent.click(screen.getByText("Вся сумма"));
    expect(plain(field().value)).toBe("900 000");
  });

  it("буквы не попадают в поле, минус — только с разрешения", () => {
    const out = vi.fn();
    const { unmount } = render(<Money onOut={out} />);
    type("-12а5");
    expect(out).toHaveBeenLastCalledWith("125");
    unmount();
    render(<Money signed onOut={out} />);
    type("-125");
    expect(out).toHaveBeenLastCalledWith("-125");
  });
});

describe("поле количества, где хранят число", () => {
  function Qty({ max = 100 }: { max?: number }) {
    const [n, setN] = useState(0);
    return <><QuantityInput data-testid="f" value={n} onValueChange={v => setN(Math.min(v, max))} /><output>{n}</output></>;
  }

  it("«0,5» набирается по знаку: ноль и запятая не пропадают", () => {
    render(<Qty />);
    type("0"); expect(field().value).toBe("0");
    type("0,"); expect(field().value).toBe("0.");
    type("0,5"); expect(field().value).toBe("0.5");
    expect(screen.getByRole("status").textContent).toBe("0.5");
  });

  it("больше разрешённого — показывается разрешённое", () => {
    render(<Qty max={10} />);
    type("99");
    expect(field().value).toBe("10");
  });

  it("недописанная дробь «12.» на выходе из поля становится числом", () => {
    const out = vi.fn();
    render(<DecimalInput data-testid="f" value="12." onValueChange={out} />);
    fireEvent.blur(field());
    expect(out).toHaveBeenCalledWith("12");
  });
});

describe("скидка и наценка", () => {
  function Pct({ start = "" }: { start?: string }) {
    const [v, setV] = useState(start);
    return <><PercentField label="Правило, %" value={v} onValueChange={setV} data-testid="f" /><output>{v}</output></>;
  }
  const out = () => screen.getByRole("status").textContent;

  it("скидка — словом: на цифровой клавиатуре iPhone минуса нет", () => {
    render(<Pct />);
    fireEvent.click(screen.getByText("Скидка"));
    type("7");
    expect(out()).toBe("-7");
    fireEvent.click(screen.getByText("Наценка"));
    expect(out()).toBe("7");
  });

  it("поле очистили — выбранная сторона остаётся", () => {
    render(<Pct start="-7" />);
    type("");
    expect(out()).toBe("");
    type("5");
    expect(out()).toBe("-5");
  });

  it("набранный или вставленный минус по-прежнему работает, и длинный тоже", () => {
    render(<Pct />);
    fireEvent.click(screen.getByText("Наценка"));
    type("−7");
    expect(out()).toBe("-7");
  });
});
