/**
 * Снимки экранов для руководства — с настоящего приложения, а не нарисованные.
 *
 * Запускается в CI (.github/workflows/screenshots.yml): там есть база с засевом
 * (demo-uz: директор, оператор, агенты, супервайзер, мерчандайзер, курьеры),
 * собранный веб и, если задан MOBILE_URL, собранная в веб мобилка (Expo web).
 *
 * Каждый снимок — сценарий: куда зайти, что нажать, что снять и какие элементы
 * пометить цифрами (их координаты уходят в index.json — руководство рисует
 * по ним выноски). Падение одного сценария не останавливает остальные:
 * снимок — материал, чего не вышло — записано в index.json с причиной.
 *
 * Локально: WEB_URL=http://127.0.0.1:3100 node scripts/screenshots.mjs
 */
import { chromium, devices } from "@playwright/test";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/*
  Выноски руководства сверх тех, что заданы в сценариях ниже: scripts/screenshot-marks.json
  вида { "web": { "operator": { "orders": [["ключ", "указатель"]] } }, "mobile": {…} }.
  Авторы руководства добавляют выноски туда, не трогая сценарии.
*/
const EXTRA_MARKS = existsSync("scripts/screenshot-marks.json")
  ? JSON.parse(readFileSync("scripts/screenshot-marks.json", "utf-8"))
  : {};
const extraMarks = (kind, role, screen) => EXTRA_MARKS[kind]?.[role]?.[screen] ?? [];

const WEB = process.env.WEB_URL ?? "http://127.0.0.1:3100";
const MOBILE = process.env.MOBILE_URL ?? "";
const OUT = process.env.OUT ?? "screenshots";
const LANGS = (process.env.LANGS ?? "ru,uz").split(",");
const PASSWORD = "password123";
/*
  Плотность точек веб-снимков. Руководству хватает 1: его выноски рисуются по
  координатам в CSS-пикселях, и снимок ×2 сдвинул бы их. Лендингу нужно 2 —
  кадр в оправе окна на экране Retina иначе мылится. Ветки docs/landing-* ставят
  SHOT_SCALE=2 в .github/workflows/screenshots.yml; руководство эти снимки не
  берёт.
*/
const SHOT_SCALE = Number(process.env.SHOT_SCALE ?? 1);
/*
  ONLY=имя,имя — снять только эти сценарии (проверка на своём стенде перед
  часовым прогоном CI). Сценарий без path продолжает предыдущий: берите их
  вместе. В CI не задаётся.
*/
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;

/** Учётные записи из db/seed.ts — засев, не чьи-то настоящие данные. */
const ACCOUNTS = {
  ceo: "ceo@demo-uz.uz",
  operator: "operator1@demo-uz.uz",
  agent: "agent-urgench@demo-uz.uz",
  supervisor: "supervisor@demo-uz.uz",
  merchandiser: "merch1@demo-uz.uz",
  courier: "courier1@demo-uz.uz",
};

/* ── мини-язык указателей ─────────────────────────────────────────────────
   "text=/…/"   — по видимому тексту (регулярка, обе языковые формы через |)
   "ph=/…/"     — по placeholder
   "testid=x"   — data-testid
   "role=button:/…/" — по роли и имени
   "css=…"      — селектор; суффикс " >> nth=N" — N-й.                          */
function loc(page, spec) {
  let nth = 0;
  const m = /^(.*) >> nth=(\d+)$/.exec(spec);
  if (m) { spec = m[1]; nth = Number(m[2]); }
  const rx = s => new RegExp(s.slice(1, s.lastIndexOf("/")), s.endsWith("/i") ? "i" : "");
  let l;
  if (spec.startsWith("text=")) l = page.getByText(rx(spec.slice(5)));
  else if (spec.startsWith("ph=")) l = page.getByPlaceholder(rx(spec.slice(3)));
  else if (spec.startsWith("testid=")) l = page.getByTestId(spec.slice(7));
  else if (spec.startsWith("role=")) { const [role, name] = spec.slice(5).split(":", 2); l = page.getByRole(role, { name: rx(name) }); }
  else if (spec.startsWith("css=")) l = page.locator(spec.slice(4));
  else throw new Error(`указатель: ${spec}`);
  return l.nth(nth);
}

/* ── сценарии веба по ролям ───────────────────────────────────────────────
   Каждый: { name, path?, do?: [[act, spec, value?]…], marks?: [[key, spec]…] }
   act: click | fill | key | wait                                            */
const T = {
  newOrder: "role=button:/Новый заказ|Yangi buyurtma/",
  lists: "role=button:/Погрузочные листы|Yuklash varaqalari/",
  pending: "text=/^(Ожидает|Kutishda)$/",
  bulkList: "role=button:/Загруз|Yuklash varaqi/",
  makeList: "role=button:/Сформировать лист|Varaqa tuzish/",
  doneNoPrint: "role=button:/Готово, без печати|Tayyor, chop etmasdan/",
  pick: "role=button:/^(Собрать|Yig'ish)$/",
  confirmPick: "role=button:/Подтвердить сборку|Yig'ishni tasdiqlash/",
  newArrival: "role=button:/Новый приход|Yangi kelish/",
  month: "role=tab:/^(Месяц|Oy)$/",
  openOrder: "css=table tbody tr td >> nth=1",
  tab: name => `role=tab:/^(${name})/`, // вкладки «Склада» — role=tab, счётчик после подписи
};

