import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useSearchParams } from "react-router";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { ROLES } from "@contracts/types";
import {
  User, Bell, Building2, SunMoon, Database, Warehouse, Palette, ShieldCheck, Tags, KeyRound, FileText, Truck,
} from "lucide-react";
import { ProfileSettings } from "@/components/settings/ProfileSettings";
import { CompanySettings } from "@/components/settings/CompanySettings";
import { WarehouseSettings } from "@/components/settings/WarehouseSettings";
import { VanSettings } from "@/components/settings/VanSettings";
import { ControlSettings } from "@/components/settings/ControlSettings";
import { InvoiceSettings } from "@/components/settings/InvoiceSettings";
import { PriceListSettings } from "@/components/settings/PriceListSettings";
import { ApiKeySettings } from "@/components/settings/ApiKeySettings";
import { TelegramSettings } from "@/components/settings/TelegramSettings";
import { OneCSettings } from "@/components/settings/OneCSettings";
import { AppearanceSettings } from "@/components/settings/AppearanceSettings";
import { BrandingSettings } from "@/components/settings/BrandingSettings";
import { OperatorAccess } from "@/components/settings/OperatorAccess";
import { SectionHeader } from "@/components/settings/ui";
import { PageHead } from "@/components/PageHead";
import type { KpiColor } from "@/components/KpiIcon";
import { useIsMobile } from "@/hooks/use-mobile";
import { PhoneProfile } from "@/components/phone/PhoneProfile";

/**
 * Настройки.
 *
 * ── Что было и почему выглядело дёшево ──────────────────────────────────────
 *
 * Колонка разделов была приподнятой карточкой (.neo-card — радиус 24, тень,
 * подъём при наведении), а карточка контента рядом — плоской панелью (.panel —
 * радиус 12, простая рамка). Две разные поверхности в двадцати пикселях друг
 * от друга читаются как две несвязанные вещи, случайно оказавшиеся рядом;
 * вдобавок колонка меню поднималась при наведении, будто она кликабельна
 * целиком.
 *
 * Заголовок раздела в карточке дословно повторял активный пункт меню слева —
 * то есть слово «Внешний вид» стояло на экране дважды и не сообщало ничего.
 *
 * Контейнер был max-w-3xl: на экране 1280+ страница занимала левую треть, а
 * дальше шла пустота. При этом внутри — форма в две колонки, которой ширины
 * как раз не хватало.
 *
 * ── Как сейчас ──────────────────────────────────────────────────────────────
 *
 * Разделы стоят своей колонкой и не уезжают при прокрутке; открытый раздел —
 * карточка рядом. На планшете колонка съедала треть ширины, и поля сжимались
 * до двухсот точек — там разделы лежат рядами над карточкой. На телефоне это
 * лента: тринадцать пунктов в столбик заняли бы весь первый экран, а открытый
 * раздел лента показывает сама — раньше «Склады» и «1С» оставались за краем,
 * и было не видно, где находишься.
 *
 * Выбранный раздел попадает в адрес, поэтому ссылку на «Настройки → Брендинг»
 * можно передать, а перезагрузка не возвращает на «Профиль».
 */

type Section = {
  key: string;
  Icon: typeof User;
  /** Цвет значка в заголовке раздела. */
  color: KpiColor;
  titleRu: string; titleUz: string;
  descRu: string;  descUz: string;
  /** Кому раздел показывается. Без поля — всем. */
  roles?: string[];
  /** Внутри свои карточки — общая вокруг них была бы лишней рамкой. */
  flat?: boolean;
  Comp: () => ReactElement;
};

