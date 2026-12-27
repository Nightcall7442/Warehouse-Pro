// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { queryClient, TRPCProvider } from "@/providers/trpc";
import { hadSession, useAuth } from "@/hooks/useAuth";
import { ASK_AGAIN_MS, hearServer, PATIENCE_MS, rememberedPerson } from "@/lib/last-person";
import { clearOfflineCopies, setSessionOwner } from "@/lib/offline-copy";
import Layout from "@/components/Layout";

/**
 * Сервер не ответил, кто вошёл, — это не «войдите заново».
 *
 * Запрос, клиент tRPC, кэш и useAuth здесь настоящие, подменён только fetch.
 * Прежняя проверка читала текст Layout: строка в нём стояла, а сайт, открытый
 * без связи, всё равно показывал форму входа — признак «здесь входили»
 * стирался раньше, чем его спрашивали.
 */
type Reply = "вошёл" | "обрыв" | "тишина" | "страница прокси" | 401 | 403 | 429 | 500 | 503;
const CODE = { 401: "UNAUTHORIZED", 403: "FORBIDDEN", 429: "TOO_MANY_REQUESTS", 500: "INTERNAL_SERVER_ERROR", 503: "SERVICE_UNAVAILABLE" } as const;
const ME = {
  id: 5, tenantId: 1, name: "Эшмуродов Жасур", email: "agent@demo.uz", phone: "+998901234567", role: "agent", status: "active",
  can: { sell: true }, demo: false, avatar: "data:image/png;base64,AAAA", pushToken: "ExponentPushToken[секрет]", telegramChatId: "42", telegramLang: "ru",
  tokenVersion: 3, totpEnabledAt: null, emailVerifiedAt: null, createdAt: null, updatedAt: null, lastSignInAt: null,
};
let reply: Reply = "вошёл";
let me: typeof ME = ME;
let asked = 0;

const failure = (status: keyof typeof CODE, path: string) =>
  ({ error: { json: { message: CODE[status], code: -32000, data: { code: CODE[status], httpStatus: status, path } } } });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  queryClient.clear();
  hearServer("answered");
  reply = "вошёл"; me = ME; asked = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} removeEventListener() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const paths = new URL(input, "http://x").pathname.replace("/api/trpc/", "").split(",");
    if (paths.includes("auth.me")) asked++;
    if (reply === "обрыв") throw new TypeError("Failed to fetch");
    if (reply === "тишина") return new Promise<Response>(() => {});
    if (reply === "страница прокси") return new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "content-type": "text/html" } });
    const how = reply;
    const body = paths.map(p => p === "auth.me" && how === "вошёл" ? { result: { data: { json: me } } } : failure(how === "вошёл" ? 503 : how, p));
    return new Response(JSON.stringify(body), { status: 207, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const seen: string[] = [];
function Who() {
  const { user, isLoading } = useAuth();
  const text = isLoading ? "ждём" : user ? `${user.name} · ${user.role}` : "никого";
  if (seen.at(-1) !== text) seen.push(text);
  return <p data-testid="who">{text}</p>;
}
const open = () => { seen.length = 0; return render(<MemoryRouter><TRPCProvider><Who /></TRPCProvider></MemoryRouter>); };
const who = () => screen.getByTestId("who").textContent;
const JASUR = "Эшмуродов Жасур · agent";

/** Вошёл при связи и закрыл вкладку: копия на устройстве есть, в памяти страницы — ничего. */
async function wasHere() {
  open();
  await waitFor(() => expect(who()).toBe(JASUR));
  cleanup(); queryClient.clear(); asked = 0;
}

describe("сервер не ответил, кто вошёл", () => {
  it.each<Reply>(["обрыв", "страница прокси", 429, 500, 503])("%s — программа открыта тому, кто здесь входил", async how => {
    await wasHere();
    reply = how;
    open();
    await waitFor(() => expect(who()).toBe(JASUR));
    expect(seen, "форма входа не мелькнула").not.toContain("никого");
    expect(hadSession()).toBe(true);
  });

  it.each<Reply>([401, 403])("%s — это ответ: вход, а запись стёрта", async how => {
    await wasHere();
    reply = how;
    open();
    await waitFor(() => expect(who()).toBe("никого"));
    expect(rememberedPerson()).toBeNull();
    expect(hadSession()).toBe(false);
    // И обрыв после отказа впускать уже некого.
    cleanup(); queryClient.clear(); reply = "обрыв";
    open();
    await waitFor(() => expect(who()).toBe("никого"));
  });

  it("слабый сигнал: запрос висит — открываемся по памяти, а не крутим колёсико минутами", async () => {
    await wasHere();
    reply = "тишина";
    open();
    await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS - 200));
    expect(who()).toBe("ждём");
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(who()).toBe(JASUR);
  });

  it("обычный ответ приходит раньше — память не при чём", async () => {
    await wasHere();
    me = { ...ME, name: "Жасур Э." };
    open();
    await waitFor(() => expect(who()).toBe("Жасур Э. · agent"));
    expect(seen).toEqual(["ждём", "Жасур Э. · agent"]);
  });

  it("никто не входил — ждём ответа и показываем вход, как прежде", async () => {
    reply = "обрыв";
    open();
    await waitFor(() => expect(who()).toBe("никого"));
  });
});

