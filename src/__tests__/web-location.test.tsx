/** @vitest-environment jsdom */
/**
 * Место из браузера: без уточнения он отвечает по вышкам. В кишлаке это километр:
 * магазин ложился на карту не там, где стоит, а точку агента сервер не брал ни на
 * карту, ни в проверку визита (точнее двухсот метров — api/services/visit-stay).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => vi.fn());
vi.mock("@/providers/trpc", () => ({ trpc: { agent: { saveLocation: { useMutation: () => ({ mutate: saved }) } } } }));
vi.mock("@/i18n", () => ({ useTranslate: () => (ru: string) => ru }));

import { ShopPointButton } from "@/components/shops/ShopPointButton";
import { PING_MS, pingNow, useLocationPing } from "@/hooks/useLocationPing";

const read = (file: string) => readFileSync(resolve(__dirname, "../..", file), "utf8");
/** Порог сервера — из самого сервера: разойдутся, и точки снова пойдут мимо карты. */
const SERVER_M = Number(read("api/services/visit-stay.ts").match(/MAX_ACCURACY_M = (\d+)/)?.[1]);

const at = (accuracy: number, lat = 41.55) => ({ coords: { latitude: lat, longitude: 60.63, accuracy }, timestamp: Date.now() }) as GeolocationPosition;
const no = (code: number) => ({ code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: "" }) as GeolocationPositionError;

/**
 * Телефон: чем отвечает по вышкам и чем — со спутников.
 *
 * Помнит последнее место, как браузер: моложе maximumAge — отдаёт его же, не
 * глядя на просьбу о точности. Без этого проверка не видела, что «спутники»
 * возвращают ту же точку по вышкам, найденную секунду назад.
 */
