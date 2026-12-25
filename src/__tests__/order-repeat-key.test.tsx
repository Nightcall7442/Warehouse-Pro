// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, renderHook, act } from "@testing-library/react";
import { LangProvider } from "@/i18n";
import { useRepeatKey } from "@/hooks/useRepeatKey";

/**
 * Нажали ещё раз после обрыва — второй заказ не создаётся.
 *
 * Заказ дошёл, ответ потерялся. Окно быстрого заказа ключа повтора не слало,
 * и второе «Создать заказ» заводило второй заказ — магазину везли дважды. У
 * мастера ключ был один на всё время, пока он открыт: выбрали после обрыва
 * другой магазин — сервер молча отдавал первый заказ как созданный.
 *
 * Нарочные поломки (каждая роняет свой тест): убрать idempotencyKey из окна;
 * сделать ключ одним на всё время; не забывать его после успеха.
 */
afterEach(cleanup);

const h = vi.hoisted(() => ({
  sent: [] as Array<{ shopId: number; discount: string; idempotencyKey?: string }>,
  answer: null as null | { onSuccess: (r: object) => void; onError: (e: Error) => void },
}));

vi.mock("@/providers/trpc", () => ({ trpc: {
  agent: { availableShops: { useQuery: () => ({ data: [
    { id: 1, name: "Хумо", ownerName: null, district: null, city: null, debt: "0.00" },
    { id: 2, name: "Барака", ownerName: null, district: null, city: null, debt: "0.00" },
  ] }) } },
  product: { listAll: { useQuery: () => ({ data: [{ id: 7, code: "A-1", barcode: null, name: "Печенье", unitPrice: "12000.00", available: "50" }] }) } },
  priceList: { forShop: { useQuery: () => ({ data: { current: null, lists: [] } }) } },
  order: { create: { useMutation: (opts: NonNullable<typeof h.answer>) => {
    h.answer = opts;
    return { mutate: (p: (typeof h.sent)[number]) => { h.sent.push(p); }, isPending: false };
  } } },
} }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "ceo" } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "сум", fmt: (v: unknown) => String(v) }) }));
vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const { QuickOrderModal } = await import("@/components/orders/QuickOrderModal");

const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const lost = () => act(() => { h.answer!.onError(new Error("Нет связи")); });
const key = (n: number) => h.sent[n].idempotencyKey;

describe("окно быстрого заказа", () => {
  beforeEach(() => {
    h.sent.length = 0;
    render(<LangProvider><QuickOrderModal open onOpenChange={() => {}} /></LangProvider>);
  });
  const collect = (shop: RegExp) => { press(shop); press(/Печенье/); press(/^Далее$/); };

  it("ответ потерялся, нажали ещё раз — тот же ключ", () => {
    collect(/Хумо/);
    press(/Создать заказ/);
    lost();
    press(/Создать заказ/);
    expect(key(0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(key(1)).toBe(key(0));
  });

  it("после обрыва взяли другой магазин — это другой заказ", () => {
    collect(/Хумо/);
    press(/Создать заказ/);
    lost();
    press(/^Назад$/);
    press(/Барака/);
    press(/^Далее$/);
    press(/Создать заказ/);
    expect(h.sent.map(o => o.shopId)).toEqual([1, 2]);
    expect(key(1)).not.toBe(key(0));
  });

  it("заказ создан — точно такой же следом будет новым", () => {
    collect(/Хумо/);
    press(/Создать заказ/);
    act(() => { h.answer!.onSuccess({ held: false }); });
    collect(/Хумо/);
    press(/Создать заказ/);
    expect({ ...h.sent[1], idempotencyKey: "" }).toEqual({ ...h.sent[0], idempotencyKey: "" });
    expect(key(1)).not.toBe(key(0));
  });
});

it("ключ — у содержимого: то же самое — тот же, поправили — другой, ушло — новый", () => {
  const { result } = renderHook(() => useRepeatKey());
  const first = result.current.keyOf({ shopId: 1, items: [{ productId: 7, quantity: 2 }] });
  expect(result.current.keyOf({ shopId: 1, items: [{ productId: 7, quantity: 2 }] })).toBe(first);
  const fixed = result.current.keyOf({ shopId: 1, items: [{ productId: 7, quantity: 3 }] });
  expect(fixed).not.toBe(first);
  result.current.sent();
  expect(result.current.keyOf({ shopId: 1, items: [{ productId: 7, quantity: 3 }] })).not.toBe(fixed);
});
