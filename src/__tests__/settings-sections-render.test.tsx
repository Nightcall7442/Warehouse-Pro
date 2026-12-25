// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { LangProvider } from "@/i18n";

/**
 * Каждый из семи разделов настроек должен просто отрисоваться.
 *
 * Звучит скромно, но именно это и ломается при переделке вёрстки: пропущенный
 * импорт, переименованное поле формы, обращение к данным, которых ещё нет.
 * Проверка типов такое не ловит — она молчит, если поле объявлено, но приходит
 * пустым; падает всё в браузере, у человека, на белом экране.
 *
 * Данные подменяются целиком: смысл теста не в них, а в том, что разметка
 * собирается без исключений и показывает то, что обещает.
 */

const trpcStub = vi.hoisted(() => {
  const query = (data: unknown) => () => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
  const mutation = () => ({ mutate: vi.fn(), isPending: false });

  return {
    settings: { get: { useQuery: query({
      companyName: "SERENA TRADE", companyAddress: "Urganch", companyInn: "306064304",
      companyDirector: "Xudayberganov Sirojbek", companyPhone: "+998942222022",
      companyBank: "", companyBankAccount: "", companyMfo: "", currency: "UZS", logoUrl: "",
    }) }, update: { useMutation: mutation } },
    branding: {
      get: { useQuery: query({ primaryColor: "#5b6d8a", secondaryColor: "#4a5c78", accentColor: "#3b82f6", companyName: "", appName: "Warehouse Pro", logoUrl: "" }) },
      update: { useMutation: mutation },
      cssVariables: { invalidate: vi.fn() },
    },
    warehouseMulti: {
      list: { useQuery: query([{ id: 1, name: "Основной склад", address: "Ургенч", city: "Хорезм", isDefault: true }]) },
      create: { useMutation: mutation }, update: { useMutation: mutation }, setDefault: { useMutation: mutation },
    },
    telegram: {
      myStatus: { useQuery: query({ connected: false }) },
      deepLink: { useQuery: query({ url: "https://t.me/bot?start=1" }) },
      saveChatId: { useMutation: mutation }, removeChatId: { useMutation: mutation },
      // Директор видит ещё и таблицу «кому что приходит».
      rules: { useQuery: query([]) },
      setRule: { useMutation: mutation },
      // Проверка настройки и сводка за день — обе ручки теперь зовутся с
      // экрана, и без заглушки раздел падает на чтении несуществующей.
      testBroadcast: { useMutation: mutation },
      dailyDigest: { useQuery: query({ text: "<b>📊 Сводка · сегодня</b>\n<i>25 декабря</i>\n\n🏆 Лучший: Чой &amp; Ко — <b>3</b>" }) },
      /*
        Подключение сотрудников: список, кто уже в боте, и общая группа.
        Без заглушек раздел падает на чтении несуществующей ручки — а именно
        так и ловится ручка, которую забыли добавить в мок.
      */
      teamStatus: { useQuery: query([]) },
      groupStatus: { useQuery: query({ linked: false, title: null, since: null }) },
      groupCode: { useQuery: query({ code: "g1.2.3.sig", minutes: 15 }) },
      remindToConnect: { useMutation: mutation },
      // Директор подключает сотрудника по его номеру в Telegram.
      setUserChatId: { useMutation: mutation },
      unlinkGroup: { useMutation: mutation },
    },
    onec: {
      // Рабочее место 1С: подключение, списки из 1С, сопоставление, журнал.
      presets: { useQuery: query({ bp_uz: { ru: "Бухгалтерия", uz: "Buxgalteriya" } }) },
      wizard: {
        getConfig: { useQuery: query(null) },
        testConnection: { useMutation: () => ({ ...mutation(), data: undefined }) },
        saveConfig: { useMutation: mutation },
        lists: { useQuery: query({ organizations: [], warehouses: [], priceTypes: [] }) },
        checkStructure: { useMutation: () => ({ ...mutation(), data: undefined }) },
        issueWebhookSecret: { useMutation: mutation },
      },
      counterparties: {
        unmapped: { useQuery: query({ unmapped: [], mappedCount: 0, total: 0 }) },
        sync: { useMutation: mutation }, search: { useQuery: query([]) },
        map: { useMutation: mutation }, create: { useMutation: mutation },
      },
      journal: { list: { useQuery: query({ rows: [], counts: {} }) }, retry: { useMutation: mutation } },
      status: { useQuery: query({ configured: false, errors: 0, lastProductSync: null, queue: {} }) },
      syncProducts: { useMutation: mutation },
      runQueue: { useMutation: mutation },
      metrics: { useQuery: query({}) },
    },
    // logoutAll — выход на всех устройствах, кнопка в разделе «Профиль».
    // totp* — второй фактор, раздел «Вход с кодом из приложения» там же.
    user: {
      updateMe: { useMutation: mutation }, changePassword: { useMutation: mutation }, logoutAll: { useMutation: mutation },
      totpSetup: { useMutation: mutation }, totpEnable: { useMutation: mutation }, totpDisable: { useMutation: mutation },
    },
    // PIN кассы — в «Профиле» у тех, кто носит наличные.
    cash: { setPin: { useMutation: mutation } },
    auth: { me: { invalidate: vi.fn() } },
    useUtils: () => ({
      settings: { get: { invalidate: vi.fn() } },
      branding: { get: { invalidate: vi.fn() }, cssVariables: { invalidate: vi.fn() } },
      warehouseMulti: { list: { invalidate: vi.fn() } },
      telegram: {
        myStatus: { invalidate: vi.fn() },
        rules: { invalidate: vi.fn() },
        groupStatus: { invalidate: vi.fn() },
      },
      onec: { status: { invalidate: vi.fn() }, wizard: { getConfig: { invalidate: vi.fn() }, lists: { invalidate: vi.fn() } }, counterparties: { unmapped: { invalidate: vi.fn() } }, journal: { list: { invalidate: vi.fn() } } },
      auth: { me: { invalidate: vi.fn() } },
    }),
  };
});