let asked: PositionOptions[] = [];
let rough: GeolocationPosition | GeolocationPositionError;
let sharp: GeolocationPosition | GeolocationPositionError;
let remembered: GeolocationPosition | null = null;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T06:00:00Z") });
  localStorage.clear();
  saved.mockClear();
  asked = [];
  remembered = null;
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback, fix: PositionOptions) => {
        asked.push(fix);
        const recent = remembered && Date.now() - remembered.timestamp < (fix.maximumAge ?? 0) ? remembered : null;
        const answer = recent ?? (fix.enableHighAccuracy ? sharp : rough);
        if ("coords" in answer) { remembered = answer; ok(answer); } else fail(answer);
      },
    },
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("точка агента", () => {
  it("в городе вышек хватает: спутники не включаются", () => {
    rough = at(SERVER_M); sharp = at(5);
    renderHook(() => useLocationPing(true, 7));
    expect(asked).toHaveLength(1);
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ accuracy: String(SERVER_M) }));
  });

  it("вышло хуже, чем берёт сервер, — спрашиваются спутники, уходит лучшее", () => {
    rough = at(SERVER_M + 1); sharp = at(8);
    renderHook(() => useLocationPing(true, 7));
    expect(asked.map(a => a.enableHighAccuracy)).toEqual([false, true]);
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ accuracy: "8" }));
  });

  it("под крышей спутников нет — уходит то, что есть", () => {
    rough = at(900); sharp = no(3);
    renderHook(() => useLocationPing(true, 7));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ accuracy: "900" }));
  });

  it("вышки не ответили вовсе — место находят спутники", () => {
    rough = no(3); sharp = at(12);
    renderHook(() => useLocationPing(true, 7));
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ accuracy: "12" }));
  });

  it("места нет совсем — спутники раз в десять минут, а не каждую: это батарея", () => {
    rough = no(2); sharp = no(3);
    const satellites = () => asked.filter(a => a.enableHighAccuracy).length;
    renderHook(() => useLocationPing(true, 7));
    act(() => { vi.advanceTimersByTime(PING_MS - 1000); });
    expect(asked.length, "дешёвый вопрос по вышкам — каждую минуту").toBeGreaterThan(5);
    expect(satellites()).toBe(1);

    // Визит — другое дело: его место нужно сейчас.
    pingNow();
    expect(satellites()).toBe(2);

    act(() => { vi.advanceTimersByTime(1000); });
    expect(satellites()).toBe(3);
    expect(saved).not.toHaveBeenCalled();
  });

  it("отказали — больше не спрашивает: ни через десять минут, ни с отметкой визита", () => {
    rough = no(1); sharp = at(5);
    renderHook(() => useLocationPing(true, 7));
    act(() => { vi.advanceTimersByTime(PING_MS * 2); });
    pingNow();
    expect(asked).toHaveLength(1);
    expect(saved).not.toHaveBeenCalled();
  });

  it("отмечен визит — точка сразу и со спутников, хотя десяти минут не прошло", () => {
    rough = at(40); sharp = at(6, 41.56);
    localStorage.setItem("gps_last_ping:7", String(Date.now() - 60_000));
    renderHook(() => useLocationPing(true, 7));
    expect(asked).toHaveLength(0);
    pingNow();
    expect(asked).toEqual([expect.objectContaining({ enableHighAccuracy: true })]);
    expect(saved).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lat: "41.56", accuracy: "6" }));
  });

  it("отметили, пока очередная точка ещё ищется, — точка визита уходит следом, а не теряется", () => {
    const waiting: PositionCallback[] = [];
    vi.spyOn(navigator.geolocation, "getCurrentPosition").mockImplementation((ok, _no, fix) => { asked.push(fix!); waiting.push(ok); });
    renderHook(() => useLocationPing(true, 7));
    pingNow();
    pingNow();
    expect(asked).toHaveLength(1);
    waiting[0](at(40));
    expect(asked.map(a => a.enableHighAccuracy)).toEqual([false, true]);
    waiting[1](at(6, 41.56));
    expect(asked).toHaveLength(2);
    expect(saved.mock.calls.map(([point]) => (point as { accuracy: string }).accuracy)).toEqual(["40", "6"]);
  });

  it("о точке визита экран «GPS» говорит заранее", () => {
    expect(read("src/pages/AgentGps.tsx")).toContain("и когда вы отмечаете визит");
  });

  it("за директором не следят: с его отметкой точка не уходит", () => {
    rough = at(40); sharp = at(6);
    renderHook(() => useLocationPing(false, 1));
    pingNow();
    expect(asked).toHaveLength(0);
  });

  it("каждая отметка визита в браузере зовёт точку", () => {
    for (const file of ["components/phone/PhonePlan.tsx", "pages/AgentPlans.tsx", "pages/AgentDashboard.tsx", "pages/MerchandiserVisit.tsx"]) {
      expect(read(`src/${file}`), file).toContain("pingNow()");
    }
  });
});

describe("место нового магазина", () => {
  const button = () => screen.getByRole("button");

  it("спрашиваются спутники и только свежее место", () => {
    sharp = at(12);
    const onTake = vi.fn();
    render(<ShopPointButton point={null} onTake={onTake} />);
    fireEvent.click(button());
    expect(asked).toEqual([{ enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 }]);
    expect(onTake).toHaveBeenCalledExactlyOnceWith({ lat: "41.55000000", lng: "60.63000000", accuracy: 12 });
  });

  it("километр в сторону местом магазина не становится — и сказано почему", () => {
    sharp = at(1400);
    const onTake = vi.fn();
    render(<ShopPointButton point={null} onTake={onTake} />);
    fireEvent.click(button());
    expect(onTake).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("±1400 м");
  });

  it("не разрешено и не нашлось — разные слова", () => {
    sharp = no(1);
    render(<ShopPointButton point={null} onTake={vi.fn()} />);
    fireEvent.click(button());
    expect(screen.getByRole("alert").textContent).toContain("не разрешено");
    sharp = no(2);
    fireEvent.click(button());
    expect(screen.getByRole("alert").textContent).toContain("не нашлось");
  });

  it("снято — видно, с какой точностью", () => {
    render(<ShopPointButton point={{ lat: "41.5", lng: "60.6", accuracy: 9 }} onTake={vi.fn()} />);
    expect(button().textContent).toContain("Место найдено, точность ±9 м");
  });
});
