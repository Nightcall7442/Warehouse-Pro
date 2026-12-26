// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import { loadCart, addToCart } from "@/lib/catalog-cart";

/**
 * Заказ из мастера не теряется и не двоится, какой бы ни была связь.
 *
 * Значок связи горит, а запрос не доезжает — в подсобке магазина это обычное
 * дело. Мастер верил значку: показывал ошибку, и заказ оставался неоформленным,
 * пока агент не нажмёт ещё раз. Теперь без ответа он ложится в ту же очередь,
 * что и совсем без связи, с тем же ключом повтора.
 *
 * Нарочные поломки (каждая роняет свой тест): убрать терпение; звать later на
 * любой отказ; не проверять queued в onSuccess; не забывать ключ после очереди;
 * вернуть супервайзера на /agent.
 */
const h = vi.hoisted(() => ({
  user: { id: 1, role: "agent" } as { id: number; role: string },
  sent: [] as Array<{ shopId: number; idempotencyKey: string }>,
  answer: null as null | { onSuccess: (r: object, sent: object) => void; onError: (e: unknown, sent: object) => void },
  queue: vi.fn(),
  said: [] as string[],
}));
vi.mock("@/providers/trpc", () => ({ trpc: { order: { create: { useMutation: (opts: NonNullable<typeof h.answer>) => {
  h.answer = opts;
  return { mutate: (p: (typeof h.sent)[number]) => { h.sent.push(p); }, isPending: false };
} } } } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));
vi.mock("@/pages/OfflineOrders.helpers", () => ({ savePendingOrder: (...a: unknown[]) => h.queue(...a) }));
vi.mock("@/lib/toast", () => {
  const say = (m: string) => { h.said.push(m); };
  return { notify: { error: say, success: say, info: say } };
});
const { PATIENCE_MS, useSendOrder } = await import("@/hooks/useSendOrder");

const ORDER = { shopId: 5, items: [{ productId: 7, quantity: "2" }] };
function Wizard() {
  const { send, sending } = useSendOrder(true);
  const go = useNavigate();
  return <><button disabled={sending} onClick={() => send(ORDER, { shopName: "Барака", total: 20000 })}>Подтвердить</button><button onClick={() => go("/catalog")}>Каталог</button></>;
}
const Where = () => <output>{useLocation().pathname}</output>;
const open = () => render(
  <MemoryRouter initialEntries={["/orders/new/review"]}><Where /><Routes>
    <Route path="/orders/new/review" element={<Wizard />} /><Route path="*" element={null} />
  </Routes></MemoryRouter>,
);
const busy = () => (screen.getByText("Подтвердить") as HTMLButtonElement).disabled;
const where = () => screen.getByRole("status").textContent;
const press = (name = "Подтвердить") => fireEvent.click(screen.getByText(name));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const last = () => h.sent[h.sent.length - 1];
const fail = async (e: unknown, sent = last()) => { act(() => h.answer!.onError(e, sent)); await wait(0); };
const ok = async (r: object = {}, sent = last()) => { act(() => h.answer!.onSuccess({ orderNumber: "№150", held: false, ...r }, sent)); await wait(0); };
const refusal = (message: string) => Object.assign(new Error(message), { name: "TRPCClientError", data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, lang: "ru" } });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  h.user = { id: 1, role: "agent" };
  h.sent.length = 0; h.said.length = 0;
  h.queue.mockReset().mockResolvedValue(1);
  addToCart(1, { productId: 7, productName: "Молоко", unitPrice: "10000.00", available: "40", unit: "pcs", unitWeight: 1 }, 2);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("ответа нет", () => {
  it("запрос не доехал — заказ в очереди с тем же ключом, агент идёт дальше", async () => {
    open(); press();
    await fail(new TypeError("Failed to fetch"));
    expect(h.queue).toHaveBeenCalledExactlyOnceWith({ ...ORDER, idempotencyKey: h.sent[0].idempotencyKey, shopName: "Барака", total: 20000 }, 1);
    expect(h.said).toEqual(["Заказ сохранён и уйдёт сам, когда появится связь"]);
    expect(where()).toBe("/agent");
    expect(loadCart(1), "полная корзина толкает на второй заказ").toEqual([]);
  });

  it("сервер молчит — дольше десяти секунд агент не ждёт", async () => {
    open(); press();
    expect(busy(), "второе касание ушло бы вторым запросом").toBe(true);
    await wait(PATIENCE_MS - 1);
    expect(h.queue).not.toHaveBeenCalled();
    await wait(1);
    expect(h.queue).toHaveBeenCalledOnce();
    expect(where()).toBe("/agent");
  });

  it("ответ пришёл, когда заказ уже в очереди, — второго сообщения и перехода нет", async () => {
    open(); press();
    await wait(PATIENCE_MS);
    await ok();
    await fail(new TypeError("Failed to fetch"));
    expect(h.queue).toHaveBeenCalledOnce();
    expect(h.said).toHaveLength(1);
  });

  it("поздний отказ про отложенный заказ — тоже молча: о нём скажет очередь, с именем магазина", async () => {
    open(); press();
    await wait(PATIENCE_MS);
    await fail(refusal("Недостаточно товара"));
    expect(h.said).toEqual(["Заказ сохранён и уйдёт сам, когда появится связь"]);
  });

  it("сервер перезапускается — это тоже «нет ответа», а не отказ", async () => {
    open(); press();
    await fail(Object.assign(new Error("База перезапускается"), { data: { code: "SERVICE_UNAVAILABLE" } }));
    expect(h.queue).toHaveBeenCalledOnce();
  });

  it("совсем без связи запрос и не уходит", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    open(); press(); await wait(0);
    expect(h.sent).toHaveLength(0);
    expect(h.queue).toHaveBeenCalledOnce();
    expect(where()).toBe("/agent");
  });

  it("заказ лёг в очередь — точно такой же следом получает свой ключ", async () => {
    open(); press(); await fail(new TypeError("Failed to fetch")); cleanup();
    open(); press();
    expect(h.sent[1].idempotencyKey).not.toBe(h.sent[0].idempotencyKey);
  });

  it("очередь недоступна (приватное окно) — остаёмся, ещё раз — тот же ключ", async () => {
    h.queue.mockRejectedValue(new Error("нет хранилища"));
    open(); press(); await fail(new TypeError("Failed to fetch"));
    expect(where()).toBe("/orders/new/review");
    expect(h.said[0]).toContain("сохранить заказ в браузере не вышло");
    expect(busy(), "кнопка так и осталась «Отправка…»").toBe(false);
    press();
    expect(h.sent[1].idempotencyKey).toBe(h.sent[0].idempotencyKey);
  });
});

