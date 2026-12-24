import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useCan } from "@/hooks/useCan";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/providers/trpc";
import { useWarehouse } from "@/providers/WarehouseContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTranslate } from "@/i18n";
import {
  AlertTriangle, FileDown, Boxes, Banknote, Clock,
  ShoppingCart, Layers, TrendingUp, Columns3, ArrowLeftRight, ClipboardCheck, BarChart3, CalendarClock, Truck, Star,
} from "lucide-react";
import { exportToExcel, formatWarehouseForExport, formatStockValuationForExport, formatDeadStockForExport, formatReorderForExport } from "@/lib/excel";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { useConfirm } from "@/components/ConfirmDialog";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { PageHead } from "@/components/PageHead";
import { KpiCard } from "@/components/reports/ReportKpiCards";
import { AdjustModal } from "@/components/warehouse";
import { StockTab } from "@/components/warehouse/StockTab";
import { ReorderTab } from "@/components/warehouse/ReorderTab";
import { DeadStockTab } from "@/components/warehouse/DeadStockTab";
import { StockTransfers } from "@/components/warehouse/StockTransfers";
import { VansTab } from "@/components/van/VansTab";
import { WarehouseCompare } from "@/components/warehouse/WarehouseCompare";
import { StockCounts } from "@/components/warehouse/StockCounts";
import { DemandForecast } from "@/components/warehouse/DemandForecast";
import { ExpiringBatches } from "@/components/warehouse/ExpiringBatches";
import { EVERYTHING, STOCK_LIMIT, useStockFilter, type StockFilter, type StockRow, type StockSummary } from "@/components/warehouse/stock-rows";
import WarehouseReports from "@/pages/WarehouseReports";

type Tab = "stock" | "reorder" | "expiry" | "deadstock" | "forecast" | "reports" | "compare" | "transfers" | "counts" | "vans";

/** Разделы, на которые действует выбор склада. У остальных он свой или не нужен вовсе. */
const PER_WAREHOUSE: readonly Tab[] = ["stock", "reorder", "deadstock"];

