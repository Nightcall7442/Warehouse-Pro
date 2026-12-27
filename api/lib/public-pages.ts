/**
 * Карточка ссылки для публичных страниц — /pitch, /demo, /compare — и для «Приложения».
 *
 * ── Зачем на сервере ────────────────────────────────────────────────────────
 *
 * Приложение одностраничное: на любой адрес сервер отдаёт один index.html, и
 * в нём карточка лендинга по-русски. Telegram, Facebook и поисковик скриптов
 * не выполняют — они читают ровно то, что пришло с сервера. Ссылка на /pitch,
 * отправленная жюри, показала бы чужие заголовок и описание на чужом языке.
 * Поэтому для этих адресов сервер подменяет теги в отдаваемой оболочке:
 * заголовок, описание, canonical, og:* и twitter:*, язык документа и
 * короткий текст в #root, который видит робот до загрузки скрипта.
 *
 * Только эти адреса: у остальных карточка общая и правильная.
 */
import { APP_PAGE } from "@contracts/app-page";

export interface PageMeta {
  lang: "uz" | "ru";
  title: string;
  description: string;
  url: string;
  image: string;
  /**
   * Страница внутри программы: картинка — значок, а не широкий кадр, и <title>
   * остаётся общим — с неё уходят в другие разделы, и заголовок ушёл бы с ними.
   */
  inside?: true;
  /** Короткий текст вместо заглушки лендинга в #root — для робота и медленной связи. */
  fallbackHtml: string;
}

const SITE = "https://www.warehouse-pro.uz";
const OG_IMAGE = `${SITE}/pitch/og.jpg`;

export const PUBLIC_PAGES: Record<"/pitch" | "/demo" | "/compare" | typeof APP_PAGE, PageMeta> = {
  "/pitch": {
    lang: "uz",
    title: "Warehouse Pro — distribyutorlar uchun ombor, buyurtma va agentlar tizimi · Pitch Day 3.0",
    description: "O'zbekistondagi FMCG distribyutorlari uchun SaaS: agent buyurtmani telefonda oflayn oladi, qarz har bir buyurtma bo'yicha yuritiladi, ombor partiya va muddatlar bilan, 1C integratsiyasi va ochiq API.",
    url: `${SITE}/pitch`,
    image: OG_IMAGE,
    fallbackHtml:
      "<h1>Warehouse Pro — distribyutorlar uchun ombor, buyurtma va agentlar tizimi</h1>" +
      "<p>Muammo va yechim, jamoa, yo'l xaritasi, amalga oshirish bosqichlari va ochiq API.</p>" +
      "<p><a href=\"/demo\">Demo: video va ishlaydigan prototip</a></p>",
  },
  "/demo": {
    lang: "uz",
    title: "Warehouse Pro — demo: video va ishlaydigan prototip",
    description: "Demo video va namunaviy tashkilotda direktor yoki agent sifatida kirish — parolsiz va ro'yxatdan o'tmasdan.",
    url: `${SITE}/demo`,
    image: OG_IMAGE,
    fallbackHtml:
      "<h1>Warehouse Pro — demo</h1>" +
      "<p>Demo video, uning tavsifi va ishlaydigan prototipga kirish.</p>" +
      "<p><a href=\"/pitch\">Loyiha haqida</a></p>",
  },
  /*
    Сравнение — для покупателя-дистрибьютора, по-русски, как лендинг. Ссылку
    на него шлют в Telegram, и карточка должна сказать, что это сравнение,
    а не общая «склад, заказы и агенты».
  */
  "/compare": {
    lang: "ru",
    title: "Warehouse Pro, Sales Doctor, Smartup — сравнение систем для дистрибуции",
    description: "Раздел за разделом: погрузочные листы, редактор заказа, частичная доставка, акт сверки, склад, отчёты. Что работает у нас и что другие говорят публично — со ссылками и датой.",
    url: `${SITE}/compare`,
    image: OG_IMAGE,
    fallbackHtml:
      "<h1>Выбираете систему для дистрибуции? Сравните по делу</h1>" +
      "<p>Warehouse Pro, Sales Doctor, Smartup — раздел за разделом, со ссылками на источники.</p>" +
      "<p><a href=\"/register\">Попробовать 14 дней бесплатно</a></p>",
  },
  /*
    «Приложение»: ссылку директор шлёт своим сотрудникам в Telegram. Карточка
    говорит, что по ней делать, а не рекламирует программу тем, кто в ней уже
    работает. На двух языках: читают её и агенты, у которых сайт на узбекском.
  */
  [APP_PAGE]: {
    lang: "ru",
    title: "Приложение Warehouse Pro для телефона",
    description: "Откройте на телефоне, войдите под своим логином и нажмите «Скачать». · Telefonda oching, o'z loginingiz bilan kiring va «Yuklab olish»ni bosing.",
    url: `${SITE}${APP_PAGE}`,
    image: `${SITE}/icon-512.png`,
    inside: true,
    fallbackHtml:
      "<h1>Приложение Warehouse Pro</h1>" +
      "<p>Войдите под своим логином и нажмите «Скачать».</p>" +
      "<p>O'z loginingiz bilan kiring va «Yuklab olish»ni bosing.</p>",
  },
};

