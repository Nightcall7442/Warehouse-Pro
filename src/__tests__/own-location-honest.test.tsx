// @vitest-environment jsdom
/**
 * «Геолокация» в браузере: «отправлена» — когда ответил сервер.
 *
 * Было: «успешно отправлена» появлялось, едва браузер находил место, — без
 * связи и при отказе сервера тоже. А время последней точки было одно на весь
 * браузер: за общим компьютером второй агент не слал своих и видел чужое.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";

type Opts = { onSuccess: (r: unknown, v: { recordedAt?: string }) => void; onError: (e: Error) => void };
const h = vi.hoisted(() => ({ opts: null as null | Opts, sent: [] as Array<{ recordedAt?: string }>, user: 10 }));
vi.mock("@/providers/trpc", () => ({
  trpc: { agent: { saveLocation: { useMutation: (o: Opts) => { h.opts = o; return { mutate: (v: { recordedAt?: string }) => { h.sent.push(v); }, isPending: false }; } } } },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: h.user, role: "agent" } }) }));
vi.mock("@/lib/error-text", () => ({ errorText: (e: Error) => e.message }));

import { LangProvider } from "@/i18n";
import AgentGps from "@/pages/AgentGps";
import { getLastPing, useLocationPing } from "@/hooks/useLocationPing";

beforeEach(() => {
  localStorage.clear(); h.sent = []; h.user = 10;
  Object.defineProperty(window.navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: 41.3, longitude: 69.24, accuracy: 12 }, timestamp: Date.now() }) },
  });
});
afterEach(cleanup);

describe("«Поделиться геолокацией»", () => {
  const send = () => { render(<LangProvider><AgentGps /></LangProvider>); fireEvent.click(screen.getByText("Поделиться геолокацией")); };
  const text = () => document.body.textContent;

  it("пока сервер молчит — «Отправляем…», ответил — «отправлена»", () => {
    send();
    expect(h.sent).toHaveLength(1);
    expect(text()).toContain("Отправляем…");
    expect(text()).not.toContain("успешно отправлена");
    act(() => h.opts!.onSuccess({}, h.sent[0]));
    expect(text()).toContain("Геолокация успешно отправлена");
  });

  it("сервер отказал или связи нет — сказано, что место не отправлено, и почему", () => {
    send();
    act(() => h.opts!.onError(new Error("Слишком много запросов")));
    expect(text()).toContain("Место определено, но не отправлено: Слишком много запросов");
    expect(text()).not.toContain("успешно отправлена");
    expect((screen.getByRole("button", { name: /Поделиться геолокацией/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("точка раз в десять минут — своя у каждого", () => {
  const work = (userId: number) => renderHook(() => useLocationPing(true, userId));
  it("за тем же компьютером сел другой — его точка уходит сразу, а не через десять минут", () => {
    const first = work(10);
    act(() => h.opts!.onSuccess({}, h.sent[0]));
    first.unmount();
    work(10).unmount();
    expect(h.sent, "тот же человек послал вторую точку подряд").toHaveLength(1);
    work(11);
    expect(h.sent).toHaveLength(2);
    expect(getLastPing(10)).toBeGreaterThan(0);
    expect(getLastPing(11)).toBeNull();
  });

  it("точку отправила соседняя вкладка — эта молчит", () => {
    localStorage.setItem("gps_last_ping:12", String(Date.now()));
    work(12);
    expect(h.sent).toHaveLength(0);
  });
});
