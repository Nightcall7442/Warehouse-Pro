// @vitest-environment jsdom
/// <reference lib="dom" />
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";

/**
 * Фото в отчёте о визите мерчендайзера.
 *
 * Снимок уходил на сервер как снят: камера телефона отдаёт четыре–пять
 * мегабайт, сервер берёт два — и отчёт с фото не принимался вовсе. Теперь он
 * сжимается до отправки, и двадцать снимков помещаются в один запрос.
 */
const h = vi.hoisted(() => ({
  submit: vi.fn(),
  compress: vi.fn(),
  error: vi.fn(),
  products: { data: [{ id: 7, name: "Рис Аланга" }] },
}));

vi.mock("@/providers/trpc", () => ({
  trpc: {
    useUtils: () => ({ agent: { getPlans: { invalidate: vi.fn() } } }),
    product: { list: { useQuery: () => ({ data: h.products }) } },
    merchandiser: { submitReport: { useMutation: () => ({ mutate: h.submit, isPending: false }) } },
  },
}));
vi.mock("@/i18n", () => ({
  useLang: () => ({ lang: "ru", t: (k: string) => k }),
  useTranslate: () => (ru: string) => ru,
}));
vi.mock("@/lib/compress-image", () => ({ compressImage: h.compress }));
vi.mock("@/lib/toast", () => ({ notify: { success: vi.fn(), error: h.error } }));

const { default: MerchandiserVisit } = await import("../pages/MerchandiserVisit");

const open = () => render(
  <MemoryRouter initialEntries={["/agent/visit/5?shopId=3&shopName=Рахмат"]}>
    <Routes><Route path="/agent/visit/:id" element={<MerchandiserVisit />} /></Routes>
  </MemoryRouter>,
);
const camera = () => document.querySelector<HTMLInputElement>('input[type="file"]')!;
const shoot = () => fireEvent.change(camera(), { target: { files: [new File(["x".repeat(64)], "полка.jpg", { type: "image/jpeg" })] } });

beforeEach(() => { h.submit.mockClear(); h.error.mockClear(); h.compress.mockReset(); });
afterEach(cleanup);

describe("фото в отчёте о визите", () => {
  it("уходит сжатым, а не таким, каким его отдала камера", async () => {
    h.compress.mockResolvedValue("data:image/jpeg;base64,AAAA");
    open();
    shoot();
    await screen.findByAltText("Снимок 1");
    fireEvent.click(screen.getByRole("button", { name: "Завершить визит" }));
    expect(h.submit).toHaveBeenCalledWith(expect.objectContaining({ planId: 5, shopId: 3, photos: ["data:image/jpeg;base64,AAAA"] }));
  });

  it("двадцать снимков помещаются в один запрос до 10 МБ", async () => {
    h.compress.mockResolvedValue("data:image/jpeg;base64,AAAA");
    open();
    shoot();
    await waitFor(() => expect(h.compress).toHaveBeenCalled());
    const { maxChars, maxDimension } = h.compress.mock.calls[0]![1] as { maxChars: number; maxDimension: number };
    expect(maxChars * 20).toBeLessThan(10 * 1024 * 1024);
    // Ценники на полке читаются: сторона крупнее, чем у фото товара (800).
    expect(maxDimension).toBeGreaterThan(800);
    await screen.findByAltText("Снимок 1");
  });

  it("снимок не открылся — сказано словами, и в отчёт он не попал", async () => {
    h.compress.mockRejectedValue(new Error("битый файл"));
    open();
    shoot();
    await waitFor(() => expect(h.error).toHaveBeenCalledWith("Не удалось обработать снимок"));
    expect(screen.queryByAltText("Снимок 1")).toBeNull();
  });

  it("лишний снимок убирается своей кнопкой", async () => {
    h.compress.mockResolvedValue("data:image/jpeg;base64,AAAA");
    open();
    shoot();
    fireEvent.click(await screen.findByRole("button", { name: "Удалить снимок 1" }));
    expect(screen.queryByAltText("Снимок 1")).toBeNull();
  });
});