/** Адрес → карточка; хвостовая косая черта не мешает. */
export function pageMetaFor(path: string): PageMeta | null {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return (PUBLIC_PAGES as Record<string, PageMeta>)[p] ?? null;
}

/** Открытые без входа страницы, которые показывают и роботам. */
const OPEN_PAGES = new Set(["/landing", "/privacy"]);

/**
 * Отдавать ли на неизвестный адрес оболочку приложения, а не 404 в JSON.
 *
 * Браузер просит «text/html» — ему оболочка всегда. Робот превью ссылки
 * (Telegram, Facebook, бот конкурса) шлёт «Accept: *\/*» или вовсе ничего, и
 * получал 404: карточка ссылки на /pitch не строилась, а проверка ссылки
 * видела «страницы нет». Открытым страницам оболочка — на любой GET/HEAD;
 * остальным адресам без «text/html» — по-прежнему 404 в JSON, чтобы опечатка
 * в адресе API не отвечала страницей.
 */
export function wantsAppShell(path: string, method: string, accept: string): boolean {
  if (accept.includes("text/html")) return true;
  if (method !== "GET" && method !== "HEAD") return false;
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return pageMetaFor(p) !== null || OPEN_PAGES.has(p);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Подставить карточку в оболочку. Тег, которого нет, просто не меняется. */
export function withPageMeta(html: string, m: PageMeta): string {
  const attr = (re: RegExp, value: string) => (s: string) => s.replace(re, (_all, a: string, b: string) => `${a}${esc(value)}${b}`);
  const steps: Array<(s: string) => string> = [
    s => s.replace(/<html lang="[^"]*"/, `<html lang="${m.lang}"`),
    s => m.inside ? s : s.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(m.title)}</title>`),
    attr(/(<meta name="description" content=")[^"]*(")/, m.description),
    attr(/(<link rel="canonical" href=")[^"]*(")/, m.url),
    attr(/(<meta property="og:url" content=")[^"]*(")/, m.url),
    attr(/(<meta property="og:title" content=")[^"]*(")/, m.title),
    attr(/(<meta property="og:description" content=")[^"]*(")/, m.description),
    attr(/(<meta property="og:image" content=")[^"]*(")/, m.image),
    attr(/(<meta property="og:locale" content=")[^"]*(")/, m.lang === "ru" ? "ru_RU" : "uz_UZ"),
    attr(/(<meta property="og:locale:alternate" content=")[^"]*(")/, m.lang === "ru" ? "uz_UZ" : "ru_RU"),
    attr(/(<meta name="twitter:card" content=")[^"]*(")/, m.inside ? "summary" : "summary_large_image"),
    attr(/(<meta name="twitter:title" content=")[^"]*(")/, m.title),
    attr(/(<meta name="twitter:description" content=")[^"]*(")/, m.description),
    attr(/(<meta name="twitter:image" content=")[^"]*(")/, m.image),
    // Заглушка #root размечена комментариями в index.html — меняется только она.
    s => s.replace(/<!--root-fallback-->[\s\S]*?<!--\/root-fallback-->/,
      `<!--root-fallback--><div style="max-width:640px;margin:0 auto;padding:64px 24px;font-family:'Manrope',system-ui,sans-serif">${m.fallbackHtml}</div><!--/root-fallback-->`),
  ];
  return steps.reduce((s, f) => f(s), html);
}
