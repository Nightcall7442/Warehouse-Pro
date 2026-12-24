// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router";
import { LangProvider } from "@/i18n";

/**
 * Правка карточки товара.
 *
 * Набранное складывалось на странице и не очищалось никогда. Человек правил
 * название, нажимал «Отмена», открывал правку снова — в поле стояло исходное
 * название, потому что само поле сбрасывалось, — а в наборе лежало старое
 * исправленное. «Сохранить» отправляло то, чего на экране не было.
 *
 * Проверяется поведение, а не строки исходника: форма переехала в отдельный
 * файл, и обещание «отменённое не сохраняется» от этого не изменилось.
 */
afterEach(cleanup);

const stub = vi.hoisted(() => {
  const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
  const sent = vi.fn();
  const saved: { done?: () => void } = {};
  const stale: string[] = [];
  return {
    sent, saved, stale,
    trpc: {
      product: {
        getById: { useQuery: query({
          id: 7, code: "A-100", name: "Печенье", category: "Кондитерские", unit: "pcs", unitPrice: "12000.00", costPrice: "9000.00",
          unitWeight: "0.300", reorderPoint: "10.00", description: "", photoUrl: null,
        }) },
        categories: { useQuery: query([]) },
        update: { useMutation: (o: { onSuccess: () => void }) => { saved.done = o.onSuccess; return { mutate: sent, isPending: false }; } },
        delete: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
        uploadPhoto: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      },
      auth: { me: { useQuery: query({ id: 1, name: "Оператор", role: "operator" }) } },
      warehouseReports: { productBatches: { useQuery: query({ onHand: 0, inBatches: 0, untracked: 0, batches: [] }) } },
      useUtils: () => ({ product: { invalidate: () => { stale.push("product"); } }, warehouse: { invalidate: () => { stale.push("warehouse"); } } }),
    },
  };
});
vi.mock("@/providers/trpc", () => ({ trpc: stub.trpc }));
vi.mock("@/hooks/useCurrency", () => ({ useCurrency: () => ({ fmt: (v: unknown) => String(v) }) }));
const { default: ProductDetail } = await import("@/pages/ProductDetail");

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  stub.sent.mockClear();
  render(
    <LangProvider>
      <MemoryRouter initialEntries={["/products/7"]}><Routes><Route path="/products/:id" element={<ProductDetail />} /></Routes></MemoryRouter>
    </LangProvider>,
  );
  press("Изменить");
});

describe("отменённая правка товара не сохраняется позже", () => {
  it("«Отмена» выбрасывает набранное: открыли снова — исходное, и уходит только новое", () => {
    type("Название", "Печенье «Юбилейное»");
    press("Отмена");
    expect(screen.queryByLabelText("Название"), "форма не закрылась").toBeNull();

    press("Изменить");
    expect(field("Название").value).toBe("Печенье");
    type("Порог дозаказа", "25");
    press("Сохранить");
    // Ровно изменённое: старого исправленного названия здесь быть не должно.
    expect(stub.sent).toHaveBeenCalledWith({ id: 7, reorderPoint: "25" });
  });

  it("повторное «Изменить» закрывает форму и тоже выбрасывает набранное", () => {
    type("Код", "B-200");
    press("Изменить");
    press("Изменить");
    expect(field("Код").value).toBe("A-100");
  });

  it("успешное сохранение тоже очищает: следующая правка начинается с карточки", () => {
    type("Название", "Печенье «Юбилейное»");
    press("Сохранить");
    act(() => stub.saved.done!());
    // Обновлялась одна карточка: в списке и на складе ещё полминуты стояли прежние имя и цена.
    expect(stub.stale).toEqual(["product", "warehouse"]);
    expect(screen.queryByLabelText("Название"), "после сохранения форма осталась открытой").toBeNull();
    press("Изменить");
    press("Сохранить");
    expect(stub.sent).toHaveBeenLastCalledWith({ id: 7 });
  });

  it("цены и вес показывают набранное и принимают запятую", () => {
    // Поля были неуправляемыми: набранное обратно показать было нечем.
    for (const [label, key] of [["Себестоимость", "costPrice"], ["Цена продажи", "unitPrice"], ["Масса 1 ед. в кг", "unitWeight"], ["Порог дозаказа", "reorderPoint"]] as const) {
      type(label, "12,5");
      expect(field(label).value.replace(",", "."), label).toBe("12.5");
      press("Сохранить");
      expect(stub.sent, label).toHaveBeenLastCalledWith(expect.objectContaining({ [key]: "12.5" }));
    }
  });
});
