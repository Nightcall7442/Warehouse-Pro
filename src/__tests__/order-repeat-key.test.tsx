// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { LangProvider } from "@/i18n";
import { forgetKey, repeatKey } from "@/lib/repeat-key";

/**
 * Нажали ещё раз после обрыва — второй заказ не создаётся.
 *
 * Заказ дошёл, ответ потерялся. Окно быстрого заказа ключа повтора не слало, и
 * второе «Создать заказ» заводило второй заказ — магазину везли дважды. У
 * мастера ключ был один на всё время, пока он открыт: выбрали после обрыва
 * другой магазин — сервер молча отдавал первый заказ как созданный.
 *
 * Нарочные поломки (каждая роняет свой тест): убрать idempotencyKey из окна;
 * помнить один последний ключ; держать ключи в памяти экрана; не забывать ключ
 * после ответа; считать ключ по списку цен магазина, а не по выбору человека;
 * не сбрасывать список цен при смене магазина.
 */
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const h = vi.hoisted(() => ({
  sent: [] as Array<{ shopId: number; discount: string; priceListId?: number | null; idempotencyKey?: string }>,
  answer: null as null | { onSuccess: (r: object, sent: object) => void; onError: (e: Error, sent: object) => void },
  lists: null as null | { current: { id: number } | null; lists: Array<{ id: number; name: string; markupPct: null }> },
  said: [] as string[],
}));

vi.mock("@/providers/trpc", () => ({ trpc: {
  agent: { availableShops: { useQuery: () => ({ data: [
    { id: 1, name: "Хумо", ownerName: null, district: null, city: null, debt: "0.00" },
    { id: 2, name: "Барака", ownerName: null, district: null, city: null, debt: "0.00" },
  ] }) } },
  product: { listAll: { useQuery: () => ({ data: [{ id: 7, code: "A-1", barcode: null, name: "Печенье", unitPrice: "12000.00", available: "50" }] }) } },
  priceList: { forShop: { useQuery: () => ({ data: h.lists ?? undefined }) } },
  order: { create: { useMutation: (opts: NonNullable<typeof h.answer>) => {
    h.answer = opts;
    return { mutate: (p: (typeof h.sent)[number]) => { h.sent.push(p); }, isPending: false };
  } } },
} }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: 1, role: "ceo" } }) }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ symbol: "сум", fmt: (v: unknown) => String(v) }) }));
vi.mock("@/components/PremiumSelect", () => ({
  PremiumSelect: ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) => (
    <select value={value} onChange={e => onChange(e.target.value)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  ),
}));
vi.mock("@/lib/toast", () => {
  const say = (m: string) => { h.said.push(m); };
  return { notify: { error: say, success: say, info: say } };
});

const { QuickOrderModal } = await import("@/components/orders/QuickOrderModal");

beforeEach(() => { localStorage.clear(); h.sent.length = 0; h.said.length = 0; h.lists = { current: null, lists: [] }; });

const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const last = () => h.sent[h.sent.length - 1];
const lost = () => act(() => { h.answer!.onError(new Error("Failed to fetch"), last()); });
const answered = (r: object) => act(() => { h.answer!.onSuccess({ orderNumber: "№150", held: false, idempotent: false, ...r }, last()); });
const key = (n: number) => h.sent[n].idempotencyKey;