const WEB_SCENARIOS = {
  operator: [
    /*
      Заказы — за месяц: с фильтром «сегодня» в таблице три строки и пустой
      экран под ними. Руководство и лендинг показывают таблицу, а не пустоту.
    */
    { name: "orders", path: "/orders", do: [["click", "text=/^(Этот месяц|Bu oy)$/"], ["wait", 1200]], after: [],
      marks: [["summary", T.pending], ["search", "ph=/Поиск заказов|Buyurtma/"], ["lists", T.lists], ["new", T.newOrder], ["status", "css=table tbody tr [role=combobox] >> nth=0"], ["complete", "text=/^(Выполнен|Bajarildi)$/ >> nth=0"]] },
    // Карточка заказа — страница /orders/:id (панель справа снята 18.09.2026); имя сценария оставлено ради книги.
    { name: "order-panel", path: "/orders", do: [["click", "css=table tbody tr td >> nth=1"], ["wait", 1800]],
      marks: [["status", "testid=order-status"], ["docs", "testid=order-print"], ["money", "testid=order-money"], ["courier", "testid=order-courier"], ["debt", "text=/Долг:|Qarz:/ >> nth=0"]] },
    { name: "quick-order", path: "/orders", do: [["click", T.newOrder], ["wait", 1200]],
      marks: [["shop", "css=[role=dialog] input >> nth=0"]] },
    { name: "loading-list-create", path: "/orders",
      do: [["click", "css=table tbody tr td:first-child button >> nth=0"], ["click", "css=table tbody tr td:first-child button >> nth=1"], ["wait", 600], ["click", T.bulkList], ["wait", 1200]],
      marks: [["make", T.makeList]], after: [] },
    { name: "loading-list-preview", path: null, do: [["click", T.makeList], ["wait", 2500]],
      marks: [["print", "text=/^(Печать|Chop etish)$/"], ["done", T.doneNoPrint]], after: [["click", T.doneNoPrint], ["wait", 600]] },
    { name: "loading-lists", path: "/orders", do: [["click", T.lists], ["wait", 1500]],
      marks: [["pick", T.pick + " >> nth=0"], ["courier", "css=[role=dialog] [role=combobox] >> nth=0"]], after: [] },
    { name: "picking", path: null, do: [["click", T.pick + " >> nth=0"], ["wait", 1500]],
      marks: [["picked", "text=/^(Собрано|Yig'ildi)$/ >> nth=0"], ["confirm", T.confirmPick]] },
    { name: "arrivals", path: "/arrivals", marks: [["new", T.newArrival + " >> nth=0"]] },
    /* Приход — страница с сеткой (25.09.2026): товары пачкой из «Товары в приход»,
       «Пришло» и «Закупка» столбцом. Засев даёт приходы всех трёх статусов. */
    { name: "arrival-picker", path: "/arrivals/new", do: [["click", "testid=arrival-add-products"], ["wait", 1200], ["click", "css=[data-testid^=picker-item-] >> nth=0"], ["click", "css=[data-testid^=picker-item-] >> nth=1"], ["click", "css=[data-testid^=picker-item-] >> nth=2"], ["wait", 400]],
      marks: [["search", "testid=picker-search"], ["all", "testid=picker-all"], ["add", "testid=picker-add"]] },
    { name: "arrival-form", path: "/arrivals/new", do: [["click", "testid=arrival-add-products"], ["wait", 1200], ["click", "css=[data-testid^=picker-item-] >> nth=0"], ["click", "css=[data-testid^=picker-item-] >> nth=1"], ["click", "css=[data-testid^=picker-item-] >> nth=2"], ["click", "css=[data-testid^=picker-item-] >> nth=3"], ["click", "testid=picker-add"], ["wait", 900]],
      marks: [["date", "testid=arrival-date"], ["supplier", "text=/^(Поставщик|Yetkazib beruvchi)$/ >> nth=0"], ["add", "testid=arrival-add-products"], ["scan", "testid=arrival-scan"], ["fill", "testid=arrival-fill-expected"], ["sheet", "testid=arrival-sheet"], ["saveComplete", "testid=arrival-save-complete"]], after: [] },
    { name: "arrival-unloading", path: "/arrivals", do: [["click", "text=/ARR-1004/ >> nth=0"], ["wait", 1800]],
      marks: [["diff", "css=[data-testid^=arrival-diff-] >> nth=0"], ["fill", "testid=arrival-fill-expected"], ["complete", "testid=arrival-complete"]], after: [] },
    { name: "returns", path: "/returns" },
    { name: "warehouse", path: "/warehouse" },
    { name: "warehouse-reports", path: "/warehouse?tab=reports" },
    { name: "products", path: "/products" },
    { name: "product-detail", path: "/products", do: [["click", "css=[data-testid=product-row] >> nth=0"], ["wait", 1500]] },
    { name: "shops", path: "/shops", marks: [["search", "ph=/Название|Nomi|Поиск|Qidir/"]] },
    { name: "barcode", path: "/barcode" },
    /* ── вторая волна: вкладки панели заказа, завершение, детали ───────── */
    { name: "order-documents", path: "/orders", do: [["click", T.openOrder], ["wait", 1800], ["click", "testid=order-print"], ["wait", 700]] },
    { name: "order-complete", path: "/orders", do: [["click", "text=/^(Этот месяц|Bu oy)$/"], ["wait", 1200], ["click", "text=/^(Выполнен|Bajarildi)$/ >> nth=0"], ["wait", 1200]],
      marks: [["submit", "role=button:/Завершить заказ|Buyurtmani tugatish/"]] },
    { name: "arrival-detail", path: "/arrivals", do: [["click", "text=/ARR-1001/ >> nth=0"], ["wait", 1800]], marks: [["labels", "testid=arrival-print-labels"], ["invoice", "testid=arrival-print-invoice"]], after: [] },
    { name: "arrivals-suppliers", path: "/arrivals", do: [["click", "testid=arrivals-tab-counterparties"], ["wait", 1500]], after: [] },
    { name: "product-form", path: "/products", do: [["click", "testid=product-new"], ["wait", 1200]] },
    { name: "shop-detail", path: "/shops", do: [["click", "text=/^(Все магазины|Barcha do'konlar)$/ >> nth=0"], ["wait", 1200], ["click", "css=[data-testid=shop-row] >> nth=0"], ["wait", 1800]] },
    { name: "shops-import", path: "/shops", do: [["click", "role=button:/Импорт|Import/"], ["wait", 1200]] },
    { name: "territories", path: "/shops", do: [["click", "role=button:/Территории|Territoriyalar/"], ["wait", 1500]] },
    /* Вкладки «Склада»: сравнение и перемещения есть только при нескольких складах — в засеве их три. */
    { name: "warehouse-deadstock", path: "/warehouse", do: [["click", T.tab("Мёртвый сток|O'lik stok")], ["wait", 1200]], after: [] },
    { name: "warehouse-reorder", path: null, do: [["click", T.tab("Дозаказ|Qayta buyurtma")], ["wait", 1200]], after: [] },
    { name: "warehouse-forecast", path: null, do: [["click", T.tab("Прогноз|Prognoz")], ["wait", 1500]], after: [] },
    { name: "warehouse-compare", path: null, do: [["click", T.tab("Сравнение|Taqqoslash")], ["wait", 1500]], marks: [["search", "testid=compare-search"], ["table", "testid=compare-table"]], after: [] },
    { name: "warehouse-transfers", path: null, do: [["click", T.tab("Перемещения|Ko'chirishlar")], ["wait", 1500]], marks: [["new", "testid=transfer-new"], ["history", "testid=transfer-history"]], after: [] },
    { name: "warehouse-transfer-form", path: null, do: [["click", "testid=transfer-new"], ["wait", 1000]],
      marks: [["search", "testid=transfer-search"], ["lines", "testid=transfer-lines"], ["submit", "testid=transfer-submit"]], after: [] },
    { name: "warehouse-counts", path: "/warehouse", do: [["click", T.tab("Инвентаризация|Inventarizatsiya")], ["wait", 1500]], marks: [["new", "testid=stock-count-new"]], after: [] },
    /* «Сроки» глазами офиса: деньги по цене продажи, уценку ниже закупки ставит директор (засев: партии и уценка сметаны). */
    { name: "warehouse-expiry", path: "/warehouse?tab=expiry", do: [["scroll", "text=/^(Сроки годности|Yaroqlilik muddati)$/", "start"], ["wait", 700]], after: [],
      marks: [["risk", "testid=expiry-tile-risk"], ["expired", "testid=expiry-tile-expired"], ["sells", "testid=expiry-tile-sells"], ["row", "css=[data-testid^=expiry-row-] >> nth=0"], ["marked", "text=/^(Уценено:|Arzonlashtirilgan:)/ >> nth=0"], ["director", "text=/^(Эта цена ниже закупки — уценку ставит директор|Bu narx xariddan past — arzonlashtirishni direktor qo'yadi)$/ >> nth=0"], ["excel", "role=button:/^Excel$/"]] },
    // Координаты магазина: с карты продаж «Указать координаты» → карточка сразу в правке (?edit=gps).
    { name: "shop-gps", path: "/reports?tab=map", do: [["wait", 1500], ["click", "testid=sales-map-fix-gps >> nth=0"], ["wait", 2000], ["fill", "testid=shop-gps-input", "42.4619, 59.6103"], ["wait", 500]],
      marks: [["gps", "testid=shop-gps-input"], ["save", "role=button:/^(Сохранить|Saqlash)$/"]] },
  ],
  ceo: [
    { name: "dashboard", path: "/",
      marks: [["revenue", "text=/ВЫРУЧКА · СЕГОДНЯ|TUSHUM · BUGUN/"], ["delivered", "text=/Довезено сегодня|Bugun yetkazildi/"], ["debt", "text=/ДОЛГ КЛИЕНТОВ|MIJOZLAR QARZI/"], ["alerts", "css=.neo-card-sm >> nth=0"]] },
    { name: "kpi", path: "/agent/kpi", marks: [["row", "css=table tbody tr >> nth=0"]] },
    { name: "kpi-agent", path: "/agent/kpi", do: [["click", "css=table tbody tr >> nth=0"], ["wait", 2500]] },
    { name: "map", path: "/supervisor", marks: [["states", "text=/На связи|Aloqada/ >> nth=0"]] },
    { name: "plans", path: "/supervisor/plans" },
    { name: "plans-month", path: "/supervisor/plans", do: [["click", T.month + " >> nth=0"], ["wait", 2000]] },
    { name: "reports", path: "/reports" },
    { name: "reports-debts", path: "/reports?tab=debts" },
    /*
      P&L — на «12 мес.»: с умолчанием «30 дней» столбцов ровно два, и график
      выглядит сломанным (одна косая линия). Руководству это тоже полезнее:
      динамика по месяцам — то, ради чего экран открывают.
    */
    { name: "pnl", path: "/pnl", do: [["click", "role=button:/12 мес\.|12 oy/"], ["wait", 1200]], after: [] },
    { name: "salaries", path: "/salaries", marks: [["payAll", "text=/Выдать всем|Hammaga berish/ >> nth=0"]] },
    { name: "users", path: "/users" },
    { name: "audit-log", path: "/audit-log" },
    { name: "control", path: "/control", marks: [["money", "text=/^(Наличные на руках|Qo'ldagi naqd pul)$/"], ["risk", "text=/^(Сотрудники по индексу риска|Xodimlar xavf indeksi bo'yicha)$/"], ["disputes", "text=/^(Спорных доставок|Nizoli yetkazishlar)$/ >> nth=0"]] },
    { name: "settings", path: "/settings" },
    { name: "billing", path: "/billing" },
    { name: "notifications", path: "/notifications" },
    /* ── вторая волна: отчёты по вкладкам, выплаты, разделы настроек ────── */
    { name: "reports-sales", path: "/reports?tab=sales" },
    // Сверху — прогноз плана; в первые три рабочих дня месяца вместо цветов «рано судить».
    { name: "reports-agents", path: "/reports?tab=agents",
      marks: [["forecast", "testid=forecast-card"], ["tones", "role=radiogroup:/^(Цвет прогноза|Prognoz rangi)$/"], ["need", "text=/^(НУЖНО В ДЕНЬ|KUNIGA KERAK)$/"], ["row", "testid=forecast-row >> nth=0"]] },
    { name: "salaries-payouts", path: "/salaries", do: [["click", "testid=salaries-tab-payouts"], ["wait", 1200]], after: [] },
    { name: "users-invite", path: "/users", do: [["click", "role=button:/^(Создать|Yaratish)$/"], ["wait", 1000]] },
    { name: "settings-company", path: "/settings?section=company" },
    { name: "settings-invoices", path: "/settings?section=invoices", marks: [["templates", "testid=invoice-template-compact"], ["toggles", "testid=invoice-showShopPhone"], ["preview", "testid=invoice-preview"]] },
    { name: "settings-branding", path: "/settings?section=branding" },
    { name: "settings-warehouses", path: "/settings?section=warehouses" },
    { name: "settings-prices", path: "/settings?section=prices" },
    /* Прайс-лист — сетка по всему каталогу и вкладка «Магазины» (25.09.2026).
       Засев: первый список «Сети — минус 5 %», второй «Опт — от количества». */
    { name: "price-list", path: "/settings?section=prices", do: [["click", "css=[data-testid^=price-list-open-] >> nth=0"], ["wait", 1800]],
      marks: [["rule", "testid=price-list-rule"], ["grid", "testid=price-grid"], ["own", "testid=price-grid-only-own"], ["bulk", "testid=price-grid-bulk-pct"]], after: [] },
    { name: "price-list-shops", path: "/settings?section=prices", do: [["click", "css=[data-testid^=price-list-open-] >> nth=0"], ["wait", 1800], ["click", "testid=price-list-tab-shops"], ["wait", 800]],
      marks: [["search", "testid=price-shops-search"], ["shops", "testid=price-shops"], ["save", "testid=price-shops-save"]], after: [] },
    // Ступени — свёрнутый блок под сеткой, ниже первого экрана: раскрыть
    // «Цена от количества», клик в «от, шт» прокручивает к ступеням.
    { name: "price-list-tiers", path: "/settings?section=prices", do: [["click", "css=[data-testid^=price-list-open-] >> nth=1"], ["wait", 1800], ["click", "text=/^(Цена от количества|Miqdordan narx)/"], ["wait", 400], ["click", "testid=price-tier-min"], ["wait", 500]],
      marks: [["tiers", "testid=price-tiers"], ["add", "testid=price-tier-add"]], after: [] },
    { name: "settings-apikeys", path: "/settings?section=apikeys" },
    { name: "settings-access", path: "/settings?section=access" },
    { name: "settings-telegram", path: "/settings?section=telegram" },
    { name: "settings-onec", path: "/settings?section=onec" },
    { name: "plans-norms", path: "/supervisor/plans", do: [["click", "role=tab:/^(Нормы|Normalar)$/"], ["wait", 1500]], after: [] },
    { name: "plans-reports", path: "/supervisor/plans", do: [["click", "role=tab:/^(Отчёты|Hisobotlar)$/"], ["wait", 1500]], after: [] },
    { name: "map-shops", path: "/supervisor", do: [["click", "role=button:/^(Магазины|Do'konlar)$/"], ["wait", 1500]], after: [] },
    { name: "support", path: "/support" },
    /* ── «Отчёты» директора 02–04.10.2026: прибыль, ABC, прогноз, карта продаж; «Сроки» ──
       Засев: оптовик со скидкой и арбузом ниже закупки (тревожные строки), замолчавший
       Бешмерган и Нукус без координат (карта), партии со сроком и уценка сметаны. */
    { name: "reports-profit", path: "/reports?tab=profit",
      marks: [["period", "role=group:/^(Период|Davr)$/ >> nth=0"], ["excel", "role=button:/^Excel$/"], ["totals", "testid=profit-totals"], ["reconcile", "testid=profit-reconcile"], ["by", "role=radiogroup:/^(Разрез|Kesim)$/"], ["alarm", "testid=profit-alarm"]] },
    { name: "reports-profit-alarm", path: "/reports?tab=profit&alarm=1",
      marks: [["alarm", "testid=profit-alarm"], ["loss", "css=[data-testid=profit-row][data-flag=loss] >> nth=0"], ["low", "css=[data-testid=profit-row][data-flag=low] >> nth=0"], ["why", "text=/^(ПОЧЕМУ|NEGA)$/"]] },
    { name: "reports-abc", path: "/reports?tab=abc",
      marks: [["of", "role=radiogroup:/^(Что делим|Nimani bo'lamiz)$/"], ["metric", "role=radiogroup:/^(По чему|Nima bo'yicha)$/"], ["tiles", "testid=abc-totals"], ["cStock", "testid=abc-c-stock"], ["cls", "role=radiogroup:/^(Класс|Sinf)$/"], ["excel", "role=button:/^Excel$/"]] },
    { name: "reports-abc-shops", path: "/reports?tab=abc&of=shop",
      marks: [["tiles", "testid=abc-totals"], ["idle", "testid=abc-idle-a"], ["idleShop", "testid=abc-idle-shop >> nth=0"]] },
    // Главная ниже плиток: прогноз плана и «Сгорит на складе».
    { name: "dashboard-forecast", path: "/", do: [["scroll", "testid=forecast-compact", "start"], ["wait", 900]],
      marks: [["forecast", "testid=forecast-compact"], ["early", "testid=forecast-early-note"], ["lagging", "testid=forecast-lagging"], ["allAgents", "role=button:/^(Все агенты|Barcha agentlar)$/"], ["expiry", "testid=expiry-home-card"]] },
    { name: "warehouse-expiry", path: "/warehouse?tab=expiry", do: [["scroll", "text=/^(Сроки годности|Yaroqlilik muddati)$/", "start"], ["wait", 700]], after: [],
      marks: [["risk", "testid=expiry-tile-risk"], ["expired", "testid=expiry-tile-expired"], ["row", "css=[data-testid^=expiry-row-] >> nth=0"], ["markdown", "css=[data-testid^=expiry-markdown-] >> nth=0"], ["belowCost", "text=/^(Ниже закупки на|Xariddan .+ past)/ >> nth=0"], ["marked", "text=/^(Уценено:|Arzonlashtirilgan:)/ >> nth=0"]] },
    { name: "warehouse-expiry-markdown", path: "/warehouse?tab=expiry", do: [["click", "css=[data-testid^=expiry-markdown-] >> nth=1"], ["wait", 900]],
      marks: [["pct", "testid=markdown-pct"], ["price", "testid=markdown-price"], ["belowCost", "testid=markdown-below-cost"], ["submit", "testid=markdown-submit"]] },
    // Карта продаж: верх (период, плитки, карта всей сети), магазин на карте, районы, списки.
    { name: "reports-map", path: "/reports?tab=map", do: [["wait", 2500]],
      marks: [["period", "role=group:/^(Период|Davr)$/ >> nth=0"], ["totals", "testid=sales-map-totals"], ["legend", "testid=sales-map-legend"]] },
    { name: "reports-map-shop", path: "/reports?tab=map", do: [["wait", 1500], ["click", "css=[data-testid=sales-map-silent-row] button >> nth=0"], ["wait", 3000]],
      marks: [["legend", "testid=sales-map-legend"], ["selected", "testid=sales-map-selected"], ["open", "css=[data-testid=sales-map-selected] a >> nth=0"], ["visit", "css=[data-testid=sales-map-selected] button >> nth=0"]] },
    { name: "reports-map-areas", path: "/reports?tab=map", do: [["wait", 1500], ["scroll", "testid=sales-map-areas", "start"], ["wait", 900]],
      marks: [["areas", "testid=sales-map-areas"], ["area", "testid=sales-map-area >> nth=0"], ["plan", "testid=sales-map-plan-area >> nth=0"]] },
    { name: "reports-map-lists", path: "/reports?tab=map", do: [["wait", 1500], ["scroll", "testid=sales-map-silent", "start"], ["wait", 900]],
      marks: [["silent", "testid=sales-map-silent"], ["silentRow", "testid=sales-map-silent-row >> nth=0"], ["nogps", "testid=sales-map-nogps"], ["fixGps", "testid=sales-map-fix-gps >> nth=0"]] },
  ],
  supervisor: [
    { name: "map", path: "/supervisor" },
    { name: "plans", path: "/supervisor/plans" },
    { name: "plans-month", path: "/supervisor/plans", do: [["click", T.month + " >> nth=0"], ["wait", 2000]] },
    { name: "kpi", path: "/agent/kpi" },
    { name: "plans-norms", path: "/supervisor/plans", do: [["click", "role=tab:/^(Нормы|Normalar)$/"], ["wait", 1500]], after: [] },
    { name: "map-shops", path: "/supervisor", do: [["click", "role=button:/^(Магазины|Do'konlar)$/"], ["wait", 1500]], after: [] },
    { name: "shops", path: "/shops" },
    { name: "reports", path: "/reports" },
  ],
  agent: [
    { name: "home", path: "/agent" }, { name: "shops", path: "/agent/shops" }, { name: "order-new", path: "/orders/new" },
    { name: "orders", path: "/orders" }, { name: "plans", path: "/agent/plans" }, { name: "debts", path: "/agent/debts" }, { name: "kpi", path: "/agent/kpi" },
    { name: "catalog", path: "/catalog" },
  ],
  merchandiser: [{ name: "home", path: "/agent" }, { name: "plans", path: "/agent/plans" }],
  courier: [{ name: "deliveries", path: "/deliveries" }],
};