describe("открылись по памяти — сервер спрашиваем снова", () => {
  it("повторный вопрос не мигает: недописанный заказ не сменяется колёсиком", async () => {
    await wasHere();
    reply = "обрыв";
    open();
    await waitFor(() => expect(who()).toBe(JASUR));
    const before = [...seen];
    reply = "тишина"; // вопрос ушёл и висит: у запроса без данных ошибка в это время сброшена
    await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS + 100));
    expect(asked).toBe(2);
    expect(seen).toEqual(before);
    expect(who()).toBe(JASUR);
  });

  it("ответил — дальше по ответу", async () => {
    await wasHere();
    reply = "обрыв";
    open();
    await waitFor(() => expect(who()).toBe(JASUR));
    reply = "вошёл"; me = { ...ME, role: "supervisor" };
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(who()).toBe("Эшмуродов Жасур · supervisor"));
    const before = asked;
    await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 2));
    expect(asked, "ответ есть, а его всё спрашивают").toBe(before);
  });

  it("сессию закрыли, пока связи не было, — вход", async () => {
    await wasHere();
    reply = "обрыв";
    open();
    await waitFor(() => expect(who()).toBe(JASUR));
    reply = 401;
    await act(() => vi.advanceTimersByTimeAsync(ASK_AGAIN_MS + 100));
    await waitFor(() => expect(who()).toBe("никого"));
    expect(rememberedPerson()).toBeNull();
  });
});

describe("оболочка", () => {
  function At() { return <p data-testid="at">{useLocation().pathname}</p>; }
  const shell = () => render(
    <MemoryRouter initialEntries={["/agent/shops"]}><TRPCProvider>
      <At /><Routes><Route path="/login" element={<p>форма входа</p>} /><Route path="*" element={<Layout><p>магазины с устройства</p></Layout>} /></Routes>
    </TRPCProvider></MemoryRouter>);

  it("обрыв — остаёмся на своём экране", async () => {
    await wasHere();
    reply = "обрыв";
    shell();
    await screen.findByText("магазины с устройства");
    expect(screen.getByTestId("at").textContent).toBe("/agent/shops");
  });

  it("отказ сервера — на вход", async () => {
    await wasHere();
    reply = 401;
    shell();
    expect(await screen.findByText("форма входа")).toBeTruthy();
  });
});

describe("что лежит на устройстве", () => {
  it("только перечисленное: ни токена уведомлений, ни снимка, ни чата бота", async () => {
    await wasHere();
    const raw = localStorage.getItem("wp.offline.person.5")!;
    expect(Object.keys(JSON.parse(raw).data).sort()).toEqual(["can", "demo", "email", "id", "name", "phone", "role", "tenantId", "totpEnabledAt"]);
    expect(raw).not.toMatch(/ExponentPushToken|base64|"42"/);
  });

  it("выход и вход другого человека стирают", async () => {
    await wasHere();
    setSessionOwner(22);
    expect(localStorage.getItem("wp.offline.person.5")).toBeNull();
    setSessionOwner(5);
    await wasHere();
    clearOfflineCopies();
    expect(rememberedPerson()).toBeNull();
  });

  it("старше срока сессии — не открывает", async () => {
    await wasHere();
    expect(rememberedPerson()?.id).toBe(5);
    vi.setSystemTime(Date.now() + 31 * 86_400_000);
    expect(rememberedPerson()).toBeNull();
  });

  it("один и тот же объект на каждое чтение, дата — датой", async () => {
    me = { ...ME, totpEnabledAt: "2026-12-01T00:00:00.000Z" as unknown as null };
    await wasHere();
    expect(rememberedPerson()).toBe(rememberedPerson());
    expect((rememberedPerson()!.totpEnabledAt as unknown as Date).getTime()).toBe(Date.parse("2026-12-01T00:00:00Z"));
  });
});
