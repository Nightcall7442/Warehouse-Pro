// @vitest-environment jsdom
/**
 * Страница «Приложение» — откуда сотрудник берёт Warehouse Pro для телефона.
 *
 * Пересылают АДРЕС СТРАНИЦЫ, а не ссылку на файл: та подписана на сутки, и
 * агент, открывший сообщение назавтра, получил бы отказ вместо приложения.
 * Второе: ссылку открывают до входа — после входа человек обязан попасть на
 * эту же страницу, а не искать её в меню.
 *
 * Третье: открывают её на телефоне, где лежит прежняя копия сайта, а в копии
 * этой страницы нет. Потому и адрес под /api/ (contracts/app-page.ts): ссылка
 * /app показала бы такому сотруднику «404».
 *
 * Запрос, клиент tRPC и кэш настоящие, подменён только fetch.
 *
 * Нарочные поломки: положи в буфер data.url — упадёт «с компьютера»; убери
 * refetchInterval — «файл ещё готовится»; уведи гостя на голый /login —
 * «открыл ссылку до входа»; верни в Login.tsx replace("/") — «вошёл и попал»;
 * верни APP_PAGE = "/app" — «адрес идёт мимо прежней копии».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import { APP_PAGE } from "@contracts/app-page";
import { queryClient, TRPCProvider } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { LangProvider } from "@/i18n";
import Layout from "@/components/Layout";
import { PhoneProfile } from "@/components/phone/PhoneProfile";
import Login from "@/pages/Login";
import MobileApp from "@/pages/MobileApp";

const FILE = "/api/app/android/5.1800000000.AbCdEfGhIjKlMnOpQrStUv/Warehouse-Pro-1.1.4.apk";
const HERE = `${window.location.origin}/api/app`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

let role: string | null = "agent";
let answers = true;
let available = true;

const failure = (status: number, code: string, path: string) => ({ error: { json: { message: code, code: -32000, data: { code, httpStatus: status, path } } } });
function answer(path: string) {
  if (path === "auth.me") return role
    ? { result: { data: { json: { id: 5, tenantId: 1, name: "Эшмуродов Жасур", email: "agent@demo.uz", phone: "+998901234567", role, status: "active", can: { sell: true }, demo: false, totpEnabledAt: null } } } }
    : failure(401, "UNAUTHORIZED", path);
  if (path === "mobileApp.release" && answers) return { result: { data: { json: { version: "1.1.4", bytes: 79_342_073, android: "7.0", available, url: FILE } } } };
  return failure(503, "SERVICE_UNAVAILABLE", path);
}

const own = (name: "share" | "clipboard", value: unknown) => Object.defineProperty(navigator, name, { configurable: true, value });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear(); queryClient.clear();
  role = "agent"; answers = true; available = true;
  window.innerWidth = 390;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} removeEventListener() {} });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("max-width: 767") && window.innerWidth < 768, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const paths = new URL(input, "http://x").pathname.replace("/api/trpc/", "").split(",");
    return new Response(JSON.stringify(paths.map(answer)), { status: 207, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers();
  Reflect.deleteProperty(navigator, "share"); Reflect.deleteProperty(navigator, "clipboard");
});

function At() { const l = useLocation(); return <p data-testid="at">{l.pathname + l.search}</p>; }
const at = () => screen.getByTestId("at").textContent;
const show = (page: React.ReactNode, path = APP_PAGE) => render(<LangProvider><MemoryRouter initialEntries={[path]}><TRPCProvider><At />{page}</TRPCProvider></MemoryRouter></LangProvider>);
const link = () => screen.findByTestId("app-download");
const filled = () => [...document.querySelectorAll(".neo-btn-primary")].map(b => b.textContent);

describe("на телефоне", () => {
  it("агент: «Скачать» — единственное главное действие, и ведёт к файлу", async () => {
    show(<MobileApp />);
    expect((await link()).getAttribute("href")).toBe(FILE);
    expect(filled()).toEqual(["Скачать"]);
    expect(screen.getByTestId("app-version").textContent).toBe("Версия 1.1.4 · 76 МБ");
    expect(screen.queryByTestId("app-send"), "рассылает руководитель").toBeNull();
    expect(screen.getByTestId("app-steps").textContent).toContain("Без него вас не видно на карте");
  });

  it("директор отправляет сотрудникам адрес страницы; закрыл окно выбора — это не ошибка", async () => {
    role = "ceo";
    const share = vi.fn(async () => { throw new DOMException("Share canceled", "AbortError"); });
    own("share", share);
    const wrong = vi.spyOn(notify, "error");
    show(<MobileApp />);
    fireEvent.click(await screen.findByTestId("app-send"));
    expect(share).toHaveBeenCalledWith({ title: "Warehouse Pro", url: HERE });
    await act(async () => {});
    expect(wrong).not.toHaveBeenCalled();
    await link();
    expect(filled()).toEqual(["Скачать"]);
  });

  it("отправлять нечем (старый браузер) — ссылка ложится в буфер", async () => {
    role = "operator";
    const writeText = vi.fn(async () => {}); own("clipboard", { writeText });
    const ok = vi.spyOn(notify, "success");
    show(<MobileApp />);
    fireEvent.click(await screen.findByTestId("app-send"));
    await waitFor(() => expect(ok).toHaveBeenCalledWith("Ссылка скопирована"));
    expect(writeText).toHaveBeenCalledWith(HERE);
  });

  it("iPhone: сначала — как поставить на экран; файл для Android не предлагается", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(IPHONE);
    show(<MobileApp />);
    await waitFor(() => expect(screen.getByTestId("app-version").textContent).toContain("1.1.4"));
    expect([...document.querySelectorAll("section")].map(s => s.dataset.testid)).toEqual(["app-iphone", "app-android"]);
    expect(screen.queryByTestId("app-download")).toBeNull();
    expect(screen.queryByRole("button", { name: "Скачать" })).toBeNull();
  });
});

describe("с компьютера", () => {
  beforeEach(() => { window.innerWidth = 1366; role = "ceo"; });

  it("код и «Скопировать ссылку» ведут на страницу, а не на файл: его ссылка живёт сутки", async () => {
    const writeText = vi.fn(async () => {}); own("clipboard", { writeText });
    show(<MobileApp />);
    const qr = await screen.findByTestId("app-qr");
    const want = await QRCode.toString(HERE, { type: "svg", margin: 2, errorCorrectionLevel: "M" });
    expect(qr.getAttribute("src")).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(want)}`);
    fireEvent.click(screen.getByTestId("app-copy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(HERE));
    expect((await link()).getAttribute("href")).toBe(FILE);
    expect(filled()).toEqual(["Скопировать ссылку"]);
  });

  it("не скопировалось — сказано, и адрес стоит на экране, чтобы выделить руками", async () => {
    own("clipboard", { writeText: async () => { throw new Error("denied"); } });
    const wrong = vi.spyOn(notify, "error");
    show(<MobileApp />);
    fireEvent.click(await screen.findByTestId("app-copy"));
    await waitFor(() => expect(wrong).toHaveBeenCalledTimes(1));
    expect(screen.getByText(HERE)).toBeTruthy();
  });
});

describe("файла пока нет", () => {
  it("файл ещё готовится — кнопка ждёт и включается сама", async () => {
    available = false;
    show(<MobileApp />);
    expect((await screen.findByRole("status")).textContent).toContain("Файл готовится");
    expect(screen.queryByTestId("app-download")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Скачать" }).disabled).toBe(true);
    available = true;
    await act(() => vi.advanceTimersByTimeAsync(21_000));
    expect((await link()).getAttribute("href")).toBe(FILE);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("сервер не ответил — сказано, и «Повторить» приносит ссылку", async () => {
    answers = false;
    show(<MobileApp />);
    const notice = await screen.findByRole("alert");
    expect(notice.textContent).toContain("Файл приложения не загрузился");
    answers = true;
    fireEvent.click(within(notice).getByRole("button"));
    expect((await link()).getAttribute("href")).toBe(FILE);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("как сюда попадают", () => {
  const shell = (path: string) => show(
    <Routes><Route path="/login" element={<p>форма входа</p>} /><Route path="*" element={<Layout><p>экран</p></Layout>} /></Routes>, path);

  it("открыл ссылку до входа — вход помнит, куда вернуть; остальные адреса — как прежде", async () => {
    role = null;
    shell(APP_PAGE);
    await screen.findByText("форма входа");
    expect(at()).toBe("/login?next=/api/app");
    cleanup(); queryClient.clear();
    shell("/orders");
    await screen.findByText("форма входа");
    expect(at()).toBe("/login");
  });

  it.each([["?next=/api/app", "/api/app"], ["?next=//evil.com", "/"], ["", "/"]])("вошёл и попал, куда шёл: /login%s", async (search, where) => {
    role = null;
    const replace = vi.fn();
    vi.stubGlobal("location", { ...window.location, origin: window.location.origin, pathname: "/login", search, replace });
    show(<Login />, `/login${search}`);
    fireEvent.change(await screen.findByTestId("login-email"), { target: { value: "agent@demo.uz" } });
    fireEvent.change(screen.getByTestId("login-password"), { target: { value: "образец" } });
    fireEvent.submit(screen.getByTestId("login-password").closest("form")!);
    await waitFor(() => expect(replace.mock.calls).toEqual([[where]]));
  });

  it("адрес идёт мимо прежней копии сайта, а короткий /app ведёт к нему и гостя", () => {
    // Во всех версиях сайта служебный работник не отвечает из копии только на /api/….
    expect(readFileSync("vite.config.ts", "utf-8")).toContain("navigateFallbackDenylist: [/^\\/api\\//");
    expect(APP_PAGE).toMatch(/^\/api\//);
    const app = readFileSync("src/App.tsx", "utf-8");
    const short = app.indexOf('<Route path="/app"                element={<Navigate to={APP_PAGE} replace />} />');
    expect(short).toBeGreaterThan(0);
    expect(short, "внутри AppLayout гостя увело бы на вход без возврата").toBeLessThan(app.indexOf("<Route element={<AppLayout />}>"));
  });

  it.each(["ceo", "operator", "supervisor", "agent", "merchandiser", "courier"])("%s: кнопка внизу меню", async who => {
    role = who; window.innerWidth = 1366;
    shell("/notifications");
    const button = (await screen.findAllByTestId("menu-app"))[0];
    expect(button.getAttribute("aria-label"), "на кнопке один значок").toBe("Приложение для телефона");
    fireEvent.click(button);
    expect(at()).toBe(APP_PAGE);
  });

  it("на телефоне — строка в «Профиле»", async () => {
    show(<PhoneProfile />, "/settings");
    fireEvent.click(await screen.findByTestId("profile-app-row"));
    expect(at()).toBe(APP_PAGE);
  });
});