/* ── сценарии мобилки (Expo Router, web) ─────────────────────────────────── */
const M = {
  done: "text=/^(Готово|Tayyor)$/",
  detail: "text=/^(Оформить подробно|Batafsil rasmiylashtirish)$/",
  fail: "text=/^(Не доставлено|Yetkazilmadi)$/",
  cancel: "text=/^(Отмена|Bekor)$/",
};
const MOBILE_SCENARIOS = {
  agent: [
    { name: "home", path: "/", marks: [["visits", "text=/Визиты сегодня|Bugungi tashriflar/"], ["debts", "text=/^(ДОЛГИ|QARZLAR)/"]] },
    { name: "shops", path: "/shops" },
    { name: "catalog", path: "/catalog" },
    { name: "order-step1", path: "/order/new" },
    { name: "order-step2", path: "/order/new?shopId=1&shopName=Demo", do: [["wait", 1500]] },
    { name: "orders", path: "/orders" },
    { name: "plan", path: "/plan", marks: [["done", M.done + " >> nth=0"]] },
    { name: "debts", path: "/debts" },
    { name: "gps", path: "/gps" },
    { name: "salary", path: "/salary" },
    { name: "profile", path: "/profile", marks: [["lang", "text=/^(ЯЗЫК|TIL)$/"]] },
    { name: "notifications", path: "/notifications" },
    /* ── вторая волна: страница товара, выбор товаров, итог заказа, карточки ── */
    { name: "product", path: "/product/1", do: [["wait", 1500]], marks: [["price", "text=/^(ЦЕНА ЗА|.* NARXI)/"], ["stock", "text=/^(ОСТАТОК|QOLDIQ)$/"], ["qty", "testid=qty"], ["toOrder", "text=/^(В заказ|Buyurtmaga) · /"]] },
    /* Окно выбора открывается само, пока корзина пуста; товар добавляется нажатием на строку, «−»/«+» появляются после. */
    { name: "order-picker", path: "/order/new?shopId=1&shopName=Demo", do: [["wait", 1800]],
      marks: [["row", "css=[data-testid^=picker-stock-] >> nth=0"], ["done", "testid=picker-done"], ["likeLast", "testid=like-last-time"], ["sellFirst", "testid=picker-chip-sell-first"], ["sellRow", "css=[data-testid^=picker-sell-first-] >> nth=0"], ["was", "css=[data-testid^=picker-was-] >> nth=0"], ["lastTime", "css=[data-testid^=last-time-]:not([data-testid=last-time-skipped]) >> nth=0"]], after: [] },
    { name: "order-step3", path: null,
      do: [["click", "css=[data-testid^=picker-stock-] >> nth=0"], ["wait", 400], ["click", "css=[data-testid^=stepper-plus-] >> nth=0"], ["click", "testid=picker-done"], ["wait", 800], ["click", "text=/Продолжить|Davom etish/"], ["wait", 1200]],
      marks: [["confirm", "text=/Подтвердить заказ|Buyurtmani tasdiqlash/"]], after: [] },
    { name: "order-detail", path: "/orders", do: [["wait", 1200], ["click", "text=/^ORD-\\d+/ >> nth=0"], ["wait", 1500]], after: [] },
    { name: "shop-detail", path: "/shop/1", do: [["wait", 1500]] },
    { name: "shop-new", path: "/shop/new", do: [["wait", 1200]] },
    { name: "barcode", path: "/barcode", do: [["wait", 1200]] },
    // «Продать первым»: фишка в каталоге, бирка на фото, цена до уценки зачёркнута (засев: уценка сметаны).
    { name: "catalog-sell-first", path: "/catalog", do: [["wait", 1200], ["click", "testid=catalog-chip-sell-first"], ["wait", 800]],
      marks: [["chip", "testid=catalog-chip-sell-first"], ["badge", "css=[data-testid^=catalog-sell-first-] >> nth=0"], ["was", "css=[data-testid^=catalog-was-] >> nth=0"]] },
  ],
  courier: [
    { name: "home", path: "/" },
    { name: "deliveries", path: "/deliveries",
      marks: [["all", "text=/Выехал по всем|Hammasiga yo'lga chiqdim/ >> nth=0"], ["delivered", "text=/^(Доставлено|Yetkazildi)$/ >> nth=0"], ["detail", M.detail + " >> nth=0"], ["fail", M.fail + " >> nth=0"]] },
    { name: "deliver", path: "/deliveries", do: [["click", M.detail + " >> nth=0"], ["wait", 2500]],
      marks: [["result", "text=/^(Частичный возврат|Qisman qaytarish)$/"], ["submit", "text=/ЗАВЕРШИТЬ ДОСТАВКУ|YETKAZISHNI YAKUNLASH/i"]] },
    { name: "fail-reason", path: "/deliveries", do: [["click", M.fail + " >> nth=0"], ["wait", 1200]] },
    { name: "profile", path: "/profile" },
  ],
  merchandiser: [
    { name: "home", path: "/" },
    { name: "plan", path: "/plan", marks: [["done", M.done + " >> nth=0"]] },
    { name: "visit-report", path: "/merchandiser/visit?planId=1&shopId=1&shopName=Demo", do: [["wait", 2500]] },
    { name: "shops", path: "/shops" },
    { name: "profile", path: "/profile" },
  ],
  supervisor: [
    { name: "home", path: "/" }, { name: "map", path: "/tracking" }, { name: "plans", path: "/plans" }, { name: "targets", path: "/targets" }, { name: "shops", path: "/shops" },
    { name: "debtors", path: "/debtors" },
  ],
};

