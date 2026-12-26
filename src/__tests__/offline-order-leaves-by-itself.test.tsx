// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";

/**
 * Заказ, сохранённый без связи, уходит сам.
 *
 * Очередь читалась один раз, при запуске программы. Агент оформлял заказ в
 * подсобке, выходил на улицу — связь вернулась, а заказ лежал, пока человек не
 * откроет «Офлайн» или не перезагрузит страницу. Магазин ждал товар, о котором
 * склад не знал.
 *
 * Нарочные поломки (каждая роняет свой тест): убрать onQueueChange; убрать
 * повтор раз в минуту; убрать visibilitychange; вернуть running в сам хук;
 * считать попыткой конец сессии; ждать молчащий сервер без предела.
 */
const h = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  answer: null as null | (() => unknown),
  user: { id: 11, role: "agent" },
}));
vi.mock("@/providers/trpc", () => ({ trpc: { order: { create: { useMutation: () => ({
  mutateAsync: async (p: Record<string, unknown>) => { h.sent.push(p); return await h.answer?.() ?? { id: 1 }; },
}) } } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));

type Row = Record<string, unknown> & { localId: number };
let rows: Row[] = [];
let nextId = 1;
function request<T>(compute: () => T) {
  const req: { result?: T; error?: unknown; onsuccess?: () => void; onerror?: () => void } = {};
  queueMicrotask(() => { try { req.result = compute(); req.onsuccess?.(); } catch (e) { req.error = e; req.onerror?.(); } });
  return req;
}
const store = {
  add: (v: Record<string, unknown>) => request(() => { rows.push({ ...v, localId: nextId }); return nextId++; }),
  getAll: () => request(() => rows.slice()),
  get: (id: number) => request(() => rows.find(r => r.localId === id)),
  put: (v: Row) => request(() => { rows = rows.map(r => r.localId === v.localId ? v : r); }),
  delete: (id: number) => request(() => { rows = rows.filter(r => r.localId !== id); }),
};
const setOnline = (on: boolean) => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: on });
  window.dispatchEvent(new Event(on ? "online" : "offline"));
};
const settle = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  rows = []; nextId = 1; h.sent.length = 0; h.answer = null;
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = {
    open: () => request(() => ({ createObjectStore: () => store, transaction: () => ({ objectStore: () => store }) })),
  };
});
afterEach(() => { cleanup(); setOnline(true); vi.useRealTimers(); });

const { savePendingOrder } = await import("@/pages/OfflineOrders.helpers");
const { RETRY_MS, SILENCE_MS, useOfflineSync } = await import("@/hooks/useOfflineSync");

const order = { shopId: 5, items: [{ productId: 7, quantity: "2" }], idempotencyKey: "k-1" };
const save = async (o: Record<string, unknown> = order) => { await act(() => savePendingOrder(o, 11).then(() => {})); await settle(); };
const keys = () => h.sent.map(o => o.idempotencyKey);
const pass = async (ms: number) => { act(() => { vi.advanceTimersByTime(ms); }); await settle(); };
const refuse = (code: string) => () => { throw Object.assign(new Error("Товар снят с продажи"), { data: { code } }); };
const lost = () => { throw new TypeError("Failed to fetch"); };

describe("заказ без связи", () => {
  it("связь вернулась — уходит сам, хотя сохранён уже после запуска программы", async () => {
    renderHook(() => useOfflineSync());
    await settle();
    act(() => setOnline(false));
    await save();
    expect(h.sent).toHaveLength(0);
    act(() => setOnline(true));
    await settle();
    expect(keys()).toEqual(["k-1"]);
    expect(rows).toHaveLength(0);
  });

  it("значок связи горит, а запрос не доезжает — ещё раз через минуту, с тем же ключом", async () => {
    h.answer = lost;
    renderHook(() => useOfflineSync());
    await save();
    expect(keys()).toEqual(["k-1"]);
    expect(rows[0].attempts, "обрыв засчитан как отказ").toBeUndefined();
    h.answer = null;
    await pass(RETRY_MS);
    expect(keys()).toEqual(["k-1", "k-1"]);
    expect(rows).toHaveLength(0);
    await pass(RETRY_MS * 3);
    expect(h.sent, "ушедший заказ продолжает уходить").toHaveLength(2);
  });

  it("телефон достали из кармана — сразу, не дожидаясь минуты", async () => {
    h.answer = lost;
    renderHook(() => useOfflineSync());
    await save();
    h.answer = null;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(rows).toHaveLength(0);
  });

  it("сервер молчит — проход кончается, и следующий отправляет", async () => {
    h.answer = () => new Promise(() => {});
    renderHook(() => useOfflineSync());
    await save();
    await pass(SILENCE_MS);
    h.answer = null;
    await pass(RETRY_MS);
    expect(keys()).toEqual(["k-1", "k-1"]);
    expect(rows).toHaveLength(0);
  });

  it("открыт экран «Офлайн», где очередь вторая, — заказ уходит один раз", async () => {
    renderHook(() => { useOfflineSync(); useOfflineSync(); });
    await save();
    expect(keys()).toEqual(["k-1"]);
  });

  it("закончилась сессия — это не отказ по заказу: попытка не тратится, остальные ждут", async () => {
    act(() => setOnline(false));
    renderHook(() => useOfflineSync());
    await save(); await save({ ...order, idempotencyKey: "k-2" });
    h.answer = refuse("UNAUTHORIZED");
    act(() => setOnline(true));
    await settle();
    expect(keys()).toEqual(["k-1"]);
    expect(rows.map(r => r.attempts)).toEqual([undefined, undefined]);
  });

  it("сервер отказал трижды — показан человеку с причиной и больше не крутится", async () => {
    h.answer = refuse("INTERNAL_SERVER_ERROR");
    renderHook(() => useOfflineSync());
    await save();
    await pass(RETRY_MS); await pass(RETRY_MS);
    expect(rows[0]).toMatchObject({ attempts: 3, lastError: "Товар снят с продажи" });
    await pass(RETRY_MS * 5);
    expect(h.sent).toHaveLength(3);
  });
});