const SECTIONS: Section[] = [
  {
    key: "profile", Icon: User,
    color: "blue", titleRu: "Профиль",     titleUz: "Profil",
    descRu: "Имя и телефон, логин и пароль, вход с кодом из приложения и сеансы.",
    descUz: "Ism va telefon, login va parol, ilova kodi bilan kirish va seanslar.",
    flat: true,
    Comp: ProfileSettings,
  },
  {
    key: "company", Icon: Building2, roles: ["ceo"],
    color: "indigo", titleRu: "Компания",    titleUz: "Kompaniya",
    descRu: "Реквизиты организации — они попадают в накладные, счета и печатные формы.",
    descUz: "Tashkilot rekvizitlari — ular hujjatlar va chop etiladigan shakllarga tushadi.",
    Comp: CompanySettings,
  },
  {
    key: "branding", Icon: Palette, roles: ["ceo"],
    color: "purple", titleRu: "Брендинг",    titleUz: "Brending",
    descRu: "Логотип и цвета, которыми приложение показывается вашим сотрудникам и на экране входа.",
    descUz: "Logotip va ranglar — ilova xodimlaringizga va kirish ekranida shunday ko'rinadi.",
    Comp: BrandingSettings,
  },
  {
    // Накладные — рядом с брендингом: это тоже оформление, а не реквизит.
    key: "invoices", Icon: FileText, roles: ["ceo"],
    color: "orange", titleRu: "Накладные", titleUz: "Yuk xatlari",
    descRu: "Шаблон накладной и что на ней печатать: телефон магазина, агент, долг, штрих-код, экземпляры.",
    descUz: "Yuk xati shabloni va unda nimani chop etish: do'kon telefoni, agent, qarz, shtrix-kod, nusxalar.",
    Comp: InvoiceSettings,
  },
  {
    key: "warehouses", Icon: Warehouse, roles: ["ceo"],
    color: "teal", titleRu: "Склады",      titleUz: "Omborxonalar",
    descRu: "Склады организации и тот, который подставляется по умолчанию.",
    descUz: "Tashkilot omborxonalari va sukut bo'yicha tanlanadigani.",
    Comp: WarehouseSettings,
  },
  {
    key: "van", Icon: Truck, roles: ["ceo"],
    color: "amber", titleRu: "Ван-селлинг", titleUz: "Van-selling",
    descRu: "Продажа с машины: курьер берёт товар со склада, продаёт магазинам и вечером рассчитывается.",
    descUz: "Mashinadan sotuv: kuryer ombordan tovar oladi, do'konlarga sotadi va kechqurun hisob-kitob qiladi.",
    Comp: VanSettings,
  },
  {
    key: "control", Icon: ShieldCheck, roles: ["ceo"],
    color: "green", titleRu: "Контроль", titleUz: "Nazorat",
    descRu: "Слово магазина по чеку и индекс риска по сотруднику: куда смотреть сначала.",
    descUz: "Chek bo'yicha do'kon so'zi va xodim bo'yicha xavf indeksi: avval qayerga qarash.",
    Comp: ControlSettings,
  },
  {
    /*
      Прайс-листы — рядом со складами: это тоже про организацию, а не про себя.

      Мобильное приложение их ЧИТАЕТ давно — агент видит в заказе цену своего
      магазина. Завести их было нечем: семь ручек управления написаны и не
      вызывались ниоткуда.
    */
    key: "prices", Icon: Tags, roles: ["ceo", "operator"],
    color: "coral", titleRu: "Прайс-листы", titleUz: "Narx ro'yxatlari",
    descRu: "Свои цены для отдельных магазинов. Цену даёт список с бо́льшим приоритетом.",
    descUz: "Alohida do'konlar uchun narxlar. Narxni yuqori ustuvorlikdagi ro'yxat beradi.",
    Comp: PriceListSettings,
  },
  {
    /*
      Ключи API. Четыре ручки — выпустить, посмотреть, приостановить,
      отозвать — были написаны и не вызывались ниоткуда: публичное API
      существовало, а войти в него было нечем.
    */
    key: "apikeys", Icon: KeyRound, roles: ["ceo"],
    color: "gray", titleRu: "Ключи API", titleUz: "API kalitlari",
    descRu: "Доступ к вашим данным для чужой программы. Ключ виден один раз — потом только выпустить новый.",
    descUz: "Boshqa dastur uchun ma'lumotlaringizga kirish. Kalit bir marta ko'rinadi.",
    Comp: ApiKeySettings,
  },
  {
    /*
      Права оператора — рядом со складами и компанией, то есть среди того, что
      директор настраивает про организацию, а не про себя. Роль задаёт потолок
      («что оператору вообще положено»), здесь опускается пол в конкретной
      организации: где-то оператор правая рука, где-то человек на телефоне.
    */
    key: "access", Icon: ShieldCheck, roles: ["ceo"],
    color: "indigo", titleRu: "Права оператора", titleUz: "Operator huquqlari",
    descRu: "Что оператор может делать в вашей организации. Выключенное закрыто и на сервере, не только в кнопках.",
    descUz: "Operator tashkilotingizda nima qila oladi. O'chirilgani serverda ham yopiladi.",
    // Раздел настроек рисуется без доводов: организация берётся из ключа
    // директора. Довод tenantId есть только у суперадмина в карточке аренды.
    Comp: () => <OperatorAccess />,
  },
  {
    /*
      Всем, кроме суперадмина. Личный чат в Telegram ему ничего не приносит:
      тревоги платформы, регистрации и сводка идут в чат владельца из
      переменной TELEGRAM_ADMIN_CHAT_ID (lib/telegram.ts, notifyAdmin), а не
      в чат учётной записи. Раздел, который ничего не меняет, — тупик.
    */
    key: "telegram", Icon: Bell, roles: ROLES.filter(r => r !== "superadmin"),
    color: "blue", titleRu: "Telegram",    titleUz: "Telegram",
    descRu: "Уведомления о заказах, статусах доставки и низких остатках в Telegram.",
    descUz: "Buyurtmalar, yetkazish holati va kam qoldiq haqida Telegram xabarlari.",
    Comp: TelegramSettings,
  },
  {
    key: "onec", Icon: Database, roles: ["ceo"],
    color: "orange", titleRu: "1С",          titleUz: "1C",
    descRu: "Обмен номенклатурой и заказами с 1С:Предприятие.",
    descUz: "1C:Korxona bilan nomenklatura va buyurtmalar almashinuvi.",
    Comp: OneCSettings,
  },
  {
    key: "appearance", Icon: SunMoon,
    color: "purple", titleRu: "Внешний вид", titleUz: "Ko'rinish",
    descRu: "Тема оформления и язык интерфейса. Настройка личная — на других сотрудников не влияет.",
    descUz: "Mavzu va interfeys tili. Sozlama shaxsiy — boshqa xodimlarga ta'sir qilmaydi.",
    Comp: AppearanceSettings,
  },
];