/* ── веб в браузере телефона (глава «Веб с телефона») ─────────────────────
   Тот же веб и те же учётные записи, что у WEB_SCENARIOS, но окно телефона:
   уже 768 точек веб рисует телефонный вид (#119, #120) — вкладки внизу,
   «Мой день», «План», профиль. Указатели — role=, testid= и css: боковое
   меню на телефоне спрятано, но в разметке есть и несёт те же слова
   («Магазины», «Уведомления»); text= нашёл бы первым его, невидимое. */
const PWA_VIEW = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
  // Точка — Ургенч, как у мобилки: полевые роли шлют место раз в десять минут.
  geolocation: { latitude: 41.5506, longitude: 60.6317 }, permissions: ["geolocation"],
};
const TABS = "css=nav.bottom-nav-premium";
const PWA_SCENARIOS = {
  agent: [
    { name: "home", path: "/agent",
      marks: [["menu", "role=button:/^(Меню|Menyu)$/"], ["bell", "role=button:/^(Уведомления|Bildirishnomalar)$/"], ["visits", "text=/^(Визиты сегодня|Bugungi tashriflar)$/"], ["allPlans", "role=button:/^(Все планы|Barcha rejalar)$/"], ["done", "role=button:/^(Готово|Bajarildi)$/ >> nth=0"], ["tabs", TABS]] },
    /* Список меню прокручивается внутри себя: пункт ниже его края (у агента
       это «Сканер», «GPS») остаётся на экране по координатам, но закрыт
       кнопками низа — выноска легла бы на «РУС». Метим верхние пункты.
       «Справки» у засева нет: руководство подключают организации отдельно. */
    { name: "menu", path: "/agent", do: [["click", "role=button:/^(Меню|Menyu)$/"], ["wait", 800]],
      marks: [["kpi", "role=button:/^KPI$/"], ["newOrder", "role=button:/^(Новый заказ|Yangi buyurtma)$/ >> nth=0"], ["lang", "role=button:/^(РУС|UZB)$/ >> nth=0"], ["theme", "role=button:/^(Тёмная тема|Светлая тема|Qorong'i mavzu|Yorug' mavzu)$/"], ["logout", "role=button:/^(Выйти|Chiqish)$/"]] },
    { name: "plans", path: "/agent/plans",
      marks: [["quota", "text=/^(План месяца|Oylik reja)$/"], ["day", "testid=phone-plan-day"], ["skip", "role=button:/^(Отложить|Keyinga)$/ >> nth=0"], ["order", "role=button:/^(Заказ|Buyurtma)$/ >> nth=0"], ["photo", "role=button:/^(Отметить с фото|Foto bilan belgilash)$/ >> nth=0"], ["done", "role=button:/^(Готово|Tayyor)$/ >> nth=0"]] },
    { name: "shops", path: "/agent/shops",
      marks: [["search", "ph=/Поиск магазинов|Do'kon qidirish/"], ["near", "role=button:/^(Сначала ближайшие|Avval yaqinlari)$/"], ["add", "role=button:/^(Добавить магазин|Do'kon qo'shish)$/"], ["all", "testid=phone-territory >> nth=0"]] },
    // Два товара в корзину: у них «− n +», у третьего ещё «В корзину», внизу — плашка.
    { name: "catalog", path: "/catalog", do: [["click", "css=[data-testid^=catalog-add-] >> nth=0"], ["wait", 400], ["click", "css=[data-testid^=catalog-add-] >> nth=0"], ["wait", 800]],
      marks: [["search", "ph=/Название или код|Nomi yoki kodi/"], ["stepper", "css=[data-testid^=catalog-stepper-] >> nth=0"], ["add", "css=[data-testid^=catalog-add-] >> nth=0"], ["cart", "testid=catalog-cart-bar"], ["checkout", "testid=catalog-checkout"]], after: [] },
    // Имена меток прежние — они входят в имена картинок собранной книги: new — отбор по состоянию, rings — заголовок дня.
    { name: "orders", path: "/orders",
      marks: [["refresh", "role=button:/^(Обновить|Yangilash)$/"], ["new", "testid=agent-orders-all"], ["rings", "css=.order-day-head >> nth=0"], ["row", "testid=agent-order-row >> nth=0"], ["fab", "testid=agent-orders-fab"]] },
    /* «Продать первым» (засев: уценка сметаны): фишка оставляет уценённые; карточка товара — цена до уценки зачёркнута. */
    { name: "catalog-sell-first", path: "/catalog", do: [["click", "testid=catalog-chip-sell-first"], ["wait", 700]],
      marks: [["chip", "testid=catalog-chip-sell-first"], ["badge", "css=[data-testid^=catalog-sell-first-] >> nth=0"]], after: [] },
    { name: "catalog-sheet-sell-first", path: null, do: [["click", "css=[data-testid^=catalog-card-] button >> nth=0"], ["wait", 900]],
      marks: [["sheet", "testid=catalog-sheet-markdown"]] },
    // Заказ магазину №1: у агента засева есть его прошлые заказы — «Как в прошлый раз» и «в прошлый раз: N».
    { name: "order-new", path: "/orders/new?shopId=1", do: [["wait", 1500]],
      marks: [["like", "testid=order-like-last-time"], ["search", "testid=product-search"], ["sellFirst", "css=[data-testid^=product-sell-first-] >> nth=0"], ["last", "css=[data-testid^=product-last-] >> nth=0"]] },
    // Профиль длиннее экрана: снимаем низ — «Оформление» с языком и выход.
    { name: "profile", path: "/settings", do: [["click", "text=/^(Язык|Til)$/"], ["key", "End"], ["wait", 600]],
      marks: [["theme", "text=/^(Тема|Mavzu)$/"], ["lang", "text=/^(Язык|Til)$/"], ["logout", "testid=profile-logout"]], after: [] },
  ],
  courier: [
    { name: "home", path: "/courier",
      marks: [["stats", "text=/^(Ожидают|Kutilmoqda)$/"], ["progress", "text=/^(Прогресс дня|Kun jarayoni)$/"], ["deliveries", "testid=courier-deliveries"], ["tabs", TABS]] },
    { name: "deliveries", path: "/deliveries",
      marks: [["summary", "text=/^(Ожидают \\d+ · В пути \\d+|Kutmoqda \\d+ · Yo'lda \\d+)$/"], ["map", "role=link:/^(На карте|Xaritada)$/ >> nth=0"], ["cash", "css=input[type=number] >> nth=0"], ["delivered", "role=button:/^(Доставлено|Yetkazildi)$/ >> nth=0"], ["fail", "role=button:/^(Не доставлено|Yetkazilmadi)$/ >> nth=0"]] },
  ],
  supervisor: [
    { name: "home", path: "/dashboard",
      marks: [["debts", "testid=oversight-debts"], ["trend", "text=/^(Динамика продаж|Sotuvlar dinamikasi)$/"], ["range", "role=tab:/^(7д|7 k)$/"], ["tabs", TABS]] },
  ],
  operator: [
    { name: "orders", path: "/orders",
      marks: [["lists", T.lists], ["new", "role=button:/^(Новый заказ|Yangi buyurtma)$/"], ["tabs", TABS]] },
  ],
};

