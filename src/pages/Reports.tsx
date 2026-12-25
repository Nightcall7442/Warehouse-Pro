import { useCallback, useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useChosenInView } from "@/hooks/useChosenInView";
import { differenceInCalendarDays, subDays } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { ChevronDown, FileDown, Printer, LayoutDashboard, ShoppingCart, Award, LayoutGrid, Wallet, CircleSlash, TrendingUp, ChartBarStacked, MapPinned } from "lucide-react";
import { exportToExcel } from "@/lib/excel";
import { saveBook } from "@/lib/excel-book";
import { exportToPDF } from "@/lib/export";
import { useIsMobile } from "@/hooks/use-mobile";
import { ActionBar, type PageAction } from "@/components/ActionBar";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import type { TabKey } from "@/components/reports/report-constants";
import { agentProductRows, ownNote, snapshotHtml, snapshotSheets, totalsOf } from "@/components/reports/report-snapshot";
import { PeriodPicker } from "@/components/reports/ReportCharts";
import { DateRangePicker } from "@/components/DateRangePicker";
import { parseDay, rangeText, shiftDay } from "@/lib/date-range";
import { OverviewTab } from "@/components/reports/OverviewTab";
import { SalesTab } from "@/components/reports/SalesTab";
import { AgentsTab, type AgentRow } from "@/components/reports/AgentsTab";
import { AgentProductsTab } from "@/components/reports/AgentProductsTab";
import { ReportsHub } from "@/components/reports/ReportsHub";
import { DebtorsPanel } from "@/components/debts/DebtorsPanel";
import { DebtJournalPanel } from "@/components/debts/DebtJournalPanel";
import { NoOrderVisitsTab } from "@/components/reports/NoOrderVisitsTab";
import { ProfitTab } from "@/components/reports/ProfitTab";
import { AbcTab } from "@/components/reports/AbcTab";
import { SalesMapTab } from "@/components/reports/SalesMapTab";
import { PlanForecastCard } from "@/components/plans/PlanForecast";
import { useUrlState, urlEnum } from "@/hooks/useUrlState";
import { canSupervise } from "@/lib/permissions";
import { keepPreviousData } from "@tanstack/react-query";
import { SectionPeriodPicker } from "@/components/SectionPeriodPicker";
import { useSectionPeriod } from "@/hooks/useSectionPeriod";

const TAB_KEYS: readonly TabKey[] = ["overview", "sales", "agents", "debts", "noorder", "profit", "abc", "map", "all"];
/** Разделы со своим периодом в адресе: общий переключатель дней, «Сводка» и печать там ничего не меняют. */
const OWN_PERIOD: readonly TabKey[] = ["noorder", "profit", "abc", "map"];
const TAB_CODEC = urlEnum<TabKey>(TAB_KEYS, "overview");

/**
 * «Отчёты» — рабочее место директора, а не витрина чисел.
 *
 * «Выручка 12 млн» без точки отсчёта не отвечает ни на один вопрос, с которым
 * сюда приходят: сколько заработали, кто из агентов везёт, что продаётся, где
 * деньги зависли.
 *
 * ── Откуда берётся точка отсчёта ────────────────────────────────────────────
 *
 * Тот же запрос, за предыдущий такой же промежуток. Ничего нового на сервере
 * для этого не понадобилось: analytics.agentPerformance принимает даты, и
 * второй вызов с прошлым окном даёт и итоги для сравнения, и выручку каждого
 * агента «тогда» — колонку, ради которой на вкладку агентов и заходят.
 *
 * ── Почему agentPerformance, а не getAgentPerformance ───────────────────────
 *
 * Оба существуют и считают выручку агентов по-разному. reports.* берёт любой
 * неудалённый заказ, включая отменённые и возвращённые; analytics.* — только
 * доставленные, тем же набором, что «Продажи по магазинам» рядом. Пока
 * страница звала первый, вкладка «Агенты» и вкладка «Продажи» показывали
 * разные деньги за один и тот же период.
 *
 * ── Один разбор отказов на все запросы ──────────────────────────────────────
 *
 * Их девять, а разбор стоял у одного. Упавший запрос отдаёт undefined, и
 * раздел печатал своё «Нет данных» — то есть отказ сервера выглядел ровно как
 * честный ответ «за месяц не продали ничего».
 */

