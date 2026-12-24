import { CheckCircle2, ClipboardList, Clock, FileDown, LayoutGrid, Plus, Printer, RefreshCw, ShoppingCart, Sparkle, Table as TableIcon, Truck, Users, Wallet, XCircle, type LucideIcon } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import type { useOrderColumns } from "@/hooks/useOrderColumns";
import type { OrdersExport } from "@/hooks/useOrdersExport";
import type { OrdersViewState } from "@/hooks/useOrdersView";
import { compactNumber } from "@/lib/compact-number";
import { errorText } from "@/lib/error-text";
import { shownMoney } from "@/lib/orders-query";
import { notify } from "@/lib/toast";
import { ActionBar, type PageAction } from "@/components/ActionBar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PageHead } from "@/components/PageHead";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SearchInput } from "@/components/SearchInput";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ColumnSettings } from "./ColumnSettings";
import { OrderFilterChips } from "./OrderFilterChips";
import type { AgentSummaryRow } from "./OrderAgentGroups";

type Stats = inferRouterOutputs<AppRouter>["order"]["stats"];

/*
  Сводка — одной строкой, а не семью плитками.

  Оператор открывает этот экран сто раз в день ради строк таблицы, а плитки
  занимали первый экран (на 1366px — два ряда), и таблица начиналась за
  прокруткой. Числа остались, но стали фильтрами: клик по «Новые» показывает
  новые. «Ожидает» — заказы, которые ждут решения офиса; раньше их не было ни
  в плитках, ни в чипах, и оператор о них не знал, пока агент не звонил.

  queue — очередь: считается без периода по умолчанию (lib/orders-query).
  urgent — кто-то ждёт прямо сейчас: ненулевое число жёлтое.
*/
const CHIPS: ReadonlyArray<{
  key: string; count: Exclude<keyof Stats, "sumByStatus" | "awaitingMoneySum" | "totalRevenue">;
  queue?: boolean; urgent?: boolean; ru: string; uz: string; icon: LucideIcon;
}> = [
  { key: "", count: "total", ru: "Всего", uz: "Jami", icon: ShoppingCart },
  { key: "pending", count: "pendingCount", queue: true, urgent: true, ru: "Ожидает", uz: "Kutishda", icon: Clock },
  { key: "new", count: "newCount", queue: true, ru: "Новые", uz: "Yangi", icon: Sparkle },
  { key: "processing", count: "processingCount", queue: true, ru: "В обработке", uz: "Jarayonda", icon: RefreshCw },
  { key: "shipped", count: "shippedCount", queue: true, ru: "Отгружены", uz: "Yuklandi", icon: Truck },
  { key: "delivered", count: "deliveredCount", ru: "Доставлены", uz: "Yetkazildi", icon: CheckCircle2 },
  { key: "money", count: "awaitingMoneyCount", queue: true, urgent: true, ru: "Ждут расчёта", uz: "Hisob-kitob kutmoqda", icon: Wallet },
  { key: "cancelled", count: "cancelledCount", ru: "Отменены", uz: "Bekor", icon: XCircle },
];

/**
 * Верх «Заказов»: раздел, счётчики-фильтры, поиск, отбор, вид и выгрузки.
 *
 * На телефоне имя раздела уже стоит в шапке приложения — второй раз не
 * пишем, сразу поиск; отбор и выгрузки лежат в «Фильтрах».
 */
