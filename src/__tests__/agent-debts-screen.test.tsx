// @vitest-environment jsdom
/**
 * «Мои долги»: что ещё просить у магазина, а что уже взято и ждёт кассы.
 *
 * Деньги, взятые курьером наличными, у офиса остаются долгом, пока касса их не
 * приняла. Агент видел их как обычный долг и ехал просить второй раз.
 *
 * Нарочная поломка (каждая роняет свой тест):
 *   · убрать `{ withCash: true }` — «просит и наличные»;
 *   · показывать «Принять оплату» всегда — «просить нечего — нет и кнопки»;
 *   · считать магазины по всем строкам — «1 магазин».
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

const state = vi.hoisted(() => ({ rows: [] as unknown[], asked: [] as unknown[] }));
vi.mock("@/providers/trpc", () => ({
  trpc: {
    agent: { myDebts: { useQuery: (input: unknown) => { state.asked.push(input); return { data: state.rows, isLoading: false, isLoadingError: false, refetch: () => {} }; } } },
    order: { recordPartialPayment: { useMutation: () => ({ mutate: () => {}, isPending: false }) } },
  },
}));
vi.mock("@/i18n", () => ({ useLang: () => ({ lang: "ru" }) }));
vi.mock("react-router", () => ({ useNavigate: () => () => {} }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => `${v} сум` }) }));
vi.mock("@/hooks/useOrderCacheSync", () => ({ useInvalidateOrderCaches: () => () => {} }));

const { default: AgentDebts } = await import("@/pages/AgentDebts");

const debt = (orderId: number, shopName: string, over: Record<string, unknown> = {}) => ({
  orderId, orderNumber: `№${orderId}`, paymentMethod: "debt", status: "delivered", createdAt: "2026-12-20T09:00:00.000Z",
  shopId: orderId, shopName, shopPhone: "+998901112233", shopAddress: null, total: "1000", paid: "0", returned: "0", owed: "1000", inHand: "0", remaining: "1000", ...over,
});
afterEach(() => { cleanup(); state.rows = []; state.asked = []; });

describe("«Мои долги»", () => {
  it("взятое наличными названо отдельно, и во второй раз его не просят", () => {
    state.rows = [
      debt(1, "Деньги у курьера", { inHand: "1000", remaining: "0" }),
      debt(2, "Часть у курьера", { inHand: "400", remaining: "600" }),
    ];
    render(<AgentDebts />);
    expect(state.asked[0]).toEqual({ withCash: true });
    expect(screen.getByText("600 сум · 1 магазин")).toBeTruthy();
    expect(screen.getByTestId("debts-in-hand").textContent).toBe("Ещё 1400 сум взято наличными, касса пока не приняла");

    // Где деньги уже взяты — в конце, без «Принять оплату», но с суммой.
    const cards = screen.getAllByTestId("agent-debt-card");
    expect(cards.map(c => c.textContent?.includes("Деньги у курьера"))).toEqual([false, true]);
    expect(within(cards[0]).getByTestId("collect-2")).toBeTruthy();
    expect(within(cards[0]).getByTestId("debt-note-2").textContent).toBe("Ещё 400 сум взято наличными, ждёт кассы");
    expect(within(cards[1]).queryByTestId("collect-1")).toBeNull();
    expect(cards[1].textContent).toContain("1000 сум");
    expect(within(cards[1]).getByTestId("debt-note-1").textContent).toBe("Деньги уже взяты наличными, ждут кассы");
  });

  it("возврат товара объясняет, почему долг меньше заказа", () => {
    state.rows = [debt(3, "Барака", { returned: "300", owed: "700", remaining: "700" })];
    render(<AgentDebts />);
    expect(screen.getByText("из 1000 сум")).toBeTruthy();
    expect(screen.getByTestId("debt-note-3").textContent).toBe("Вернули товара на 300 сум");
    expect(screen.queryByTestId("debts-in-hand")).toBeNull();
  });

  it("обычный долг — без пояснений; долгов нет — так и сказано", () => {
    state.rows = [debt(4, "Нур")];
    const view = render(<AgentDebts />);
    expect(screen.queryByTestId("debt-note-4")).toBeNull();
    view.unmount();
    state.rows = [];
    render(<AgentDebts />);
    expect(screen.getByText("Долгов нет")).toBeTruthy();
  });
});