describe("ответ есть", () => {
  it("отказ по существу остаётся на экране: такой заказ надо поправить", async () => {
    open(); press();
    await fail(refusal("Недостаточно товара"));
    await wait(PATIENCE_MS);
    expect(h.queue).not.toHaveBeenCalled();
    expect(h.said).toEqual(["Недостаточно товара"]);
    expect(busy()).toBe(false);
    expect(where()).toBe("/orders/new/review");
  });

  it("телефон выгрузил вкладку, пока заказ был в пути, — повтор из черновика с тем же ключом", () => {
    open(); press(); cleanup();
    open(); press();
    expect(h.sent[1].idempotencyKey).toBe(h.sent[0].idempotencyKey);
  });

  it("прошлый заказ отменили — остаёмся, следующее нажатие создаёт новый", async () => {
    open(); press(); await ok({ idempotent: true, cancelled: true });
    expect(where()).toBe("/orders/new/review");
    press();
    expect(h.sent[1].idempotencyKey).not.toBe(h.sent[0].idempotencyKey);
  });

  it("ушли с мастера, пока заказ в пути, — обратно не дёргает", async () => {
    open(); press();
    const sent = last();
    press("Каталог");
    await ok({}, sent);
    expect(where()).toBe("/catalog");
    expect(loadCart(1)).toEqual([]);
  });

  it.each([["agent", "/agent"], ["merchandiser", "/agent"], ["supervisor", "/orders"], ["ceo", "/orders"], ["operator", "/orders"]])(
    "после заказа %s попадает туда, куда ему можно: %s", async (role, path) => {
      h.user = { id: 1, role };
      open(); press(); await ok();
      expect(where()).toBe(path);
    });
});