vi.mock("@/providers/trpc", () => ({ trpc: trpcStub }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: 10, name: "Xudayberganov Sirojbek", email: "suraj2022@mail.ru", phone: "+998942222022", role: "ceo" },
    isLoading: false,
  }),
}));

import { ProfileSettings } from "@/components/settings/ProfileSettings";
import { CompanySettings } from "@/components/settings/CompanySettings";
import { BrandingSettings } from "@/components/settings/BrandingSettings";
import { WarehouseSettings } from "@/components/settings/WarehouseSettings";
import { TelegramSettings } from "@/components/settings/TelegramSettings";
import { OneCSettings } from "@/components/settings/OneCSettings";
import { AppearanceSettings } from "@/components/settings/AppearanceSettings";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: false, media: q, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = (node: React.ReactNode) => render(<LangProvider>{node}</LangProvider>);

it("сводка бота на экране — текстом, а не кодом разметки", () => {
  show(<TelegramSettings />);
  fireEvent.click(screen.getByRole("button", { name: "Показать сводку за день" }));
  const shown = document.querySelector(".set-digest")!;
  expect(shown.textContent).toBe("📊 Сводка · сегодня\n25 декабря\n\n🏆 Лучший: Чой & Ко — 3");
  expect([...shown.querySelectorAll("b")].map(b => b.textContent)).toEqual(["📊 Сводка · сегодня", "3"]);
});

describe("разделы настроек отрисовываются", () => {
  it("профиль — имя и телефон редактируются, адрес показан как значение", () => {
    show(<ProfileSettings />);

    expect((screen.getByLabelText("Имя") as HTMLInputElement).value).toBe("Xudayberganov Sirojbek");
    expect((screen.getByLabelText("Телефон") as HTMLInputElement).value).toBe("+998942222022");

    // Адрес — логин, и правка его молча не сохранялась. Теперь это не поле.
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByText("suraj2022@mail.ru")).toBeTruthy();
  });

  it("компания — реквизиты подставлены, банковские поля есть", () => {
    show(<CompanySettings />);

    expect((screen.getByLabelText("Название компании") as HTMLInputElement).value).toBe("SERENA TRADE");
    // Эти три печатаются в счёте, а ввести их раньше было негде.
    expect(screen.getByLabelText("Банк")).toBeTruthy();
    expect(screen.getByLabelText("Расчётный счёт")).toBeTruthy();
    expect(screen.getByLabelText("МФО")).toBeTruthy();
  });

  it("брендинг — один цвет, палитра из него, предпросмотр обеих тем", () => {
    /*
      Цвет один. Было два («Основной» и «Вторичный» на наведение) и когда-то
      три: выбранные руками, они спорили друг с другом и с темой. Теперь
      наведение, текст и подложка считаются из одного оттенка под тему.
    */
    show(<BrandingSettings />);

    expect(screen.getByLabelText("Фирменный цвет")).toBeTruthy();
    expect(screen.getByLabelText("Фирменный цвет — HEX")).toBeTruthy();
    for (const gone of ["Основной", "Вторичный", "Акцент"]) expect(screen.queryByLabelText(gone), `${gone}: второй цвет вернулся в форму`).toBeNull();
    // Свой цвет: один источник значения — выбор цвета и поле HEX показывают одно и то же.
    expect(screen.getAllByDisplayValue("#5b6d8a").length).toBe(2);
    expect(screen.getByTestId("brand-preview").querySelectorAll("button").length).toBe(4); // две темы × две кнопки
  });

  it("склады — список и кнопки с доступными именами", () => {
    show(<WarehouseSettings />);

    expect(screen.getByText("Основной склад")).toBeTruthy();
    expect(screen.getByLabelText("Редактировать склад")).toBeTruthy();
  });

  it("telegram — подключение и список уведомлений без эмодзи", () => {
    show(<TelegramSettings />);

    expect(screen.getByLabelText("Ваш Telegram chat ID")).toBeTruthy();
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    expect(emoji.test(document.body.textContent ?? "")).toBe(false);
  });

  it("1С — раздел собирается без данных о подключении", () => {
    expect(() => show(<OneCSettings />)).not.toThrow();
  });

  it("внешний вид — обе группы переключателей на месте", () => {
    show(<AppearanceSettings />);
    expect(screen.getAllByRole("radiogroup").length).toBe(2);
  });
});