describe("окно быстрого заказа", () => {
  const onOpenChange = vi.fn();
  const win = () => <LangProvider><QuickOrderModal open onOpenChange={onOpenChange} /></LangProvider>;
  let view: ReturnType<typeof render>;
  beforeEach(() => { onOpenChange.mockClear(); view = render(win()); });
  const collect = (shop: RegExp) => { press(shop); press(/Печенье/); press(/^Далее$/); };
  const create = () => press(/Создать заказ/);

  it("ответ потерялся, нажали ещё раз — тот же ключ, и сказано, что второго не будет", () => {
    collect(/Хумо/); create(); lost();
    expect(h.said).toEqual(["Сервер не ответил. Нажмите ещё раз: второй заказ не создастся"]);
    create();
    expect(key(0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(key(1)).toBe(key(0));
  });

  it("после обрыва окно закрыли и собрали то же самое заново — ключ прежний", () => {
    collect(/Хумо/); create(); lost();
    view.unmount();
    render(win());
    collect(/Хумо/); create();
    expect(key(1)).toBe(key(0));
  });

  it("после обрыва взяли другой магазин — другой заказ; вернулись к первому — первый ключ", () => {
    collect(/Хумо/); create(); lost();
    press(/^Назад$/); press(/Барака/); press(/^Далее$/); create(); lost();
    press(/^Назад$/); press(/Хумо/); press(/^Далее$/); create();
    expect(h.sent.map(o => o.shopId)).toEqual([1, 2, 1]);
    expect(key(1)).not.toBe(key(0));
    expect(key(2)).toBe(key(0));
  });

  it("заказ создан — точно такой же следом будет новым", () => {
    collect(/Хумо/); create(); answered({});
    collect(/Хумо/); create();
    expect({ ...h.sent[1], idempotencyKey: "" }).toEqual({ ...h.sent[0], idempotencyKey: "" });
    expect(key(1)).not.toBe(key(0));
  });

  it("сервер узнал повтор — так и сказано: второго нет", () => {
    collect(/Хумо/); create(); lost(); create(); answered({ idempotent: true });
    expect(h.said[1]).toBe("Заказ №150 уже создан прошлым нажатием, второй не заводим");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("прошлый заказ успели отменить — окно остаётся, следующее нажатие создаёт новый", () => {
    collect(/Хумо/); create(); lost(); create(); answered({ idempotent: true, cancelled: true });
    expect(h.said[1]).toContain("его уже отменили");
    expect(onOpenChange).not.toHaveBeenCalled();
    create();
    expect(key(2)).not.toBe(key(0));
  });

  it("список цен магазина пришёл позже нажатия — ключ от этого не меняется", () => {
    h.lists = null;
    collect(/Хумо/); create(); lost();
    h.lists = { current: { id: 4 }, lists: [{ id: 4, name: "Опт", markupPct: null }] };
    view.rerender(win());
    create();
    expect(h.sent.map(o => o.priceListId)).toEqual([null, 4]);
    expect(key(1)).toBe(key(0));
  });

  it("список цен, выбранный одному магазину, другому не достаётся — ни сменой, ни следующим заказом", () => {
    h.lists = { current: null, lists: [{ id: 9, name: "Особый", markupPct: null }] };
    const pick = () => fireEvent.change(screen.getByRole("combobox"), { target: { value: "9" } });
    press(/Хумо/); pick(); press(/Барака/); press(/Печенье/); press(/^Далее$/); create(); answered({});
    press(/Хумо/); pick(); press(/Печенье/); press(/^Далее$/); create(); answered({});
    collect(/Барака/); create();
    expect(h.sent.map(o => o.priceListId)).toEqual([null, 9, null]);
  });

  it("связи нет — не отправлено и сказано: на паузе заказ уехал бы уже после закрытия окна", () => {
    collect(/Хумо/);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    create();
    expect(h.sent).toHaveLength(0);
    expect(h.said[0]).toContain("Связи нет, заказ не отправлен");
  });
});

describe("ключ — у содержимого заказа", () => {
  const order = (quantity: number) => ({ shopId: 1, items: [{ productId: 7, quantity }] });

  it("то же — тот же, поправили — другой, вернули — прежний, ответили — новый", () => {
    const first = repeatKey(1, order(2));
    expect(repeatKey(1, order(2))).toBe(first);
    const fixed = repeatKey(1, order(3));
    expect(fixed).not.toBe(first);
    expect(repeatKey(1, order(2)), "вернули как было — а заказ уже мог дойти").toBe(first);
    forgetKey(1, fixed);
    expect(repeatKey(1, order(3))).not.toBe(fixed);
    expect(repeatKey(1, order(2)), "ответили про один, забыли все").toBe(first);
  });

  it("у каждого, кто входит на этом компьютере, — свой", () => {
    expect(repeatKey(2, order(2))).not.toBe(repeatKey(1, order(2)));
  });

  it("завтрашний такой же заказ — новый", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-25T05:00:00Z") });
    const today = repeatKey(1, order(2));
    vi.setSystemTime(Date.parse("2026-12-26T04:00:00Z"));
    expect(repeatKey(1, order(2))).not.toBe(today);
  });

  it("приватное окно: хранилища нет — помнит, пока вкладка жива", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("QuotaExceededError"); });
    const first = repeatKey(3, order(2));
    expect(repeatKey(3, order(2))).toBe(first);
    forgetKey(3, first);
    expect(repeatKey(3, order(2))).not.toBe(first);
  });
});