/*
  Страница собрана по той же схеме, что «Заказы» и «Отчёты»: заголовок с
  действиями справа → четыре плитки одной формы → лента разделов → сам раздел.

  Плитки «Ниже порога» и «Без продаж» — вход в соответствующий раздел, а не
  просто число: поэтому нет ни полосы «ниже порога» над таблицей, ни окна «мало
  стока» — в «Дозаказе» тот же список, только с советом, сколько заказать.
*/
export default function Warehouse() {
  const { fmt } = useCurrency();
  const isMobile = useIsMobile();
  const t = useTranslate();
  const { confirm, dialog } = useConfirm();
  /*
    Склад — с этой страницы, а не из бокового меню. При одном складе выбора не
    видно вовсе; при нескольких — фишки под заголовком, и они же управляют
    показателями, списком и правкой остатка.
  */
  const { selectedId: warehouseId, setSelectedId, warehouses, multi, isLoading: warehousesLoading } = useWarehouse();
  const vanQ = trpc.van.status.useQuery();
  const vanOn = vanQ.data?.enabled === true;
  /*
    Ручная правка остатков и удаление товара — то, что арендатор чаще всего
    закрывает оператору: списать «на бумаге» лишний мешок можно одним нажатием.
  */
  const can = useCan();
  const canAdjust = can("warehouse.adjust");
  const canDeleteProduct = can("products.manage");

  const [adjusting, setAdjusting] = useState<StockRow | null>(null);
  const [deadStockDays, setDeadStockDays] = useState(30);

  /*
    Каталог длиннее, чем приходит за раз, ищет сервер; обычный — сама страница:
    список и так у неё целиком. Свод считает склад целиком, поиск на него не
    влияет — по нему и видно, какой это случай.
  */
  const [huge, setHuge] = useState(false);
  // Отбор держит страница, а не раздел: вернулись в «Остатки» — он на месте, и Excel выгружает то, что видно.
  const [filter, setFilter] = useState(EVERYTHING);
  const change = useCallback((patch: Partial<StockFilter>) => setFilter(f => ({ ...f, ...patch })), []);
  const stockQ = trpc.warehouseMulti.getStock.useQuery({ warehouseId: warehouseId ?? undefined, search: (huge && filter.search) || undefined, pageSize: STOCK_LIMIT }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого смена
    // склада роняла страницу в заглушку — выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });
  const stockAll = stockQ.data?.data as StockRow[] | undefined;
  const summary = stockQ.data?.summary as StockSummary | undefined;
  const tooLong = Number(summary?.totalSKUs ?? 0) > STOCK_LIMIT;
  if (summary && huge !== tooLong) setHuge(tooLong);
  const { categories, rows: stock } = useStockFilter(stockAll, filter, huge);

  // Показатели — по выбранному складу, как и список: иначе «стоимость склада»
  // складывала все склады, а «остатки» показывали один.
  const whArg = multi ? { warehouseId: warehouseId ?? undefined } : {};
  const valuationQ = trpc.warehouse.valuation.useQuery(whArg);
  const reorderQ = trpc.warehouse.reorderSuggestions.useQuery(whArg);
  const deadQ = trpc.warehouse.deadStock.useQuery({ days: deadStockDays, ...whArg });
  const reorder = useMemo(() => reorderQ.data ?? [], [reorderQ.data]);
  const dead = useMemo(() => deadQ.data ?? [], [deadQ.data]);
  // Перемещения «в пути» — счётчик на вкладке.
  const pendingTransfers = trpc.warehouseMulti.listTransfers.useQuery({ status: "pending", limit: 100 }, { enabled: multi }).data?.length ?? 0;
  // «Сроки» — список дел: счётчик — партии, с которыми надо что-то сделать
  // (не успеют до срока и просроченные). Тот же ключ, что у самого раздела.
  const expiry = trpc.warehouseReports.expiringSummary.useQuery({ withinDays: 30 }).data;
  const expiryCount = (expiry?.riskCount ?? 0) + (expiry?.expiredCount ?? 0);

  const utils = trpc.useUtils();
  // Вместе с остатком меняются «Стоимость», «Ниже порога», «Дозаказ» и «Без продаж».
  const refresh = () => { void utils.warehouseMulti.getStock.invalidate(); void utils.warehouse.invalidate(); };
  const deleteMutation = trpc.product.delete.useMutation({
    onSuccess: () => {
      refresh();
      notify.success(t("Товар удалён", "Mahsulot o'chirildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });
  /**
   * Удаление товара — с подтверждением: корзина стоит вплотную к
   * «Скорректировать», а отмены нет. Название в вопросе — единственное, по
   * чему видно, что рука попала не в ту строку.
   */
  const handleDelete = useCallback(async ({ productId, productName }: StockRow) => {
    const ok = await confirm({
      title: t("Удалить товар?", "Mahsulotni o'chirish?"),
      message: productName
        ? t(`«${productName}» исчезнет из каталога и остатков. Это нельзя отменить.`,
             `«${productName}» katalog va qoldiqlardan yo'qoladi. Buni qaytarib bo'lmaydi.`)
        : t("Товар исчезнет из каталога и остатков. Это нельзя отменить.",
             "Mahsulot katalog va qoldiqlardan yo'qoladi. Buni qaytarib bo'lmaydi."),
      danger: true,
      confirmText: t("Удалить", "O'chirish"),
    });
    if (ok) deleteMutation.mutate({ id: productId });
  }, [confirm, deleteMutation, t]);

  const adjustMutation = trpc.warehouse.adjustStock.useMutation({
    onSuccess: () => {
      refresh();
      setAdjusting(null);
      notify.success(t("Остаток обновлён", "Qoldiq yangilandi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  /*
    Строки остатков для товаров, у которых их нет. Товар получает строку при
    создании, так что это починка старых каталогов, а не ежедневное действие —
    ей место в пустом списке и в подвале таблицы, а не среди главных кнопок.
  */
  const backfillMutation = trpc.warehouse.backfillStock.useMutation({
    onSuccess: ({ created }) => {
      utils.warehouseMulti.getStock.invalidate();
      notify.success(created > 0
        ? t(`Заведено строк остатков: ${created}`, `${created} ta qoldiq satri yaratildi`)
        : t("У всех товаров строки остатков уже есть", "Barcha mahsulotlarda qoldiq satri bor"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const lowCount = Number(summary?.lowStockCount ?? 0);
  const deadValue = dead.reduce((acc, r) => acc + Number(r.value ?? 0), 0);
  const costValue = Number(valuationQ.data?.totalCostValue ?? 0);
  const totalKg = Number(summary?.totalWeight ?? 0).toLocaleString("ru-RU", { maximumFractionDigits: 0 });
  // Пока числа нет, плитка так и говорит. «Всё продаётся» и «0 сум» во время загрузки — неправда.
  const pending = (q: { isLoadingError: boolean }) => q.isLoadingError ? t("не загрузилось", "yuklanmadi") : t("считаем…", "hisoblanmoqda…");

  /*
    Лента разделов — тот же .range-pills, что на «Отчётах» и главной. Счётчик
    стоит только там, где число зовёт что-то сделать: ниже порога, сроки, без
    продаж, в пути. У «Прогноза» и «Инвентаризации» счётчика нет — это не
    список дел.
  */
  const tabs = useMemo(() => [
    { key: "stock" as const, label: t("Остатки", "Qoldiqlar"), icon: <Layers size={15} />, count: 0, warn: false },
    // «Дозаказ» отвечает «что УЖЕ ниже порога» — состояние на сегодня.
    { key: "reorder" as const, label: t("Дозаказ", "Qayta buyurtma"), icon: <ShoppingCart size={15} />, count: reorder.length, warn: true },
    // «Сроки» — что не успеет продаться до срока и что с этим делать.
    { key: "expiry" as const, label: t("Сроки", "Muddatlar"), icon: <CalendarClock size={15} />, count: expiryCount, warn: true },
    { key: "deadstock" as const, label: t("Мёртвый сток", "O'lik stok"), icon: <Clock size={15} />, count: dead.length, warn: false },
    // «Прогноз» — другой вопрос: КОГДА кончится и сколько заказать с учётом доставки.
    { key: "forecast" as const, label: t("Прогноз", "Prognoz"), icon: <TrendingUp size={15} />, count: 0, warn: false },
    // «Отчёты» — бывшая страница «Отчёты склада»: категории, движение, оборачиваемость.
    { key: "reports" as const, label: t("Отчёты", "Hisobotlar"), icon: <BarChart3 size={15} />, count: 0, warn: false },
    // Сравнение и перемещения — только когда складов больше одного: одному
    // складу не с чем сравниваться и некуда перемещать.
    ...(multi ? [
      { key: "compare" as const, label: t("Сравнение", "Taqqoslash"), icon: <Columns3 size={15} />, count: 0, warn: false },
      { key: "transfers" as const, label: t("Перемещения", "Ko'chirishlar"), icon: <ArrowLeftRight size={15} />, count: pendingTransfers, warn: false },
    ] : []),
    // Инвентаризация — документ: снимок, счёт (в т. ч. сканером), применение разом.
    ...(canAdjust ? [{ key: "counts" as const, label: t("Инвентаризация", "Inventarizatsiya"), icon: <ClipboardCheck size={15} />, count: 0, warn: false }] : []),
    // Машины ван-селлинга — только когда он включён в настройках.
    ...(vanOn ? [{ key: "vans" as const, label: t("Машины", "Mashinalar"), icon: <Truck size={15} />, count: 0, warn: false }] : []),
  ], [dead.length, reorder.length, expiryCount, pendingTransfers, multi, canAdjust, t, vanOn]);

  /*
    Раздел живёт в адресе: /warehouse?tab=counts. Он хранился в состоянии, и
    после обновления страницы человек с пересчёта оказывался в «Остатках», а
    ссылку на раздел нельзя было послать. Записи в истории переключение не
    заводит: «Назад» уводит со склада, а не листает вкладки.
  */
  const [searchParams, setSearchParams] = useSearchParams();
  const want = searchParams.get("tab");
  // Раздел, которого у этого человека нет, — «Остатки». Но «Машины» и второй
  // склад узнаются из ответа сервера: до него не прыгаем.
  const undecided = (want === "vans" && vanQ.isLoading) || ((want === "compare" || want === "transfers") && warehousesLoading);
  const activeTab: Tab = undecided || tabs.some(tab => tab.key === want) ? want as Tab : "stock";
  const openTab = useCallback((tab: Tab) => setSearchParams(tab === "stock" ? {} : { tab }, { replace: true }), [setSearchParams]);

  // Лента вкладок на телефоне прокручивается: выбранная должна быть на виду, а не за краем.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => { tabsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ inline: "center", block: "nearest" }); }, [activeTab]);

  if (stockQ.isLoadingError) return <QueryErrorFallback onRetry={stockQ.refetch} />;

  // Имена листов — по-русски всегда: это бумага, а не экран.
  const file = (label: string, icon: React.ReactNode, run: () => Promise<unknown>) => (
    <button type="button" className={isMobile ? "row-btn" : "neo-btn page-action tap"} onClick={() => { void run(); }}>{icon} {label}</button>
  );
  const excel =
    activeTab === "stock" ? (
      <>
        {file("Excel", <FileDown size={15} />, () => exportToExcel(formatWarehouseForExport(stock ?? []), "warehouse-stock", "Склад", t("Остатки склада", "Ombor qoldiqlari")))}
        {/* Оценка — с себестоимостью; строки без неё приходят у ролей, которым закупочную цену не показывают. */}
        {stock?.some(r => r.costPrice !== undefined) && file(t("Оценка", "Qiymat"), <Banknote size={15} />,
          () => exportToExcel(formatStockValuationForExport(stock ?? []), "stock-valuation", "Оценка склада", t("Оценка стоимости склада", "Ombor qiymati")))}
      </>
    ) : activeTab === "deadstock" ? (
      file("Excel", <FileDown size={15} />, () => exportToExcel(formatDeadStockForExport(dead), "dead-stock", "Мёртвый сток", t("Мёртвый сток — товары без продаж", "O'lik stok — sotilmasdan mahsulotlar")))
    ) : activeTab === "reorder" ? (
      file("Excel", <FileDown size={15} />, () => exportToExcel(formatReorderForExport(reorder), "reorder-suggestions", "Дозаказ", t("Рекомендации по дозаказу", "Qayta buyurtma tavsiyalari")))
    ) : null;

  const here = multi ? warehouses.find(w => w.id === warehouseId)?.name : undefined;

  return (
    <div className="page-stack">
      {dialog}
      {adjusting && (
        <AdjustModal
          productId={adjusting.productId}
          productName={adjusting.productName ?? ""}
          currentStock={Number(adjusting.currentStock ?? 0)}
          free={Number(adjusting.available ?? 0)}
          unit={adjusting.unit ?? "pcs"}
          unitWeight={Number(adjusting.unitWeight ?? 0)}
          warehouseId={warehouseId ?? undefined}
          onSave={d => adjustMutation.mutate(d as Parameters<typeof adjustMutation.mutate>[0])}
          onClose={() => setAdjusting(null)}
          isPending={adjustMutation.isPending}
        />
      )}

      {/* Справа — только выгрузки текущего раздела; документы (инвентаризация, перемещение)
          заводятся в своих разделах, где видно, что уже есть. */}
      <PageHead quiet title={t("Склад", "Ombor")} subtitle={t("Остатки, дозаказ и движение товара", "Qoldiqlar, qayta buyurtma va tovar harakati")}
        actions={!isMobile && excel && <div className="page-actions">{excel}</div>} />

      {multi && PER_WAREHOUSE.includes(activeTab) && (
        <div className="status-strip status-strip-scroll" role="tablist" aria-label={t("Склад", "Ombor")} data-testid="warehouse-chips">
          {warehouses.map(w => (
            <button key={w.id} type="button" role="tab" aria-selected={w.id === warehouseId} onClick={() => setSelectedId(w.id)} className="status-chip">
              {w.name}
              {w.isDefault && <Star size={13} fill="currentColor" aria-label={t("основной", "asosiy")} />}
            </button>
          ))}
        </div>
      )}

      {/* Четыре плитки одной формы, две из них — вход в раздел. На телефоне — одной лентой:
          сеткой 2×2 они занимали весь первый экран, и до товаров надо было листать. */}
      <div className="kpi-strip">
        <KpiCard
          tone="blue"
          label={t("ПОЗИЦИЙ", "POZITSIYALAR")}
          value={summary ? String(summary.totalSKUs) : "—"}
          icon={<Boxes size={18} />}
          // Складов несколько — плитка говорит, о каком речь: фишки видны не на всех вкладках.
          note={summary ? (here ? `${totalKg} ${t("кг", "kg")} · ${here}` : `${totalKg} ${t("кг на складе", "kg omborda")}`) : pending(stockQ)}
        />
        <KpiCard
          tone="green"
          label={t("СТОИМОСТЬ ОСТАТКОВ", "QOLDIQ QIYMATI")}
          value={valuationQ.data ? fmt(costValue, true) : "—"}
          icon={<Banknote size={18} />}
          note={valuationQ.data ? `${t("по себестоимости", "tannarx bo'yicha")} · ${fmt(costValue.toFixed(0))}` : pending(valuationQ)}
        />
        <KpiCard
          tone={lowCount > 0 ? "red" : "green"}
          label={t("НИЖЕ ПОРОГА", "CHEGARADAN PAST")}
          value={summary ? String(lowCount) : "—"}
          icon={<AlertTriangle size={18} />}
          note={!summary ? pending(stockQ) : lowCount > 0 ? t("к списку дозаказа\u00a0→", "qayta buyurtma ro'yxatiga\u00a0→") : t("все товары выше порога", "barcha mahsulotlar chegaradan yuqori")}
          onClick={lowCount > 0 ? () => openTab("reorder") : undefined}
        />
        <KpiCard
          tone={dead.length > 0 ? "amber" : "green"}
          label={`${t("БЕЗ ПРОДАЖ", "SOTUVSIZ")} · ${deadStockDays} ${t("ДН", "KUN")}`}
          value={deadQ.data ? String(dead.length) : "—"}
          icon={<Clock size={18} />}
          note={!deadQ.data ? pending(deadQ) : dead.length > 0 ? `${fmt(deadValue, true)} · ${t("к\u00a0списку\u00a0→", "ro'yxatga\u00a0→")}` : t("всё продаётся", "hammasi sotilmoqda")}
          onClick={dead.length > 0 ? () => openTab("deadstock") : undefined}
        />
      </div>

      <div className="tabs-strip">
        <div role="tablist" className="range-pills" ref={tabsRef}>
          {tabs.map(tab => (
            <button key={tab.key} type="button" role="tab" aria-selected={activeTab === tab.key} onClick={() => openTab(tab.key)}
              className={"range-pill tap flex items-center gap-2" + (activeTab === tab.key ? " active" : "")}>
              {tab.icon}
              {tab.label}
              {tab.count > 0 && <b className="pill-count" data-warn={tab.warn || undefined}>{tab.count}</b>}
            </button>
          ))}
        </div>
      </div>

      {activeTab === "stock" && (
        <StockTab
          all={stockAll} rows={stock} loading={stockQ.isLoading} stale={stockQ.isPlaceholderData} lowCount={lowCount}
          filter={filter} onFilter={change} categories={categories} resetKey={String(warehouseId ?? "")}
          onAdjust={canAdjust ? setAdjusting : undefined} onDelete={canDeleteProduct ? handleDelete : undefined} deleting={deleteMutation.isPending}
          repair={canAdjust ? { run: () => backfillMutation.mutate(), busy: backfillMutation.isPending } : undefined}
          excel={excel}
        />
      )}

      {activeTab === "reorder" && <ReorderTab q={reorderQ} items={reorder} excel={excel} />}

      {activeTab === "deadstock" && <DeadStockTab q={deadQ} items={dead} days={deadStockDays} onDays={setDeadStockDays} excel={excel} />}

      {activeTab === "forecast" && <DemandForecast />}

      {activeTab === "reports" && <WarehouseReports />}

      {/* Продают только с основного склада — раздел сам показывает, где лежит партия. */}
      {activeTab === "expiry" && <ExpiringBatches onOpenTransfers={() => openTab("transfers")} />}

      {activeTab === "transfers" && multi && (
        <StockTransfers warehouses={warehouses} canTransfer={canAdjust} />
      )}

      {activeTab === "vans" && vanOn && <VansTab />}

      {activeTab === "compare" && multi && (
        <WarehouseCompare warehouses={warehouses} />
      )}

      {activeTab === "counts" && canAdjust && (
        <StockCounts warehouses={warehouses} />
      )}
    </div>
  );
}