export function OrdersToolbar({ v, out, cols, viewMode, total, report, queue, totalsFailed, phone, tablet, stacked, isOperatorOrCeo, agentRows, couriers = [], onNew, onLists }: {
  v: OrdersViewState; out: OrdersExport; cols: ReturnType<typeof useOrderColumns>;
  viewMode: OrdersViewState["viewMode"];
  /** Сколько строк отобрано; пусто — ещё не пришло. */
  total: number | undefined;
  report: Stats | undefined; queue: Stats | undefined;
  /** Сводка не пришла: вместо чисел — прочерки, а не нули. */
  totalsFailed: boolean;
  phone: boolean; tablet: boolean; stacked: boolean; isOperatorOrCeo: boolean;
  agentRows: AgentSummaryRow[]; couriers?: Array<{ id: number; name: string }>;
  onNew: () => void; onLists: () => void;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const utils = trpc.useUtils();
  const { data: savedFilters } = trpc.order.listFilters.useQuery();
  const saveFilter = trpc.order.saveFilter.useMutation({
    onSuccess: () => { void utils.order.listFilters.invalidate(); notify.success(t("Фильтр сохранён", "Filter saqlandi")); },
    onError: e => notify.error(errorText(e)),
  });
  const deleteFilter = trpc.order.deleteFilter.useMutation({
    onSuccess: () => void utils.order.listFilters.invalidate(),
    onError: e => notify.error(errorText(e)),
  });

  const list = v.q.list;
  const narrow = phone || tablet;
  const pickedDates = !!(v.dateFrom || v.dateTo);

  // ── Сколько и на какую сумму: один набор заказов — тот, что в таблице ──
  const money = shownMoney(v.view, report, queue, total);
  const when = list.dateFrom || list.dateTo ? t("за период", "davr uchun") : v.status === "money" ? t("ждут расчёта", "hisob-kitob kutmoqda") : t("в работе", "ishda");
  // Отменённых и удалённых в сумме нет; говорим об этом, когда они среди показанных.
  const skips = !money || money.cancelled + money.deleted === 0 ? null
    : money.deleted === 0 ? t("без отменённых", "bekor qilinganlarsiz")
    : money.cancelled === 0 ? t("без удалённых", "o'chirilganlarsiz")
    : t("без отменённых и удалённых", "bekor qilingan va o'chirilganlarsiz");

  const chips = CHIPS.map(c => {
    const n = (c.queue ? queue : report)?.[c.count];
    const on = v.status === c.key;
    const Icon = c.icon;
    return (
      <button key={c.key || "all"} type="button" className="status-chip" data-tone={c.urgent && n ? "warning" : undefined} aria-pressed={on} onClick={() => v.setStatus(on ? "" : c.key)}>
        <Icon size={15} aria-hidden />
        {/* Не пришло — не ноль: «Ждут расчёта 0» прочитали бы как «всё сдано». */}
        <b className="font-data">{n === undefined ? (totalsFailed ? "—" : "…") : n.toLocaleString("ru-RU")}</b>
        <span>{t(c.ru, c.uz)}</span>
      </button>
    );
  });

  const sectionSwitch = (
    <div className="seg" role="group" aria-label={t("Раздел", "Bo'lim")}>
      {([["active", t("Активные", "Faol")], ["archive", t("Архив", "Arxiv")]] as const).map(([key, label]) => (
        <button key={key} type="button" aria-pressed={v.section === key} onClick={() => v.switchSection(key)}>{label}</button>
      ))}
    </div>
  );

  const search = (
    <SearchInput
      key={v.searchFieldKey}
      // Начало подсказки прежнее: по нему поле находит съёмка справки (scripts/screenshots.mjs).
      placeholder={narrow ? t("Поиск заказов", "Buyurtma qidirish")
        : stacked ? t("Поиск заказов: номер, магазин, тел.", "Buyurtma qidirish: raqam, do'kon, tel.")
        : t("Поиск заказов: номер, магазин, телефон…", "Buyurtma qidirish: raqam, do'kon, telefon…")}
      initialValue={v.search}
      onSearch={v.setSearch}
      style={{ flex: "1 1 150px", minWidth: 0 }}
      inputClassName="tool-search"
      inputStyle={{}}
      iconSize={17}
    />
  );

  /** Агент и курьер: на компьютере — в строке, на планшете и телефоне — внутри «Фильтров». */
  const people = (width: string) => isOperatorOrCeo && (
    <>
      <PremiumSelect
        multiple
        value={v.agents}
        onChange={v.setAgents}
        aria-label={t("Агент", "Agent")}
        placeholder={t("Все агенты", "Barcha agentlar")}
        summarize={n => t(`Агентов: ${n}`, `Agentlar: ${n}`)}
        options={[
          { value: "", label: t("Все агенты", "Barcha agentlar") },
          // Из той же сводки, что вид «По агентам»: в ней все, кто привёз заказ, —
          // и уволенный, и руководитель, оформивший его сам. Выбранный остаётся в
          // списке и без заказов, иначе отбор стоял бы, а снять его было бы нечем.
          ...agentRows.filter(a => a.orderCount > 0 || v.agents.includes(String(a.agentId)))
            .map(a => ({ value: String(a.agentId), label: `${a.agentName.trim()} (${a.orderCount})` })),
        ]}
        width={width} />
      <PremiumSelect
        value={v.courier}
        onChange={v.setCourier}
        aria-label={t("Курьер", "Kuryer")}
        options={[
          { value: "", label: t("Все курьеры", "Barcha kuryerlar") },
          ...couriers.map(c => ({ value: String(c.id), label: c.name })),
          // Пришли по ссылке с курьером, которого нет в списке (уволен, сотый) — фильтр виден, а не пуст.
          ...(v.courier && !couriers.some(c => String(c.id) === v.courier) ? [{ value: v.courier, label: t(`Курьер №${v.courier}`, `Kuryer №${v.courier}`) }] : []),
        ]}
        width={width} />
    </>
  );

  const dates = (align?: "start") => (
    <DateRangePicker
      from={v.q.shown.dateFrom}
      to={v.q.shown.dateTo}
      onChange={v.pickDates}
      onClear={() => v.pickDates("", "")}
      placeholder={t("Все даты", "Barcha sanalar")}
      active={pickedDates}
      align={align}
      aria-label={t("Период", "Davr")}
      testId="orders-range"
    />
  );

  // Собирается один файл — остальные кнопки ждут: второе нажатие ушло бы в никуда.
  const papers: PageAction[] = [
    { icon: FileDown, label: "Excel", onClick: () => void out.excel(), busy: out.busy === "excel", disabled: out.busy !== null, iconOnly: tablet },
    { icon: Printer, label: "PDF", onClick: () => void out.pdf(), busy: out.busy === "pdf", disabled: out.busy !== null, iconOnly: tablet },
  ];
  // Незакрытый лист держит свои заказы: без этой кнопки закрыть его было неоткуда.
  // Листы ведут оператор и руководитель — остальным сервер отвечает отказом.
  if (isOperatorOrCeo) papers.push({ icon: ClipboardList, label: t("Погрузочные листы", "Yuklash varaqalari"), onClick: onLists, iconOnly: tablet });

  const { datePreset, status: chipStatus, paymentMethod } = v.chips;
  const filters = (
    <FiltersPanel
      phone={phone}
      count={[datePreset, chipStatus, paymentMethod, narrow && v.agents.length, narrow && v.courier, phone && pickedDates].filter(Boolean).length}
      label={t("Фильтры", "Filtrlar")}
      title={t("Фильтры", "Filtrlar")}
      testId="orders-filters"
      done={total === undefined ? t("Показать", "Ko'rsatish") : t(`Показать: ${total}`, `Ko'rsatish: ${total}`)}
      resetLabel={t("Сбросить", "Tozalash")}
      onReset={() => {
        v.setChips({});
        if (narrow) { v.setAgents([]); v.setCourier(""); }
        if (phone) v.pickDates("", "");
      }}
    >
      <OrderFilterChips
        dates={phone && dates("start")}
        filters={v.chips}
        onChange={v.setChips}
        savedFilters={savedFilters?.map(f => ({ id: f.id, name: f.name, filterConfig: f.filterConfig }))}
        onSave={(name, config) => saveFilter.mutate({ name, config: config as Record<string, unknown> })}
        onDelete={id => deleteFilter.mutate({ id })}
        onLoad={v.setChips}
      />
      {narrow && isOperatorOrCeo && <FilterGroup label={t("Агент и курьер", "Agent va kuryer")}>{people("100%")}</FilterGroup>}
      {phone && (
        <FilterGroup label={isOperatorOrCeo ? t("Выгрузка и листы", "Yuklab olish va varaqalar") : t("Выгрузка", "Yuklab olish")}>
          {papers.map(({ icon: Icon, label, onClick, disabled }) => (
            <button key={label} type="button" className="tool-btn tool-btn-wide" onClick={onClick} disabled={disabled}><Icon size={16} aria-hidden />{label}</button>
          ))}
        </FilterGroup>
      )}
    </FiltersPanel>
  );

  if (phone) return (
    <div className="orders-phone">
      <div>
        {search}
        {filters}
        <button type="button" className="neo-btn-primary tool-btn-cta" onClick={onNew} aria-label={t("Новый заказ", "Yangi buyurtma")}><Plus size={21} /></button>
      </div>
      <div className="status-strip status-strip-scroll">{chips}</div>
      <div>
        {sectionSwitch}
        {total !== undefined && (
          <p>
            <span>{total.toLocaleString("ru-RU")} {when}</span>
            {money && <b className="font-data">{compactNumber(money.sum, lang)}</b>}
            {skips && <small>{skips}</small>}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <>
      <PageHead
        title={t("Заказы", "Buyurtmalar")}
        badge={sectionSwitch}
        subtitle={total === undefined ? "\u00a0" : (
          <>
            {total.toLocaleString("ru-RU")} {when}
            {money && <> · {t("на сумму", "summasi")} <b className="cell-main font-data">{fmt(money.sum)}</b></>}
            {skips && <> {skips}</>}
          </>
        )}
        actions={<ActionBar actions={[...papers, { icon: Plus, label: t("Новый заказ", "Yangi buyurtma"), onClick: onNew, primary: true }]} />}
      />

      <div className="status-strip">{chips}</div>

      {/* Поиск, отбор и вид — одной строкой. */}
      <div className="tool-row">
        {search}
        {dates()}
        {!tablet && people("158px")}
        {filters}
        {/* Столбцы есть только у таблицы: у доски и у групп настраивать нечего. */}
        {viewMode === "table" && (
          <ColumnSettings
            all={cols.all}
            hidden={cols.layout.hidden}
            onToggle={cols.toggle}
            onMove={cols.move}
            onReset={cols.reset}
            isCustomised={cols.isCustomised}
            t={t}
            lang={lang}
          />
        )}
        <Tabs value={viewMode} onValueChange={next => v.setViewMode(next as typeof viewMode)}>
          <TabsList className="view-tabs">
            <TabsTrigger value="table" title={t("Таблица", "Jadval")} aria-label={t("Таблица", "Jadval")}><TableIcon size={17} /></TabsTrigger>
            <TabsTrigger value="kanban" title={t("Доска", "Doska")} aria-label={t("Доска", "Doska")}><LayoutGrid size={17} /></TabsTrigger>
            {isOperatorOrCeo && (
              <TabsTrigger value="agents" title={t("По агентам", "Agentlar bo'yicha")} aria-label={t("По агентам", "Agentlar bo'yicha")}><Users size={17} /></TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      </div>
    </>
  );
}
