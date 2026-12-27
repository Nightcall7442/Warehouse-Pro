// @vitest-environment jsdom
/**
 * Сообщение «Доступна новая версия» (components/UpdatePrompt.tsx): кому видно,
 * что обещает и чего ждёт страница. Сами правила — app-update.test.ts.
 *
 * Нарочная поломка: убери staysQuiet из UpdatePrompt — падает «молчит»; скажи
 * loading: () => false — падает «а он грузится»; убери из busy окно поверх
 * страницы — падает «тоже работа».
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { FakeRegistration, type FakeWorker } from "./helpers/fake-service-worker";

let loading = false;

/** Страница, на которой уже что-то трогали, и новая версия, установленная после этого. */
async function open(path: string) {
  Object.defineProperty(navigator, "serviceWorker", { value: Object.assign(new EventTarget(), { controller: {} }), configurable: true });
  vi.resetModules();
  const options: { onRegisteredSW?: (url: string, r: unknown) => void } = {};
  vi.doMock("virtual:pwa-register/react", () => ({ useRegisterSW: (o: object) => { Object.assign(options, o); } }));
  vi.doMock("@/providers/trpc", () => ({ queryClient: { isMutating: () => 0, isFetching: () => (loading ? 1 : 0) } }));
  const { UpdatePrompt } = await import("@/components/UpdatePrompt");
  const { Toaster } = await import("sonner");
  const { MemoryRouter, useNavigate } = await import("react-router");
  const Go = () => { const go = useNavigate(); return <button onClick={() => { void go("/shops"); }}>дальше</button>; };
  render(<MemoryRouter initialEntries={[path]}><Go /><UpdatePrompt /><Toaster /></MemoryRouter>);

  const reg = new FakeRegistration();
  act(() => { options.onRegisteredSW?.("/sw.js", reg); window.dispatchEvent(new Event("pointerdown")); });
  let next!: FakeWorker;
  act(() => { next = reg.release(); });
  return next;
}
beforeEach(() => {
  loading = false; sessionStorage.clear();
  vi.stubGlobal("caches", { open: vi.fn(async () => ({})) });
});
afterEach(() => { cleanup(); vi.doUnmock("virtual:pwa-register/react"); vi.doUnmock("@/providers/trpc"); vi.unstubAllGlobals(); });

it("на странице «Приложение» молчит: «Обновить» приняли бы за установку приложения", async () => {
  const next = await open("/api/app");
  await new Promise(r => setTimeout(r, 100));
  expect(screen.queryByText("Доступна новая версия")).toBeNull();
  expect(next.posted).toEqual([]);
  act(() => { screen.getByText("дальше").click(); });
  await vi.waitFor(() => expect(next.posted).toHaveLength(1), { timeout: 2_000 });
});

it("раздел открыли, а он грузится — новая версия ждёт его запросов", async () => {
  loading = true;
  const next = await open("/orders");
  act(() => { screen.getByText("дальше").click(); });
  await new Promise(r => setTimeout(r, 900));
  expect(next.posted).toEqual([]);
  loading = false;
  await vi.waitFor(() => expect(next.posted).toHaveLength(1), { timeout: 2_000 });
});

it("человек занят — видит, что версия включится сама, и кнопку; окно поверх страницы — тоже работа", async () => {
  const next = await open("/orders");
  expect(await screen.findByText("Доступна новая версия")).toBeTruthy();
  expect(screen.getByText(/Включится сама, когда откроете другой раздел/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Обновить" })).toBeTruthy();
  expect(next.posted).toEqual([]);

  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.appendChild(dialog);
  act(() => { screen.getByText("дальше").click(); });
  await new Promise(r => setTimeout(r, 900));
  expect(next.posted).toEqual([]);
  dialog.remove();
  await vi.waitFor(() => expect(next.posted).toHaveLength(1), { timeout: 2_000 });
});