export default function Reports() {
  /*
    Вкладка — в адресе: плитка «Долг» на главной ведёт сразу в «Долги», а
    ссылка на «Визиты без заказа» с периодом и агентом открывается тем же
    разделом. Раньше вкладка читалась из адреса один раз и дальше жила в
    памяти — переключение в адрес не попадало, и обновление страницы
    возвращало в «Обзор».

    «Без заказа» — директору, офису и супервайзеру (reports.noOrderVisits —
    managementQuery); мерчендайзеру «Отчёты» открыты ради полки.
  */
  const { user } = useAuth();
  const seesNoOrder = user?.role === "ceo" || user?.role === "operator" || user?.role === "supervisor";
  const [urlTab, setTab] = useUrlState<TabKey>("tab", "overview", TAB_CODEC);
  /*
    «Прибыль» — только директору (reports.margin — financeQuery, как P&L);
    «ABC» — всем, кому открыты отчёты, но «по прибыли» внутри — директору.
    Прогноз плана во «Всех агентах» — тем, кто видит планы всех
    (salesTarget.forecast — managementQuery), то есть не мерчендайзеру.
  */
  const seesProfit = user?.role === "ceo";
  const seesForecast = seesNoOrder;
  /*
    «Карта» продаж — тому же кругу, что «Без заказа» (reports.salesMap —
    managementQuery): директору, офису, супервайзеру. Визиты с неё ставят
    директор и супервайзер — кнопку раздел прячет сам.
  */
  const seesMap = seesNoOrder;
  /*
    «Долги» — тому же кругу (shop.receivablesAging — managementQuery), то есть
    не мерчендайзеру. Журнал задолженности под ними уже: shop.debtJournal —
    supervisorQuery, директор и супервайзер. Оператору на его месте стояло «не
    загрузилось», и «Повторить» повторял отказ — в каталоге выгрузок карточка
    того же журнала от него спрятана давно.
  */
  const seesDebts = seesNoOrder;
  const seesDebtJournal = canSupervise(user?.role);
  const tab: TabKey = (urlTab === "noorder" && !seesNoOrder) || (urlTab === "profit" && !seesProfit) || (urlTab === "map" && !seesMap) || (urlTab === "debts" && !seesDebts) ? "overview" : urlTab;
  const ownPeriod = OWN_PERIOD.includes(tab);
  /*
    У каталога выгрузок тоже свой период — одно поле сверху на все файлы.
    Рядом с ним переключатель дней страницы, «Сводка» и «Печать» давали на
    одном экране два периода, и непонятно было, какой уйдёт в файл.
  */
  const pagePeriod = !ownPeriod && tab !== "all";
  /*
    Период страницы: «7 / 30 / 90 дней» до сегодня или свой, из календаря
    (custom). days — его длина: подписи «за N дней» и сравнение с прошлым
    промежутком той же длины считают от неё одинаково для обоих случаев.
    span — разница дат, как у пресетов: «30 дней» — это сегодня минус 30.
  */
  const [presetDays, setPresetDays] = useState(30);
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const phone = useIsMobile();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);

  const from = custom?.from ?? format(subDays(bizNow(), presetDays), "yyyy-MM-dd");
  const to = custom?.to ?? bizToday();
  const span = custom ? differenceInCalendarDays(parseDay(to), parseDay(from)) : presetDays;
  // Один день в календаре — «за 1 день», а не «за 0 дней».
  const days = Math.max(1, span);
  // Предыдущий промежуток той же длины, вплотную к выбранному: [from-days-1;
  // from-1]. Именно той же длины — сравнивать неделю с месяцем бессмысленно, а
  // «прошлый календарный месяц» на середине месяца сравнивал бы неполное с
  // полным.
  const prevTo = shiftDay(from, -1);
  const prevFrom = shiftDay(from, -(span + 1));

  /*
    У разделов «Обзора» и «Продаж» — свои календари (hooks/useSectionPeriod):
    раздел идёт за периодом страницы, пока в нём не выбрали свой. Один
    источник — один период: «Топ товаров» на «Обзоре» и на «Продажах» — тот
    же запрос и тот же календарь. Плитки сводки, «Агенты» и выгрузки за
    период — всегда за период страницы.
  */
  const visitsPeriod = useSectionPeriod(from, to);
  const shopsPeriod = useSectionPeriod(from, to);
  const productsPeriod = useSectionPeriod(from, to);
  const topAgentsPeriod = useSectionPeriod(from, to);
  const paymentsPeriod = useSectionPeriod(from, to);
  // Пока раздел пересчитывается, на экране остаются прежние числа, а не
  // «за период продаж не было».
  const keep = { placeholderData: keepPreviousData };

  const summaryQ = trpc.reports.getDashboardSummary.useQuery();
  const chartQ = trpc.reports.getVisitChart.useQuery(
    visitsPeriod.own ? { days, from: visitsPeriod.from, to: visitsPeriod.to }
      : custom ? { days, ...custom } : { days },
    keep,
  );
  const plansQ = trpc.reports.getPlanCompletion.useQuery();
  const byShopQ = trpc.analytics.salesByShop.useQuery({ dateFrom: shopsPeriod.from, dateTo: shopsPeriod.to }, keep);
  const topProdsQ = trpc.analytics.topProducts.useQuery({ dateFrom: productsPeriod.from, dateTo: productsPeriod.to }, keep);
  const agentsQ = trpc.analytics.agentPerformance.useQuery({ dateFrom: from, dateTo: to });
  // «Лучшие агенты» со своим периодом — отдельный запрос: таблица «Агенты» и
  // плитки сводки считаются от agentsQ за период страницы.
  const ownTopAgentsQ = trpc.analytics.agentPerformance.useQuery(
    { dateFrom: topAgentsPeriod.from, dateTo: topAgentsPeriod.to },
    { enabled: topAgentsPeriod.own, ...keep },
  );
  const prevAgentsQ = trpc.analytics.agentPerformance.useQuery({ dateFrom: prevFrom, dateTo: prevTo });
  // Долг — остаток на сейчас, периода у него нет: см. комментарий у самого
  // debtReport на сервере.
  const debtQ = trpc.analytics.debtReport.useQuery();

  const isCeo = user?.role === "ceo";

  // Carries gross profit and margin per payment method, so it is CEO-only on
  // the server. Asking for it as an operator would just produce a failed query
  // and an empty section; not asking is the same result without the noise.
  const byPaymentQ = trpc.analytics.pnlByPaymentMethod.useQuery(
    { from: paymentsPeriod.from, to: paymentsPeriod.to },
    { enabled: isCeo, ...keep },
  );
  /*
    Период блока — период страницы. Здесь стояли свои поля дат, заполненные
    из `from`/`to` один раз при открытии: «7 дней» над вкладкой меняло таблицу
    «Агенты», а блок под ней оставался за 30 — одному агенту на одном экране
    две суммы. И через полночь новый день попадал в таблицу, но не в блок.
  */
  const agentProductsQ = trpc.analytics.agentProductSales.useQuery(
    { dateFrom: from, dateTo: to },
    // Раздел «Агенты» разворачивает эту подробность у себя, поэтому запрос
    // просыпается вместе с ним, а не отдельной вкладкой.
    { enabled: tab === "agents" },
  );

  const summary = summaryQ.data;
  const byShop = byShopQ.data;
  const topProds = topProdsQ.data;
  const byPayment = byPaymentQ.data;

  const shopChartData = byShop?.map(s => ({
    name: (s.shopName ?? "—").slice(0, 14), revenue: Number(s.revenue), fullName: s.shopName ?? "—",
  }));

  // SalesTab keys each card off `method`; the column is `paymentMethod`, so the
  // rows went in unmapped and every card came out with a blank label.
  const paymentBreakdown = byPayment?.map(p => ({
    method: p.paymentMethod, revenue: p.revenue, orderCount: p.orderCount,
    // Маржа приходила вместе с выручкой и выбрасывалась по дороге, хотя
    // «где мы зарабатываем» — вопрос отдельный от «где больше денег».
    grossProfit: p.grossProfit, grossMarginPct: p.grossMarginPct,
  }));
  const topProductRows = topProds?.map(p => ({
    // Строка без товара — возврат без строк товара: сумма есть, разложить
    // её не по чему (services/agent-product-sales.ts).
    productName: p.productName ?? (p.productId == null ? t("Возврат без строк товара", "Mahsulotsiz qaytarish") : "—"),
    productCode: p.productCode ?? undefined,
    unit: p.unit, totalQty: Number(p.totalQty), returnedQty: Number(p.returnedQty),
    totalRevenue: Number(p.totalRevenue),
  }));

  const totals = totalsOf(agentsQ.data);
  const previousTotals = totalsOf(prevAgentsQ.data);

  const agentRows: AgentRow[] | undefined = useMemo(() => {
    if (!agentsQ.data) return undefined;
    const prevByAgent = new Map(
      (prevAgentsQ.data ?? []).map(a => [a.agentId, Number(a.totalRevenue)]),
    );
    return agentsQ.data.map(a => ({
      agentId: Number(a.agentId ?? 0),
      agentName: a.agentName,
      orders: Number(a.orderCount),
      revenue: Number(a.totalRevenue),
      avgOrderValue: Number(a.avgOrderValue),
      // undefined и 0 — разные вещи: агента могло не быть в прошлом периоде
      // вовсе, и тогда сравнивать не с чем, а не «упал до нуля».
      prevRevenue: prevAgentsQ.data ? (prevByAgent.get(a.agentId) ?? null) : null,
    }));
  }, [agentsQ.data, prevAgentsQ.data]);

  const debt = useMemo(() => {
    if (!debtQ.data) return undefined;
    const rows = debtQ.data.map(s => ({ name: s.shopName ?? "—", debt: Number(s.debt) }));
    return {
      total: rows.reduce((s, r) => s + r.debt, 0),
      shopCount: rows.length,
      // Сервер уже отдаёт по убыванию долга; копия перед сортировкой не нужна,
      // потому что порядок и так тот, что нужен списку.
      top: rows,
    };
  }, [debtQ.data]);

  // Пятёрки для «Обзора». Порядок задаётся здесь, а не во вкладке: сортировка —
  // про данные, вкладка занимается показом. Копия перед sort() не лишняя: он
  // правит массив на месте, а те же ряды уходят и в другие вкладки, где
  // порядок свой.
  const topProductsOverview = topProductRows?.slice().sort((a, b) => b.totalRevenue - a.totalRevenue);
  // Имя магазина берётся целиком, а не обрезанное до 14 знаков, как в
  // shopChartData: та обрезка нужна подписи под столбиком диаграммы, а в списке
  // строка укладывается сама, многоточием, и подсказка показывает полное.
  const topShopsOverview = byShop
    ?.map(s => ({ name: s.shopName ?? "—", revenue: Number(s.revenue) }))
    .sort((a, b) => b.revenue - a.revenue);
  const topAgentsOverview = topAgentsPeriod.own
    ? ownTopAgentsQ.data?.map(a => ({
        agentId: Number(a.agentId ?? 0), agentName: a.agentName,
        orders: Number(a.orderCount), revenue: Number(a.totalRevenue),
      })).sort((a, b) => b.revenue - a.revenue)
    : agentRows?.slice().sort((a, b) => b.revenue - a.revenue);

  /*
    Раздел — это вопрос, с которым открывают отчёты. Каталог выгрузок («забрать
    с собой») и «Агент × Товар» (подробность про агентов) равными вопросами не
    являются, поэтому вкладками не стоят. Подписи короткие намеренно: на
    планшете и компьютере лента помещается целиком.
  */
  const TABS = [
    { key: "overview" as const, ru: "Обзор", uz: "Umumiy", icon: <LayoutDashboard size={16} /> },
    { key: "sales" as const, ru: "Продажи", uz: "Sotuvlar", icon: <ShoppingCart size={16} /> },
    { key: "agents" as const, ru: "Агенты", uz: "Agentlar", icon: <Award size={16} /> },
    ...(seesDebts ? [{ key: "debts" as const, ru: "Долги", uz: "Qarzlar", icon: <Wallet size={16} /> }] : []),
    ...(seesNoOrder ? [{ key: "noorder" as const, ru: "Без заказа", uz: "Buyurtmasiz", icon: <CircleSlash size={16} /> }] : []),
    ...(seesProfit ? [{ key: "profit" as const, ru: "Прибыль", uz: "Foyda", icon: <TrendingUp size={16} /> }] : []),
    { key: "abc" as const, ru: "ABC", uz: "ABC", icon: <ChartBarStacked size={16} /> },
    ...(seesMap ? [{ key: "map" as const, ru: "Карта продаж", uz: "Savdo xaritasi", icon: <MapPinned size={16} /> }] : []),
  ];

  /*
    Выгрузка — того, что на экране: при выбранном агенте только его строки, и
    его имя в заголовке и имени файла — иначе файл со всеми агентами
    пересылался как «продажи Азиза». Пустой набор объясняет сам exportToExcel.
  */
  const handleExportAgentProducts = (agent: { id: number | null; name: string } | null) => exportToExcel(
    agentProductRows(agentProductsQ.data ?? [], agent, lang, t("Не назначен", "Tayinlanmagan")),
    `agent-products-${from}_${to}${agent ? `-agent-${agent.id ?? 0}` : ""}`,
    t("Агент-Товар", "Agent-Mahsulot"),
    `${t("Продажи по агентам и товарам", "Agent va mahsulot bo'yicha sotuvlar")}${agent ? `: ${agent.name}` : ""} (${rangeText(from, to)})`,
  );

  const snapshot = () => ({
    from, to, prevFrom, prevTo, days, totals, previous: previousTotals, debt, summary,
    byShop, topProducts: topProds, byPayment, agents: agentRows,
    notes: { shops: ownNote(shopsPeriod), products: ownNote(productsPeriod), payments: ownNote(paymentsPeriod) },
  });
  const snapshotTitle = () => `${t("Сводный отчёт", "Yig'ma hisobot")} — ${format(new Date(), "dd.MM.yyyy")}`;
  // Имя файла — как у файлов каталога: что это и за какой период.
  const handleExport = () => saveBook(snapshotSheets(snapshot()), custom ? `summary-${from}_${to}` : `summary-last${days}d-${bizToday()}`);
  const handleExportPDF = () => exportToPDF(snapshotTitle(), snapshotHtml(snapshot()));

  // На телефоне лента разделов уезжает вбок: выбранный раздел должен быть виден
  // и тогда, когда страницу открыли по ссылке на «Карту продаж».
  const strip = useChosenInView(tab, phone);

  // Сводка — единственный запрос, без которого страницы нет вовсе: остальные
  // разделы объясняют свой отказ сами и не уносят с собой соседей.
  if (summaryQ.isLoadingError) return <QueryErrorFallback onRetry={summaryQ.refetch} />;

  /*
    Каталог выгрузок — не раздел: разделы отвечают на вопрос здесь и сейчас,
    каталог отдаёт файл. Поэтому он стоит отдельно от ленты: на большом экране —
    справа от неё, на телефоне — рядом с выгрузкой открытого раздела.
  */
  const hub: PageAction = {
    icon: LayoutGrid, pressed: tab === "all", onClick: () => setTab(tab === "all" ? "overview" : "all"),
    label: tab === "all" ? t("Скрыть выгрузки", "Yuklamalarni yashirish") : t("Все выгрузки", "Barcha yuklamalar"),
    short: tab === "all" ? undefined : t("Выгрузки", "Yuklamalar"),
  };
  const files: PageAction[] = pagePeriod ? [
    // «Сводка», а не «Excel»: в каталоге шестнадцать кнопок с этим словом, и
    // каждая отдаёт один отчёт; эта — снимок страницы как есть.
    { icon: FileDown, label: t("Сводка", "Yig'ma"), onClick: () => void handleExport() },
    { icon: Printer, label: t("Печать", "Chop etish"), onClick: handleExportPDF,
      hint: t("Откроется окно печати. Чтобы получить файл, выберите принтер «Сохранить как PDF».", "Chop etish oynasi ochiladi. Fayl olish uchun «PDF sifatida saqlash» printerini tanlang.") },
  ] : [];

  return (
    <div className="page-stack stagger-children">
      <div className="report-top" data-own={!pagePeriod || undefined}>
        {/* Под именем — какой промежуток на экране: его и пересказывают, когда
            пересылают цифры. У разделов со своим периодом он стоит внутри. */}
        <PageHead quiet title={t("Отчёты", "Hisobotlar")} subtitle={pagePeriod ? rangeText(from, to) : undefined} />
        {pagePeriod && (
          <div className="report-period">
            <PeriodPicker days={custom ? 0 : presetDays} onChange={d => { setPresetDays(d); setCustom(null); }} t={t} />
            <DateRangePicker
              from={from}
              to={to}
              max={bizToday()}
              onChange={(f, tt) => setCustom({ from: f, to: tt })}
              active={custom !== null}
              compact={phone}
              aria-label={t("Период", "Davr")}
              testId="reports-range"
            />
          </div>
        )}
        <div className="tabs-strip" ref={strip}>
          <div role="tablist" className="range-pills">
            {TABS.map(tb => (
              <button key={tb.key} type="button" role="tab" aria-selected={tab === tb.key} onClick={() => setTab(tb.key)}
                className={"range-pill tap" + (tab === tb.key ? " active" : "")}>
                {tb.icon}
                {t(tb.ru, tb.uz)}
              </button>
            ))}
          </div>
        </div>
        {/* У раздела со своим периодом каталог на телефоне стоит внутри, рядом с его выгрузкой. */}
        <ActionBar actions={[...files, phone && !ownPeriod && hub]} />
        {!phone && <div className="report-hub"><ActionBar actions={[hub]} /></div>}
      </div>

      {/* Tab content */}
      {tab === "all" && (
        <ReportsHub role={user?.role} t={t} lang={lang} />
      )}

      {tab === "noorder" && <NoOrderVisitsTab hub={phone ? hub : undefined} />}
      {tab === "profit" && <ProfitTab hub={phone ? hub : undefined} />}
      {tab === "abc" && <AbcTab hub={phone ? hub : undefined} />}
      {tab === "map" && <SalesMapTab hub={phone ? hub : undefined} />}

      {tab === "overview" && (
        <OverviewTab
          summary={summary}
          summaryLoading={summaryQ.isLoading}
          chart={chartQ.data}
          plans={plansQ.data}
          topProducts={topProductsOverview}
          topShops={topShopsOverview}
          topAgents={topAgentsOverview}
          days={days}
          lang={lang}
          fmt={fmt}
          t={t}
          totals={totals}
          previous={previousTotals}
          debt={debt}
          errors={{
            summary: summaryQ.isError ? { onRetry: () => void summaryQ.refetch() } : undefined,
            totals: agentsQ.isError ? { onRetry: () => void agentsQ.refetch() } : undefined,
            chart: chartQ.isError ? { onRetry: () => void chartQ.refetch() } : undefined,
            plans: plansQ.isError ? { onRetry: () => void plansQ.refetch() } : undefined,
            products: topProdsQ.isError ? { onRetry: () => void topProdsQ.refetch() } : undefined,
            shops: byShopQ.isError ? { onRetry: () => void byShopQ.refetch() } : undefined,
            agents: (topAgentsPeriod.own ? ownTopAgentsQ.isError : agentsQ.isError)
              ? { onRetry: () => void (topAgentsPeriod.own ? ownTopAgentsQ : agentsQ).refetch() } : undefined,
            debt: debtQ.isError ? { onRetry: () => void debtQ.refetch() } : undefined,
          }}
          pickers={{
            chart: <SectionPeriodPicker period={visitsPeriod} compact={phone} testId="reports-visits-range" />,
            products: <SectionPeriodPicker period={productsPeriod} compact align="start" testId="reports-top-products-range" />,
            shops: <SectionPeriodPicker period={shopsPeriod} compact align="start" testId="reports-top-shops-range" />,
            agents: <SectionPeriodPicker period={topAgentsPeriod} compact align="start" testId="reports-top-agents-range" />,
          }}
        />
      )}

      {tab === "sales" && (
        <SalesTab
          shopChartData={shopChartData}
          byPayment={paymentBreakdown}
          topProds={topProductRows}
          // «Доля в выручке» — от выручки за период страницы; у своего периода
          // раздела этого итога нет, и колонка честно считает от показанных.
          periodRevenue={productsPeriod.own ? null : (totals?.revenue ?? null)}
          lang={lang}
          fmt={fmt}
          t={t}
          errors={{
            shops: byShopQ.isError ? () => void byShopQ.refetch() : undefined,
            products: topProdsQ.isError ? () => void topProdsQ.refetch() : undefined,
            payment: byPaymentQ.isError ? () => void byPaymentQ.refetch() : undefined,
          }}
          pickers={{
            shops: <SectionPeriodPicker period={shopsPeriod} compact={phone} testId="reports-shops-range" />,
            products: <SectionPeriodPicker period={productsPeriod} compact={phone} testId="reports-products-range" />,
            payment: <SectionPeriodPicker period={paymentsPeriod} compact={phone} testId="reports-payment-range" />,
          }}
        />
      )}

      {tab === "agents" && seesForecast && <PlanForecastCard />}

      {tab === "agents" && (
        <AgentsTab
          agents={agentRows}
          days={days}
          isLoading={agentsQ.isLoading}
          isError={agentsQ.isError}
          onRetry={() => void agentsQ.refetch()}
          fmt={fmt}
          t={t}
          onExport={() => void handleExport()}
          onExportPDF={handleExportPDF}
        />
      )}

      {/*
        «Что продаёт каждый агент» — подробность про агентов, а не отдельный
        раздел. Стоя пятой вкладкой, она делила один разговор надвое: сравнение
        агентов в одном месте, состав их продаж в другом, и переключаться между
        ними приходилось через всю ленту.
      */}
      {tab === "agents" && (
        <details open className="report-panel">
          <summary>{t("Что продаёт каждый агент", "Har bir agent nima sotadi")}<ChevronDown size={18} aria-hidden /></summary>
          <AgentProductsTab
            rows={agentProductsQ.data}
            isLoading={agentProductsQ.isLoading}
            isError={agentProductsQ.isError}
            onRetry={() => void agentProductsQ.refetch()}
            fmt={fmt}
            t={t}
            onExport={agent => void handleExportAgentProducts(agent)}
          />
        </details>
      )}

      {/*
        Где деньги зависли — четвёртый вопрос, которого на странице не было.
        Долг жил одной карточкой выгрузки в каталоге: увидеть его можно было,
        только скачав файл. Та же часть стоит и на странице магазинов —
        считать долг двумя способами эта система уже пробовала.
      */}
      {tab === "debts" && (
        <>
          <div className="report-panel"><DebtorsPanel t={t} lang={lang} limit={15} /></div>
          {/*
            Второй вопрос про тот же долг: КОГДА это случилось. Должники выше
            отвечают, сколько висит сейчас; почему долг вырос за месяц и когда
            точка платила в последний раз — из остатка не видно.
          */}
          {seesDebtJournal && <div className="report-panel"><DebtJournalPanel /></div>}
        </>
      )}
    </div>
  );
}
