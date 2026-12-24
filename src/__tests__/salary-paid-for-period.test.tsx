// @vitest-environment jsdom
/**
 * Экран зарплат выдаёт деньги за открытый период и только по свежим цифрам.
 *
 *   · выдача уходит с периодом экрана: сентябрь, выданный в октябре, — сентябрь;
 *   · пока выданное не загрузилось, остаток равен всему начисленному, и кнопки
 *     молчат — иначе деньги уходят второй раз;
 *   · за квартал не выдают: запись относится к одному месяцу.
 *
 * Нарочная поломка: убери period/offset из recordPayout.mutateAsync — упадёт
 * первый тест; убери paidQuery.isSuccess из canPay — второй.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { LangProvider } from "@/i18n";

const stub = vi.hoisted(() => ({ pay: vi.fn(async () => ({ id: 1 })), paid: { data: [] as unknown[] | undefined, isSuccess: true, isPlaceholderData: false, isFetching: false } }));
const ROW: Record<string, unknown> = {
  agentId: 10, agentName: "Али", role: "agent", baseSalary: 500, commissionRate: 0, salesAmount: 0, commissionAmount: 0,
  deliveryPay: 0, allowancePay: 0, totalSalary: 500, fraudDeductionProposed: 0, breakdown: { fraudDeduction: 0 },
};
vi.mock("@/providers/trpc", () => {
  const mutation = { useMutation: () => ({ mutate: stub.pay, mutateAsync: stub.pay, isPending: false }) };
  return { trpc: {
    useUtils: () => ({ kpi: { payouts: { invalidate: vi.fn(async () => {}) }, salaryReport: { invalidate: vi.fn(async () => {}) } } }),
    kpi: {
      salaryReport: { useQuery: () => ({ data: [ROW], isLoading: false, isLoadingError: false, isPlaceholderData: false, refetch: vi.fn() }) },
      payouts: { useQuery: () => stub.paid },
      recordPayout: mutation, setFraudDeduction: mutation, setSalary: mutation,
    },
  } };
});
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: number) => String(v) }) }));
vi.mock("@/hooks/useSellerCompany", () => ({ useSellerCompany: () => ({}) }));
vi.mock("@/components/ConfirmDialog", () => ({ useConfirm: () => ({ confirm: async () => true, dialog: null }) }));
vi.mock("@/lib/toast", () => ({ notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

import Salaries from "@/pages/Salaries";

const open = () => render(<LangProvider><Salaries /></LangProvider>);
const payAll = () => screen.getByTestId("salaries-pay-all") as HTMLButtonElement;

beforeEach(() => { stub.pay.mockClear(); stub.paid = { data: [], isSuccess: true, isPlaceholderData: false, isFetching: false }; });
afterEach(cleanup);

describe("выдача зарплаты", () => {
  it("«Выдать всем» за прошлый месяц уходит с прошлым месяцем", async () => {
    open();
    fireEvent.click(screen.getByTestId("period-prev"));
    fireEvent.click(payAll());
    await waitFor(() => expect(stub.pay).toHaveBeenCalledTimes(1));
    expect(stub.pay).toHaveBeenCalledWith({ userId: 10, amount: "500.00", kind: "payout", period: "month", offset: 1 });
  });

  it("пока выданное не загружено или обновляется — выдать нельзя", () => {
    stub.paid = { data: undefined, isSuccess: false, isPlaceholderData: false, isFetching: true };
    open();
    expect(payAll().disabled).toBe(true);
    cleanup();
    stub.paid = { data: [], isSuccess: true, isPlaceholderData: false, isFetching: true };
    open();
    expect(payAll().disabled).toBe(true);
  });

  it("за квартал выдать нельзя", () => {
    open();
    expect(payAll().disabled).toBe(false);
    fireEvent.click(screen.getByText("Квартал"));
    expect(payAll().disabled).toBe(true);
  });
});

describe("недостача в расчёте", () => {
  afterEach(() => { delete ROW.cashShortageLeft; ROW.breakdown = { fraudDeduction: 0 }; });

  it("удержанное названо в строке сотрудника, вместе с тем, на что не хватило", () => {
    Object.assign(ROW, { cashShortageLeft: 70, breakdown: { fraudDeduction: 0, cashShortage: -400 } });
    open();
    expect(screen.getByTestId("shortage-10").textContent).toBe("за недостачу удержано −400 · ещё 70 не удержано");
    // И в разбивке фонда: без этой строки части не складывались в итог.
    expect(screen.getByText("УДЕРЖАНО").parentElement?.textContent).toBe("УДЕРЖАНО−400");
  });

  it("недостачи нет — строки нет", () => {
    open();
    expect(screen.queryByTestId("shortage-10")).toBeNull();
    expect(screen.queryByText("УДЕРЖАНО")).toBeNull();
  });
});
