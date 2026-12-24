// @vitest-environment jsdom
/**
 * Завершение заказа: что именно уходит на сервер.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 *   • Магазин вернул две штуки из пяти, причину не выбрали, денег не дал.
 *     Возврат узнавали по причине или по «довезли 0» — и не узнавали: заказ
 *     закрывался доставленным целиком, весь — магазину в долг.
 *   • Ключ повтора принадлежал окну. В списке окно одно на все заказы: ключ
 *     неудавшегося первого уходил со вторым, сервер отвечал «это повтор» — и
 *     деньги второго не записывались.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import type { ReactNode } from "react";
import { LangProvider } from "@/i18n";

type Sent = [string, { orderId?: number; id?: number; status?: string; payment?: { idempotencyKey: string; paidAmount: string } }];
const h = vi.hoisted(() => ({ sent: [] as unknown[], fail: null as Error | null, notify: { success: vi.fn(), error: vi.fn() }, refreshed: vi.fn() }));
vi.mock("@/lib/toast", () => ({ notify: h.notify }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => h.refreshed }));
vi.mock("@/providers/trpc", () => {
  const write = (name: string) => ({
    useMutation: () => ({ isPending: false, mutate: () => {}, mutateAsync: async (input: unknown) => { h.sent.push([name, input]); if (h.fail) throw h.fail; return { success: true }; } }),
  });
  return { trpc: { order: { updateStatus: write("status"), recordPartialDelivery: write("delivery"), recordDeliveryAndPayment: write("both") } } };
});

const { useCompletionFlow } = await import("@/hooks/useCompletionFlow");
const wrapper = ({ children }: { children: ReactNode }) => <LangProvider>{children}</LangProvider>;
const flow = (orderId = 1) => renderHook((p: { orderId: number }) => useCompletionFlow(p), { wrapper, initialProps: { orderId } });
const sent = () => h.sent as Sent[];
const items = [{ itemId: 5, deliveredQuantity: 3 }, { itemId: 6, deliveredQuantity: 2 }];

beforeEach(() => { h.sent.length = 0; h.fail = null; h.notify.success.mockClear(); h.notify.error.mockClear(); h.refreshed.mockClear(); });
afterEach(cleanup);

describe("завершение заказа", () => {
  it("возврат без причины и без оплаты записан как возврат", async () => {
    const { result } = flow();
    await act(async () => { await result.current.handleCompletionSave({ items, hasReturns: true, paidAmount: "0", paymentMethod: "cash" }, "delivered"); });
    expect(sent().map(s => s[0])).toEqual(["delivery", "status"]);
    expect(sent()[0][1]).toEqual({ orderId: 1, items });
  });

  it("без возврата и оплаты — только статус; с оплатой — доставка и деньги одной записью", async () => {
    const { result } = flow();
    await act(async () => { await result.current.handleCompletionSave({ items, hasReturns: false, paidAmount: "0" }, "delivered"); });
    expect(sent().map(s => s[0])).toEqual(["status"]);
    h.sent.length = 0;
    await act(async () => { await result.current.handleCompletionSave({ items, hasReturns: true, paidAmount: "500", paymentMethod: "card" }, "delivered"); });
    expect(sent()[0]).toMatchObject(["both", { orderId: 1, deliveredItems: items, payment: { paidAmount: "500", method: "card" } }]);
  });

  it("ключ: тот же заказ и сумма — тот же, другая сумма, другой заказ или новый успех — другой", async () => {
    const { result, rerender } = flow(1);
    const save = async (paidAmount: string) => {
      let ok: boolean | undefined;
      await act(async () => { ok = await result.current.handleCompletionSave({ items, hasReturns: false, paidAmount, paymentMethod: "cash" }, "delivered"); });
      return { ok, key: sent().filter(s => s[0] === "both").at(-1)![1].payment!.idempotencyKey };
    };
    h.fail = new Error("Failed to fetch");
    const first = await save("500");
    expect(first.ok).toBe(false);
    // Ответ мог потеряться уже после записи: экран перечитывает, что на самом деле.
    expect(h.refreshed).toHaveBeenCalled();
    expect(h.notify.error).toHaveBeenCalledTimes(1);
    expect((await save("500")).key).toBe(first.key);
    const other = await save("700");
    expect(other.key).not.toBe(first.key);
    rerender({ orderId: 2 });
    const second = await save("700");
    expect(second.key, "деньги второго заказа ушли бы с ключом первого").not.toBe(other.key);
    h.fail = null;
    expect((await save("700")).ok).toBe(true);
    expect((await save("700")).key).not.toBe(second.key);
  });
});