const DEFAULT_SECTION = "profile";

/*
  На телефоне «/settings» без раздела — вкладка «Профиль» мобилки v8
  (components/phone/PhoneProfile): владелец, 25.09.2026, «PWA точно как
  мобайл». Любой раздел (?section=…) открывает полную страницу ниже — на неё
  ведут строки профиля.
*/
export default function Settings() {
  const phone = useIsMobile();
  const [params] = useSearchParams();
  if (phone && !params.get("section")) return <PhoneProfile />;
  return <FullSettings />;
}

function FullSettings() {
  const [params, setParams] = useSearchParams();
  const { lang, fixed: langFixed } = useLang();
  const { user } = useAuth();

  // Разделы, доступные этой роли. Показывать пункт, который ведёт в отказ, —
  // худший из вариантов: человек считает, что у него что-то сломалось.
  const sections = SECTIONS.filter(s => !s.roles || s.roles.includes(user?.role ?? ""));
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  const fromUrl = params.get("section");
  const [fallback, setFallback] = useState(DEFAULT_SECTION);
  const active = sections.some(s => s.key === fromUrl) ? fromUrl! : fallback;
  const current = sections.find(s => s.key === active) ?? sections[0];
  const Current = current.Comp;

  const select = (key: string) => {
    setFallback(key);
    setParams(prev => {
      const next = new URLSearchParams(prev);
      next.set("section", key);
      return next;
    }, { replace: true });
  };

  // Телефон: лента разделов длиннее экрана — открытый раздел ставится на виду.
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current, on = nav?.querySelector("[aria-current]");
    if (!nav || !on) return;
    const a = nav.getBoundingClientRect(), b = on.getBoundingClientRect();
    nav.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
  }, [active]);

  return (
    <div className="page-stack animate-fade-up">
      <PageHead quiet title={t("Настройки", "Sozlamalar")}
        /* У суперадмина организации и подключений здесь нет — только свой профиль и вид. */
        subtitle={user?.role === "superadmin"
          ? t("Ваш профиль и внешний вид", "Profilingiz va ko'rinish")
          : t("Организация, оформление и подключения", "Tashkilot, ko'rinish va ulanishlar")} />

      <div className="set-grid">
        <nav ref={strip} aria-label={t("Разделы настроек", "Sozlamalar bo'limlari")} className="set-nav tabs-strip">
          <div className="range-pills">
            {sections.map(s => {
              const Icon = s.Icon;
              const selected = active === s.key;
              return (
                <button key={s.key} type="button" onClick={() => select(s.key)}
                  aria-current={selected ? "page" : undefined}
                  className={`range-pill${selected ? " active" : ""}`}>
                  <Icon size={17} />{lang === "uz" ? s.titleUz : s.titleRu}
                </button>
              );
            })}
          </div>
        </nav>

        <div className={current.flat ? "set-body" : "set-body section-card"}>
          <SectionHeader
            icon={current.Icon} color={current.color}
            title={lang === "uz" ? current.titleUz : current.titleRu}
            description={
              // Консоль платформы только русская — языка в «Внешнем виде» у суперадмина нет.
              langFixed && current.key === "appearance"
                ? "Тема оформления. Настройка личная, запоминается в этом браузере."
                : lang === "uz" ? current.descUz : current.descRu
            }
          />
          <Current />
        </div>
      </div>
    </div>
  );
}
