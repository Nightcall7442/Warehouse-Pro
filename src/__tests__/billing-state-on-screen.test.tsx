// @vitest-environment jsdom
/**
 * Карточка состояния в «Биллинге»: что написано про срок и сумму.
 *
 * Что было не так:
 *   · у кончившегося пробного не было даты конца — экран брал дату оплаченного
 *     срока, а её у пробного нет;
 *   · оплаченный тариф без даты конца калитка пускает как бессрочный
 *     (contracts/subscription-access.ts), а экран красным писал «истекла»;
 *   · по-узбекски дата печаталась как «2027 M01 4».
 *
 * Нарочная поломка: вернуть endsAt = trialActive ? trialEndsAt : planExpiresAt
 * либо убрать месяцы из bizDateText.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { priceForTenant } from "@contracts/pricing";

const state = vi.hoisted(() => ({ lang: "ru", billing: {} as Record<string, unknown> }));

vi.mock("@/i18n", () => ({
  useLang: () => ({ lang: state.lang, t: (k: string) => k }),
  useTranslate: () => (ru: string, uz: string) => (state.lang === "uz" ? uz : ru),
}));
vi.mock("@/lib/toast", () => ({ notify: { success: () => {}, error: () => {} } }));
vi.mock("@/providers/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    billing: {
      status: { useQuery: () => ({ data: state.billing, isLoading: false, isLoadingError: false, refetch: () => {} }) },
      requestUpgrade: { useMutation: (o: { onSuccess: (d: { notified: boolean }) => void }) => ({ isPending: false, mutate: () => o.onSuccess({ notified: true }) }) },
      requestExtra: { useMutation: () => ({ isPending: false, mutate: () => {} }) },
    },
  },
}));

const { default: BillingPage } = await import("@/pages/Billing");

const END = "2027-01-04T09:00:00Z";
const status = (plan: string, over: Record<string, unknown>) => {
  const pricing = priceForTenant(plan, 7, new Date("2026-12-23T09:00:00Z"));
  return {
    plan, effectivePlan: pricing.plan, planNameRu: plan === "trial" ? "Пробный" : "Стандарт", planNameUz: plan === "trial" ? "Trial" : "Standart",
    price: pricing.monthly, pricing, fieldUsers: 7, fieldByRole: { agent: 5, courier: 2, merchandiser: 0 }, plans: [],
    trialEndsAt: null, planExpiresAt: null, trialActive: false, isExpired: false, daysLeft: 12,
    extra: { users: 0, products: 0, priceMonthly: 0 }, ...over,
  };
};
const main = () => document.body.textContent!.replace(/\s+/g, " ");

beforeEach(() => { state.lang = "ru"; });
afterEach(cleanup);

describe("«Биллинг»: состояние подписки", () => {
  it("пробный: сколько осталось, до какого числа, бесплатно", () => {
    state.billing = status("trial", { trialActive: true, trialEndsAt: END });
    render(<BillingPage />);
    expect(main()).toContain("Осталось 12 дней");
    expect(main()).toContain("4 января 2027");
    expect(main()).toContain("Бесплатно");
  });

  it("пробный кончился: видно когда и сколько будет стоить", () => {
    state.billing = status("trial", { isExpired: true, daysLeft: 0, trialEndsAt: END });
    render(<BillingPage />);
    expect(main()).toContain("Подписка истекла");
    expect(main()).toContain("4 января 2027");
    expect(main()).not.toContain("Бесплатно");
    expect(main()).toContain("В месяц833 000 сум");
  });

  it("оплаченный без даты конца — бессрочный, а не «истекла»", () => {
    state.billing = status("standard", { isExpired: true, daysLeft: 0 });
    render(<BillingPage />);
    expect(main()).not.toContain("истекла");
    expect(main()).toContain("срок не ограничен");
  });

  it("по-узбекски месяц назван словом", () => {
    state.lang = "uz";
    state.billing = status("standard", { planExpiresAt: END });
    render(<BillingPage />);
    expect(main()).toContain("2027-yil 4-yanvargacha");
    expect(main()).not.toContain("M01");
  });

  it("после заявки ответ остаётся на странице", () => {
    state.billing = status("standard", { planExpiresAt: END });
    render(<BillingPage />);
    expect(screen.queryByTestId("plan-request-sent")).toBeNull();
    fireEvent.click(screen.getByTestId("plan-request-standard-year"));
    expect(screen.getByTestId("plan-request-sent").textContent).toContain("Заявка отправлена");
  });
});
