import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, FileSpreadsheet, FileText, Minus, Star } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useWarehouse } from "@/providers/WarehouseContext";
import { PremiumSelect } from "@/components/PremiumSelect";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { RowsWait } from "@/components/reports/ReportCharts";
import { formatChartValue, truncateMiddle } from "@/lib/chart-value";
import { compactNumber } from "@/lib/compact-number";
import { exportToExcel, exportToPDF, buildExcelSheets, buildPDFHtml, type ReportData } from "@/lib/export";
import { CHART_PALETTE } from "@/lib/chartTheme";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { notify } from "@/lib/toast";
import { formatPct } from "@/lib/format";

/*
  Цвета долей берутся из общей палитры, а не собираются здесь: в местном списке
  один цвет повторялся трижды, и три доли из восьми выходили неотличимы.
*/
const COLORS = CHART_PALETTE;
/** Сколько долей называем по имени; прочие — одной долей «Остальные», иначе у цвета на круге нет подписи. */
const NAMED = 5;

const AXIS = { fontSize: 11, fill: "var(--color-text-tertiary)" };
/** «2026-11-24» → «24.11»: ось с датами по-машинному не читается. */
const shortDate = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}` : iso);
const qty = (v: unknown) => Number(v ?? 0).toLocaleString("ru");

type TipRow = { name?: string; value?: number | string; color?: string; payload?: { fill?: string } };

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: TipRow[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tip">
      {label !== undefined && label !== "" && <p>{shortDate(String(label))}</p>}
      {payload.map((p, i) => (
        <span key={i}><i style={{ background: p.payload?.fill ?? p.color }} />{p.name}: <b>{formatChartValue(p.value)}</b></span>
      ))}
    </div>
  );
}

/**
 * Подпись категории на оси: одна строка, лишнее — из середины.
 *
 * Названия здесь различаются хвостом — «(для женщин)» и «(для мужчин)», — и
 * обрезка с конца превратила бы их в две одинаковые подписи.
 */
function CategoryTick({ x = 0, y = 0, payload }: { x?: number; y?: number; payload?: { value?: string } }) {
  return (
    <text x={x - 8} y={y} dy={4} textAnchor="end" style={{ fontSize: 12, fill: "var(--color-text-secondary)" }}>
      {truncateMiddle(String(payload?.value ?? ""), 24)}
    </text>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="report-panel">
      <div className="report-head"><h2>{title}</h2></div>
      {children}
    </section>
  );
}

/**
 * Что показать в панели: данные, ожидание, пустоту или отказ.
 *
 * `query.data` равен undefined и пока запрос идёт, и когда он упал: человек
 * читал «За период движений не было» и делал из этого вывод о складе, тогда
 * как сервер просто не ответил.
 */
function PanelBody({ wait, error, empty, onRetry, errorText, emptyText, children }: {
  wait?: boolean; error: boolean; empty: boolean; onRetry: () => void;
  errorText: string; emptyText: string; children: ReactNode;
}) {
  if (error) return <SectionNotice kind="error" message={errorText} onRetry={onRetry} />;
  if (wait) return <RowsWait />;
  if (empty) return <SectionNotice kind="empty" message={emptyText} />;
  return <>{children}</>;
}

/*
  Раздел «Отчёты» на странице «Склад» (раньше — своя страница
  /warehouse-reports; адрес остался и ведёт сюда). Владелец (19.09.2026):
  отчёты склада — вкладкой. Плиток «стоимость / наименований / низкие остатки»
  здесь больше нет: они стоят над лентой разделов. Осталось то, чего наверху
  нет, — розничная оценка и маржа, — строкой, как «оперативная строка» на
  отчётах.
*/
export default function WarehouseReports() {
  const { lang } = useLang();
  const { fmt, symbol } = useCurrency();
  const phone = useIsMobile();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [days, setDays] = useState(30);
  /*
    Склад для отчётов. При одном складе выбора нет. При нескольких — лента:
    свой склад или «все вместе» — подписано явно, чтобы сумма по всем складам
    не читалась как остаток, с которого можно продать. Пусто — все склады.
  */
  const { warehouses, multi, selectedId } = useWarehouse();
  const [reportWarehouse, setReportWarehouse] = useState<number | null | undefined>(undefined);
  const whId = multi ? (reportWarehouse === undefined ? selectedId : reportWarehouse) : null;
  const whArg = whId ? { warehouseId: whId } : {};

  /*
    Отказ каждого запроса разбирается отдельно: упавший отдаёт undefined, и
    итог по пустому массиву — ноль. Человек видел «Общая стоимость 0 сум» — то
    есть страница уверенно сообщала, что склад пуст.

    isLoadingError, а не isError: отказ при обновлении не должен стирать то,
    что человек читает (refetch-error-keeps-data.test.ts).
  */
  const cat      = trpc.warehouseReports.stockByCategory.useQuery(whArg);
  const trendsQ  = trpc.warehouseReports.movementTrends.useQuery({ days, ...whArg });
  const topQ     = trpc.warehouseReports.topByValue.useQuery({ limit: 10, ...whArg });
  const arrivalQ = trpc.warehouseReports.arrivalCosts.useQuery({ days });
  const turnQ    = trpc.warehouseReports.turnover.useQuery({ days, ...whArg });

  const byCategory   = cat.data;
  const trends       = trendsQ.data;
  const topByValue   = topQ.data;
  const turnoverData = turnQ.data;
  const costs        = arrivalQ.data?.summary;

  // Выгрузки собирают все пять источников, поэтому кнопки ждут их все.
  const isLoading = cat.isLoading || trendsQ.isLoading || topQ.isLoading || arrivalQ.isLoading || turnQ.isLoading;

  const sumOf = (key: "totalValue" | "totalRetail" | "totalProducts" | "lowStockCount") => byCategory?.reduce((s, c) => s + Number(c[key] ?? 0), 0) ?? 0;
  const totalValue = sumOf("totalValue");
  const totalProducts = sumOf("totalProducts");
  const lowStockTotal = sumOf("lowStockCount");
  const totalRetail = sumOf("totalRetail");
  const margin = totalRetail - totalValue;

  // Самые крупные категории — столбцами, все вместе — долями круга.
  const bars = (byCategory ?? []).slice(0, 8).map(c => ({ category: c.category, value: Number(c.totalValue ?? 0) }));
  const longest = Math.max(...bars.map(b => b.value), 1);
  const shares = (byCategory ?? []).map(c => ({ name: c.category, value: Number(c.totalValue ?? 0) })).filter(d => d.value > 0).sort((a, b) => b.value - a.value);
  const rest = shares.slice(NAMED).reduce((s, d) => s + d.value, 0);
  const slices = [...shares.slice(0, NAMED), ...(rest > 0 ? [{ name: t("Остальные", "Qolganlari"), value: rest }] : [])]
    .map((d, i) => ({ ...d, fill: i < NAMED ? COLORS[i % COLORS.length] : "var(--color-text-tertiary)" }));

  /*
    Скелет ждёт только тот запрос, из которого собрана строка оценки: когда он
    ждал все пять, страница оставалась серой до самого медленного.
  */
  if (cat.isLoading) {
    return (
      <div className="page-stack">
        <div className="animate-pulse" style={{ height: 64, borderRadius: 20, background: "var(--color-surface-light)" }} />
        <div className="animate-pulse" style={{ height: 300, borderRadius: 20, background: "var(--color-surface-light)" }} />
      </div>
    );
  }

  /*
    Отказ словами, а не тихий выход: при неприехавших данных нажатие не давало
    ни файла, ни сообщения, и отличить это от сломанной кнопки было нельзя.
  */
  const collect = (): ReportData | null => {
    if (!byCategory || !topByValue || !turnoverData) {
      notify.info(t("Данные ещё не загрузились", "Ma'lumotlar hali yuklanmadi"));
      return null;
    }
    return {
      byCategory: byCategory.map(c => ({ ...c, totalProducts: Number(c.totalProducts), totalUnits: Number(c.totalUnits), totalValue: Number(c.totalValue), totalRetail: Number(c.totalRetail), lowStockCount: Number(c.lowStockCount) })),
      // product_id is a NOT NULL restricted FK, so the leftJoin never actually
      // misses — the ?? "" only fits the shape the report builders declare.
      topByValue: topByValue.map(p => ({ ...p, productName: p.productName ?? "", productCode: p.productCode ?? "", unit: p.unit ?? "", currentStock: Number(p.currentStock), costValue: Number(p.costValue), retailValue: Number(p.retailValue), margin: Number(p.margin) })),
      turnover: turnoverData.map(p => ({ ...p, productName: p.productName ?? "", productCode: p.productCode ?? "", currentStock: Number(p.currentStock), soldQty: Number(p.soldQty), daysToSell: Number(p.daysToSell) })),
      arrivalSummary: costs ? {
        totalArrivals: Number(costs.totalArrivals),
        totalFuelCost: Number(costs.totalFuelCost ?? 0),
        totalTollCost: Number(costs.totalTollCost ?? 0),
        totalOtherCost: Number(costs.totalOtherCost ?? 0),
        totalExpense: Number(costs.totalExpense ?? 0),
        totalUnits: Number(costs.totalUnits ?? 0),
      } : undefined,
      days,
      currency: symbol,
    };
  };
  const handleExcelExport = async () => { const data = collect(); if (data) await exportToExcel(buildExcelSheets(data)); };
  const handlePDFExport = async () => { const data = collect(); if (data) exportToPDF(t("Отчёт по складу", "Ombor hisoboti"), buildPDFHtml(data)); };

  const forDays = t(`за ${days} дней`, `${days} kun ichida`);
  const signTone = (v: number) => v > 0 ? "var(--color-success-text)" : v < 0 ? "var(--color-danger-text)" : "var(--color-text-secondary)";
  const rateTone = (rate: number) => rate >= 2 ? "success" as const : rate >= 1 ? "warning" as const : undefined;
  const daysTone = (n: number) => n < 7 ? "var(--color-danger-text)" : n < 14 ? "var(--color-warning-text)" : undefined;
  const rateText = (v: string) => `${Number(v).toLocaleString("ru", { maximumFractionDigits: 2 })}×`;

  return (
    <div className="page-stack">
      {/* Склад (при нескольких), период, выгрузки. */}
      <div className="tool-row stock-tools">
        {multi && (
          <div className="tabs-strip">
            <div className="range-pills" role="tablist" aria-label={t("Склад отчёта", "Hisobot ombori")} data-testid="report-warehouse-chips">
              {[...warehouses.map(w => ({ id: w.id as number | null, label: w.name, main: !!w.isDefault })), { id: null, label: t("Все склады вместе", "Barcha omborlar birga"), main: false }].map(c => (
                <button key={String(c.id)} type="button" role="tab" aria-selected={c.id === whId} onClick={() => setReportWarehouse(c.id)}
                  className={"range-pill tap" + (c.id === whId ? " active" : "")}>
                  {c.label}{c.main && <Star size={12} fill="currentColor" aria-label={t("основной", "asosiy")} />}
                </button>
              ))}
            </div>
          </div>
        )}
        <PremiumSelect
          value={String(days)}
          onChange={v => setDays(Number(v))}
          width="124px"
          aria-label={t("Период", "Davr")}
          options={[7, 14, 30, 90].map(n => ({ value: String(n), label: t(`${n} дней`, `${n} kun`) }))}
        />
        <div className="stock-files">
          <button type="button" onClick={handleExcelExport} disabled={isLoading} className="tool-btn tool-btn-wide tap"><FileSpreadsheet size={16} />Excel</button>
          <button type="button" onClick={handlePDFExport} disabled={isLoading} className="tool-btn tool-btn-wide tap"><FileText size={16} />PDF</button>
        </div>
      </div>

      {/*
        Строка оценки — из одного запроса; если он не ответил, нули показывать
        нельзя: «Маржа 0» читается как «склад без наценки», а не «сервер молчит».
      */}
      {cat.isLoadingError ? (
        <div className="report-panel">
          <SectionNotice kind="error" message={t("Не удалось загрузить остатки по категориям", "Kategoriyalar bo'yicha qoldiqni yuklab bo'lmadi")} onRetry={() => cat.refetch()} retryLabel={t("Повторить", "Qayta urinish")} />
        </div>
      ) : (
        <div className="report-facts" data-testid="valuation-strip">
          <span>{t("Розничная оценка", "Chakana baho")} <b>{fmt(totalRetail)}</b></span>
          <span>
            {t("Маржа", "Marja")} <b style={{ color: signTone(margin) }}>{fmt(margin)}</b>
            {totalValue > 0 && (
              <small className="stock-rate" style={{ color: signTone(margin) }}>
                {margin > 0 ? <ArrowUpRight size={14} /> : margin < 0 ? <ArrowDownRight size={14} /> : <Minus size={14} />}
                {formatPct(Math.abs((margin / totalValue) * 100))}
              </small>
            )}
          </span>
          <small>
            {t("по себестоимости", "tannarx bo'yicha")} {fmt(totalValue)} · {totalProducts.toLocaleString("ru")} {t(plural(totalProducts, "наименование", "наименования", "наименований"), "nom")} · {lowStockTotal} {t("ниже порога", "chegaradan past")}
          </small>
        </div>
      )}

      {/*
        Сроки годности ушли отсюда в свой раздел склада «Сроки» (?tab=expiry):
        это рабочее место с действием у каждой партии, а не отчёт. Здесь
        остаются вопросы «как идут дела».
      */}
      <div className="report-pair" data-even="" data-stack="">
        <Panel title={t("Остатки по категориям", "Kategoriyalar bo'yicha qoldiq")}>
          <PanelBody
            error={cat.isLoadingError}
            empty={!byCategory?.length}
            onRetry={() => cat.refetch()}
            errorText={t("Не удалось загрузить остатки", "Qoldiqni yuklab bo'lmadi")}
            emptyText={t("Категорий с остатком нет", "Qoldiqli kategoriyalar yo'q")}
          >
            {phone ? bars.map(b => (
              // На телефоне ось с подписями съедала половину ширины: имя и сумма стоят над полосой.
              <div key={b.category} className="report-meter">
                <span><b>{b.category}</b><span>{fmt(b.value)}</span></span>
                <i><b style={{ width: `${Math.max(1, (b.value / longest) * 100)}%` }} /></i>
              </div>
            )) : (
              <div style={{ height: 290 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={bars} layout="vertical" margin={{ left: 0, right: 16, top: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" horizontal={false} />
                    <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} tickFormatter={(v: number) => v === 0 ? "0" : compactNumber(v, lang === "uz" ? "uz" : "ru")} />
                    <YAxis dataKey="category" type="category" width={160} axisLine={false} tickLine={false} tick={<CategoryTick />} />
                    <Tooltip cursor={false} content={<ChartTooltip />} />
                    <Bar dataKey="value" name={t("Стоимость", "Qiymat")} fill="var(--color-primary)" radius={[0, 6, 6, 0]} maxBarSize={22} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </PanelBody>
        </Panel>

        <Panel title={t("Доля категорий", "Kategoriya ulushi")}>
          <PanelBody
            error={cat.isLoadingError}
            empty={slices.length === 0}
            onRetry={() => cat.refetch()}
            errorText={t("Не удалось загрузить остатки", "Qoldiqni yuklab bo'lmadi")}
            emptyText={t("Нечего делить: остатков со стоимостью нет", "Bo'lish uchun qoldiq yo'q")}
          >
            <div className="stock-pie">
              <div>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={slices} cx="50%" cy="50%" innerRadius="61%" outerRadius="94%" paddingAngle={2} dataKey="value" stroke="none" isAnimationActive={false}>
                      {slices.map(d => <Cell key={d.name} fill={d.fill} />)}
                    </Pie>
                    <Tooltip cursor={false} content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul>
                {slices.map(d => (
                  <li key={d.name}>
                    <i style={{ background: d.fill }} /><span>{d.name}</span>
                    <b>{fmt(d.value, true)}</b><small>{totalValue > 0 ? Math.round((d.value / totalValue) * 100) : 0}%</small>
                  </li>
                ))}
              </ul>
            </div>
          </PanelBody>
        </Panel>
      </div>

      <Panel title={`${t("Движение товаров", "Mahsulot harakati")} — ${forDays}`}>
        <PanelBody
          wait={trendsQ.isLoading}
          error={trendsQ.isLoadingError}
          empty={!trends?.length}
          onRetry={() => trendsQ.refetch()}
          errorText={t("Не удалось загрузить движение товаров", "Mahsulot harakatini yuklab bo'lmadi")}
          emptyText={t("За период движений не было", "Davr ichida harakat bo'lmagan")}
        >
          <div style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trends} margin={{ left: 0, right: 10, top: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                <XAxis dataKey="date" tick={AXIS} tickFormatter={shortDate} axisLine={{ stroke: "var(--color-border)" }} tickLine={false} minTickGap={18} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} width={phone ? 44 : 60} tickFormatter={(v: number) => compactNumber(v, lang === "uz" ? "uz" : "ru")} />
                <Tooltip content={<ChartTooltip />} />
                <Legend wrapperStyle={{ fontSize: 12.5 }} />
                <Line type="monotone" dataKey="inQty" name={t("Приход", "Kirish")} stroke="var(--color-success)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
                <Line type="monotone" dataKey="outQty" name={t("Расход", "Chiqish")} stroke="var(--color-danger)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </PanelBody>
      </Panel>

      <div className="report-pair" data-stack="">
        <Panel title={t("Расходы на доставку", "Yetkazish xarajatlari")}>
          <PanelBody
            wait={arrivalQ.isLoading}
            error={arrivalQ.isLoadingError}
            empty={!costs}
            onRetry={() => arrivalQ.refetch()}
            errorText={t("Не удалось загрузить расходы на доставку", "Yetkazish xarajatlarini yuklab bo'lmadi")}
            emptyText={t("За период приходов не было", "Davr ichida kirim bo'lmagan")}
          >
            <div className="wells">
              <div><span>{t("Приходы", "Kirimlar")}</span><b>{Number(costs?.totalArrivals ?? 0)}</b></div>
              <div><span>{t("Единицы", "Birliklar")}</span><b>{qty(costs?.totalUnits)}</b></div>
            </div>
            <div className="report-rows">
              {[
                { label: t("Топливо", "Yoqilg'i"), value: costs?.totalFuelCost, color: "var(--color-warning)" },
                { label: t("Платные дороги", "Pullik yo'llar"), value: costs?.totalTollCost, color: "var(--color-primary)" },
                { label: t("Прочее", "Boshqa"), value: costs?.totalOtherCost, color: "var(--color-text-tertiary)" },
              ].map(c => (
                <div key={c.label}><b className="report-dot" style={{ "--dot": c.color } as CSSProperties}>{c.label}</b><span>{fmt(Number(c.value ?? 0))}</span></div>
              ))}
            </div>
            <p className="report-sum"><span>{t("Итого", "Jami")}</span><b>{fmt(Number(costs?.totalExpense ?? 0))}</b></p>
          </PanelBody>
        </Panel>

        <Panel title={t("Топ товаров по стоимости", "Qiymat bo'yicha TOP mahsulotlar")}>
          <PanelBody
            wait={topQ.isLoading}
            error={topQ.isLoadingError}
            empty={!topByValue?.length}
            onRetry={() => topQ.refetch()}
            errorText={t("Не удалось загрузить топ товаров", "TOP mahsulotlarni yuklab bo'lmadi")}
            emptyText={t("Товаров с остатком нет", "Qoldiqli mahsulot yo'q")}
          >
            {phone ? (
              <div className="list-flat">
                {topByValue?.map(p => (
                  <RowCard key={p.productId} title={p.productName ?? "—"} value={fmt(Number(p.costValue ?? 0))}
                    note={<>{[p.productCode, `${qty(p.currentStock)} ${unitShort(p.unit, lang)}`].filter(Boolean).join(" · ")} · <span style={{ color: signTone(Number(p.margin ?? 0)) }}>{t("маржа", "marja")} {fmt(Number(p.margin ?? 0))}</span></>} />
                ))}
              </div>
            ) : (
              <table className="report-table">
                <thead><tr><th>{t("Товар", "Mahsulot")}</th><th className="num">{t("Остаток", "Qoldiq")}</th><th className="num">{t("Стоимость · маржа", "Qiymat · marja")}</th></tr></thead>
                <tbody>
                  {topByValue?.map((p, i) => (
                    <tr key={p.productId}>
                      <td><span className="abc-name"><span className="report-place" data-top={i < 3 || undefined} style={{ marginRight: 0 }}>{i + 1}</span><span><b>{p.productName ?? "—"}</b><small>{p.productCode ?? ""}</small></span></span></td>
                      <td className="num">{qty(p.currentStock)} {unitShort(p.unit, lang)}</td>
                      <td className="num"><b>{fmt(Number(p.costValue ?? 0))}</b><small style={{ color: signTone(Number(p.margin ?? 0)) }}>{fmt(Number(p.margin ?? 0))}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PanelBody>
        </Panel>
      </div>

      <Panel title={`${t("Оборачиваемость", "Aylanma")} — ${forDays}`}>
        <PanelBody
          wait={turnQ.isLoading}
          error={turnQ.isLoadingError}
          empty={!turnoverData?.length}
          onRetry={() => turnQ.refetch()}
          errorText={t("Не удалось загрузить оборачиваемость", "Aylanmani yuklab bo'lmadi")}
          emptyText={t("За период продаж не было", "Davr ichida sotuv bo'lmagan")}
        >
          {phone ? (
            <div className="list-flat">
              {turnoverData?.map(p => (
                <RowCard key={p.productId} title={p.productName ?? "—"} value={rateText(p.turnoverRate)} tone={rateTone(Number(p.turnoverRate))}
                  note={<>
                    {t("продано", "sotilgan")} {qty(p.soldQty)} · {t("остаток", "qoldiq")} {qty(p.currentStock)} {unitShort(p.unit, lang)}
                    {p.daysToSell < 999 && <> · <span style={{ color: daysTone(p.daysToSell) }}>{t(`до продажи ${p.daysToSell} дн.`, `sotishgacha ${p.daysToSell} kun`)}</span></>}
                  </>} />
              ))}
            </div>
          ) : (
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Товар", "Mahsulot")}</th><th className="num">{t("Остаток", "Qoldiq")}</th><th className="num">{t("Продано", "Sotilgan")}</th>
                  <th className="num">{t("Коэфф.", "Koeff.")}</th><th className="num">{t("Дней до продажи", "Sotishgacha kun")}</th>
                </tr>
              </thead>
              <tbody>
                {turnoverData?.map(p => {
                  const tone = rateTone(Number(p.turnoverRate));
                  return (
                    <tr key={p.productId}>
                      <td><b>{p.productName ?? "—"}</b><small>{p.productCode ?? ""}</small></td>
                      <td className="num" data-quiet="">{qty(p.currentStock)} {unitShort(p.unit, lang)}</td>
                      <td className="num"><b>{qty(p.soldQty)}</b></td>
                      <td className="num"><b style={tone && { color: `var(--color-${tone}-text)` }}>{rateText(p.turnoverRate)}</b></td>
                      <td className="num" style={{ color: daysTone(p.daysToSell) }}>{p.daysToSell < 999 ? p.daysToSell : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </PanelBody>
      </Panel>
    </div>
  );
}