const index = { web: [], mobile: [], pwa: [], failures: [] };

const settle = async page => {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(900); // анимации появления
};

async function act(page, [what, spec, value]) {
  if (what === "wait") return page.waitForTimeout(Number(spec));
  if (what === "key") return page.keyboard.press(spec);
  const l = loc(page, spec);
  if (what === "click") return l.click({ timeout: 8_000 }).catch(() => l.click({ timeout: 4_000, force: true }));
  if (what === "fill") return l.fill(value, { timeout: 8_000 });
  // Блок ниже первого экрана: снимок — окно, а не вся страница. value — "start" или "center" (по умолчанию).
  if (what === "scroll") return l.evaluate((el, block) => el.scrollIntoView({ block: block || "center" }), value ?? null, { timeout: 8_000 });
}

async function marksOf(page, marks = []) {
  const out = [];
  for (const [key, spec] of marks) {
    try {
      const box = await loc(page, spec).boundingBox({ timeout: 4_000 });
      if (box) out.push({ key, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) });
    } catch { /* элемента нет на этом языке/экране — выноски не будет */ }
  }
  return out;
}

async function runScenarios(page, base, scenarios, dir, entry, kind, role) {
  for (const sc of scenarios) {
    if (ONLY && !ONLY.has(sc.name)) continue;
    try {
      if (sc.path) { await page.goto(`${base}${sc.path}`, { waitUntil: "domcontentloaded" }); await settle(page); }
      for (const step of sc.do ?? []) await act(page, step);
      let marks = await marksOf(page, [...(sc.marks ?? []), ...extraMarks(kind, role, sc.name)]);
      // Телефонный кадр — один экран, а страница длиннее: метка ниже края
      // легла бы цифрой на нижнюю кромку снимка. Такой выноски просто нет.
      if (kind === "pwa") marks = marks.filter(m => m.y >= 0 && m.y + m.h <= PWA_VIEW.viewport.height);
      // Вебу — хотя бы верх элемента в окне: метка ниже края рисовалась
      // цифрой на нижней кромке снимка, у пустого места. Мобилку не трогаем:
      // подписи нижних вкладок стоят у самого края и нужны.
      else if (kind === "web") { const vh = page.viewportSize()?.height ?? 0; if (vh) marks = marks.filter(m => m.y + Math.min(m.h, 40) > 0 && m.y < vh - 8); }
      await page.screenshot({ path: join(dir, `${sc.name}.png`) });
      entry.push({ screen: sc.name, path: sc.path, marks });
      console.log(`  ${dir}/${sc.name} (${marks.length} меток)`);
      for (const step of sc.after ?? []) await act(page, step).catch(() => {});
      if (sc.do?.length && !sc.after) await page.keyboard.press("Escape").catch(() => {});
    } catch (e) {
      index.failures.push({ where: dir, step: sc.name, error: String(e).slice(0, 300) });
    }
  }
}

