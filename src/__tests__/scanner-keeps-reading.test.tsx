// @vitest-environment jsdom
/**
 * Окно сканера с «живой» камерой: подменены камера и BarcodeDetector.
 *
 * Что было не так:
 *   · «много подряд» читало только ПЕРВЫЙ код. После него экран-хозяин
 *     перерисовывался, onScan становился новой стрелкой, эффект камеры
 *     перезапускался — а признак «читаем» обратно никто не ставил: картинка
 *     шла, коды — нет. Приёмка, заказ и инвентаризация;
 *   · то же после «руками» → «камера»;
 *   · отказ в доступе к камере писался в слое камеры, а окно в тот же миг
 *     переключалось на ручной ввод — причины человек не видел;
 *   · закрыли окно, пока браузер спрашивал разрешение, — камера оставалась
 *     включённой.
 *
 * Нарочная поломка: вернуть onScan в зависимости эффекта камеры.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, act } from "@testing-library/react";
import { useState } from "react";
import { LangProvider } from "@/i18n";

const cam = vi.hoisted(() => ({ frame: [] as string[], stopped: 0, ask: null as null | (() => Promise<unknown>) }));
const stream = () => ({ getTracks: () => [{ stop: () => { cam.stopped++; } }] });

vi.hoisted(() => {
  (globalThis as unknown as { window: Record<string, unknown> }).window.BarcodeDetector = class {
    detect() { const c = cam.frame.shift(); return Promise.resolve(c ? [{ rawValue: c }] : []); }
  };
});

const { BarcodeScanner } = await import("@/components/BarcodeScanner");

beforeEach(() => {
  localStorage.setItem("lang", "ru");
  cam.frame = []; cam.stopped = 0; cam.ask = async () => stream();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => cam.ask!() } });
  Object.defineProperty(HTMLMediaElement.prototype, "readyState", { configurable: true, get: () => 4 });
  HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event("playing"))); return Promise.resolve(); };
});
afterEach(cleanup);

function Till({ onClose = () => {} }: { onClose?: () => void }) {
  const [got, setGot] = useState<string[]>([]);
  return (
    <LangProvider>
      <BarcodeScanner continuous onScan={c => setGot(g => [...g, c])} onClose={onClose} label="Сканируйте товары" />
      <pre data-testid="got">{got.join(",")}</pre>
    </LangProvider>
  );
}
const got = () => screen.getByTestId("got").textContent;

describe("сканер читает дальше первого кода", () => {
  it("много подряд: второй и третий коды тоже доходят", async () => {
    render(<Till />);
    cam.frame.push("111");
    await waitFor(() => expect(got()).toBe("111"));
    cam.frame.push("222");
    await waitFor(() => expect(got()).toBe("111,222"));
    cam.frame.push("333");
    await waitFor(() => expect(got()).toBe("111,222,333"));
  });
});

describe("окно сканера: камера и ручной ввод", () => {
  it("«Вручную» → «Камера»: снова читает", async () => {
    render(<Till />);
    fireEvent.click(screen.getByText("Вручную"));
    fireEvent.click(screen.getByText("Камера"));
    cam.frame.push("777");
    await waitFor(() => expect(got()).toBe("777"));
  });

  it("одна коробка в кадре не считается десять раз", async () => {
    render(<Till />);
    cam.frame.push("111", "111", "111", "111");
    await waitFor(() => expect(cam.frame).toEqual([]));
    await new Promise(r => setTimeout(r, 60));
    expect(got()).toBe("111");
  });

  it("камеру не дали — видно почему, и код можно ввести", async () => {
    cam.ask = () => Promise.reject(new Error("NotAllowedError"));
    render(<Till />);
    await waitFor(() => expect(screen.getByTestId("scanner-why").textContent).toContain("Нет доступа к камере"));
    const code = screen.getByTestId("scanner-code") as HTMLInputElement;
    fireEvent.change(code, { target: { value: " A-1 " } });
    fireEvent.keyDown(code, { key: "Enter" });
    expect(got()).toBe("A-1");
    expect(code.value).toBe("");
  });

  it("закрыли, пока спрашивали разрешение, — камера не остаётся включённой", async () => {
    let allow!: (s: unknown) => void;
    cam.ask = () => new Promise(r => { allow = r; });
    const { unmount } = render(<Till />);
    await act(async () => { await Promise.resolve(); });
    unmount();
    allow(stream());
    await waitFor(() => expect(cam.stopped).toBe(1));
  });

  it("закрытое окно выключает камеру", async () => {
    const { unmount } = render(<Till />);
    cam.frame.push("111");
    await waitFor(() => expect(got()).toBe("111"));
    unmount();
    expect(cam.stopped).toBe(1);
  });
});