/*
  kind "pwa" — тот же веб в окне телефона (PWA_VIEW, PWA_SCENARIOS): вход тот
  же, снимки — в свою папку и свой список index.json. Экран входа снимает
  только "web".
*/
async function shootWeb(browser, kind = "web", byRole = WEB_SCENARIOS, view = { viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOT_SCALE }) {
  for (const lang of LANGS) {
    if (kind === "web") {
      const ctx = await browser.newContext({ ...view, locale: lang === "uz" ? "uz" : "ru" });
      await ctx.addInitScript(l => { try { localStorage.setItem("lang", l); } catch {} }, lang);
      const page = await ctx.newPage();
      await page.goto(`${WEB}/login`).catch(() => {});
      await settle(page);
      const dir = join(OUT, "web", lang, "login"); mkdirSync(dir, { recursive: true });
      const marks = await marksOf(page, [["email", "testid=login-email"], ["password", "testid=login-password"], ["submit", "testid=login-submit"]]);
      await page.screenshot({ path: join(dir, "login.png") });
      index.web.push({ lang, role: "login", screen: "login", file: `web/${lang}/login/login.png`, marks });
      await ctx.close();
    }
    for (const [role, email] of Object.entries(ACCOUNTS)) {
      const scenarios = byRole[role];
      if (!scenarios) continue;
      const ctx = await browser.newContext({ ...view, locale: lang === "uz" ? "uz" : "ru" });
      await ctx.addInitScript(l => { try { localStorage.setItem("lang", l); } catch {} }, lang);
      const page = await ctx.newPage();
      try {
        await page.goto(`${WEB}/login`);
        await page.getByTestId("login-email").fill(email);
        await page.getByTestId("login-password").fill(PASSWORD);
        await page.getByTestId("login-submit").click();
        await page.waitForURL(u => !new URL(u).pathname.startsWith("/login"), { timeout: 20_000 });
      } catch (e) {
        index.failures.push({ where: `${kind}/${lang}/${role}`, step: "login", error: String(e).slice(0, 300) });
        await ctx.close();
        continue;
      }
      const dir = join(OUT, kind, lang, role); mkdirSync(dir, { recursive: true });
      const entry = [];
      await runScenarios(page, WEB, scenarios, dir, entry, kind, role);
      for (const e of entry) index[kind].push({ lang, role, ...e, file: `${kind}/${lang}/${role}/${e.screen}.png` });
      await ctx.close();
    }
  }
}

async function shootMobile(browser) {
  /*
    Профиль «iPhone 13» у Playwright даёт видимую область 390×664 — экран без
    системных полос. Руководству этого достаточно; лендингу нужен телефон
    целиком, 390×844, иначе корпус в оправе выходит приземистым, как у старых
    моделей. Ветки docs/landing-* ставят MOBILE_TALL=1.
  */
  const phone = process.env.MOBILE_TALL
    ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } }
    : devices["iPhone 13"];
  for (const lang of LANGS) {
    for (const [role, scenarios] of Object.entries(MOBILE_SCENARIOS)) {
      const email = ACCOUNTS[role];
      // Геолокация выдана, как на телефоне агента в работе. Без неё «План»
      // вешал жёлтый баннер «Геолокация выключена — визиты не подтверждаются»,
      // а лендинг рядом подписывает кадр «Отмечен по GPS» (25.09.2026).
      // Точка — Ургенч, где стоят магазины засева.
      const ctx = await browser.newContext({
        ...phone, locale: lang === "uz" ? "uz" : "ru",
        geolocation: { latitude: 41.5506, longitude: 60.6317 }, permissions: ["geolocation"],
      });
      // AsyncStorage в вебе — localStorage с тем же ключом, что и на телефоне.
      await ctx.addInitScript(l => { try { localStorage.setItem("app_lang", l); } catch {} }, lang);
      const page = await ctx.newPage();
      const dir = join(OUT, "mobile", lang, role); mkdirSync(dir, { recursive: true });
      const entry = [];
      try {
        await page.goto(`${MOBILE}/`, { waitUntil: "domcontentloaded" });
        await settle(page);
        if (role === "agent") {
          const marks = await marksOf(page, [["email", "ph=/you@company.com/"], ["password", "ph=/••••••••/"], ["submit", "role=button:/Войти|Kirish/"]]);
          await page.screenshot({ path: join(dir, "login.png") });
          entry.push({ screen: "login", path: "/", marks });
        }
        await page.getByPlaceholder("you@company.com").fill(email);
        await page.getByPlaceholder("••••••••").fill(PASSWORD);
        await page.getByRole("button", { name: /Войти|Kirish/ }).first().click();
        await page.waitForTimeout(2500);
        await settle(page);
      } catch (e) {
        index.failures.push({ where: `mobile/${lang}/${role}`, step: "login", error: String(e).slice(0, 300) });
        await ctx.close();
        continue;
      }
      await runScenarios(page, MOBILE, scenarios, dir, entry, "mobile", role);
      for (const e of entry) index.mobile.push({ lang, role, ...e, file: `mobile/${lang}/${role}/${e.screen}.png` });
      await ctx.close();
    }
  }
}

const browser = await chromium.launch();
try {
  await shootWeb(browser);
  await shootWeb(browser, "pwa", PWA_SCENARIOS, PWA_VIEW);
  if (MOBILE) await shootMobile(browser);
} finally {
  await browser.close();
}
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 2));
console.log(`web: ${index.web.length}, pwa: ${index.pwa.length}, mobile: ${index.mobile.length}, не вышло: ${index.failures.length}`);
for (const f of index.failures) console.log(`  ✗ ${f.where} ${f.step}: ${f.error}`);
