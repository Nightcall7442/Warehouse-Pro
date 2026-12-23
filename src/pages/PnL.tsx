import { useState, useMemo } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLang } from "@/i18n";
import { subDays, subMonths, startOfYear } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { exportPnlExcel, human, printPnl, type PnlFile } from "@/lib/pnl-export";
import {
  PnLPeriodSelector,
  PnLHeadline,
  PnLSummaryCards,
  PnLPaymentBreakdown,
  PnLRevenueChart,
  PnLExpenseBreakdown,
  PnLTransportExpenses,
} from "@/components/pnl";
import type { Range } from "@/components/pnl";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { SectionPeriodPicker } from "@/components/SectionPeriodPicker";
import { useSectionPeriod } from "@/hooks/useSectionPeriod";

export default function PnL() {
  const [range, setRange] = useState<Range>("30d");
  const [customFrom, setCustomFrom] = useState(() =>
    format(subDays(bizNow(), 30), "yyyy-MM-dd")
  );
  const [customTo, setCustomTo] = useState(() =>
    bizToday()
  );
  const { fmt, symbol } = useCurrency();
  const phone = useIsMobile();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const { from, to } = useMemo(() => {
    // «Сейчас» по Ташкенту: «с начала года» и «12 месяцев» — от ташкентской полуночи.
    const now = bizNow();
    switch (range) {
      case "7d":
        return {
          from: format(subDays(now, 7), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
      case "30d":
        return {
          from: format(subDays(now, 30), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
      case "90d":
        return {
          from: format(subDays(now, 90), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
      case "12m":
        return {
          from: format(subMonths(now, 12), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
      case "ytd":
        return {
          from: format(startOfYear(now), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
      case "custom":
        return { from: customFrom, to: customTo };
      default:
        return {
          from: format(subDays(now, 30), "yyyy-MM-dd"),
          to: format(now, "yyyy-MM-dd"),
        };
    }
  }, [range, customFrom, customTo]);

  const { company: seller } = useSellerCompany();
  const { data, isLoading, isLoadingError, refetch } = trpc.analytics.pnl.useQuery({
    from,
    to,
    compareWithPrev: true,
  });

  /*
    У каждого раздела ниже — свой календарь в шапке (hooks/useSectionPeriod):
    раздел идёт за периодом страницы, пока в нём не выбрали свой. Шапка и
    плитки наверху — всегда за период страницы.
  */
  const chartPeriod = useSectionPeriod(from, to);
  const productsPeriod = useSectionPeriod(from, to);
  const paymentsPeriod = useSectionPeriod(from, to);
  const transportPeriod = useSectionPeriod(from, to);

  // Свой период графика — отдельный запрос; без него ряд берётся из ответа
  // страницы, второй раз в базу не ходим.
  //
  // Пока новый период раздела считается, на экране остаются прежние числа
  // (keepPreviousData), а не «за период продаж не было» на полсекунды.
  const ownChart = trpc.analytics.pnl.useQuery(
    { from: chartPeriod.from, to: chartPeriod.to, compareWithPrev: false },
    { enabled: chartPeriod.own, placeholderData: keepPreviousData },
  );
  const chartData = chartPeriod.own ? (ownChart.data ?? data) : data;

  const cogsByProduct = trpc.analytics.cogsByProduct.useQuery({
    dateFrom: productsPeriod.from,
    dateTo: productsPeriod.to,
  }, { placeholderData: keepPreviousData });
  const arrivals = trpc.arrival.list.useQuery({ page: 1, pageSize: 1000 });
  const paymentBreakdown = trpc.analytics.pnlByPaymentMethod.useQuery({
    from: paymentsPeriod.from,
    to: paymentsPeriod.to,
  }, { placeholderData: keepPreviousData });
  const paymentTrend = trpc.analytics.paymentMethodTrend.useQuery(
    { from: paymentsPeriod.from, to: paymentsPeriod.to },
    { placeholderData: keepPreviousData },
  );

  const current = data?.current;
  const deltas = data?.deltas;
  /*
    График — по ряду series: шаг в нём сервер выбирает по длине периода (дни,
    недели или месяцы). Ответ из кэша отчётов, сложенный до появления series,
    ещё до пяти минут приходит без него — тогда прежний помесячный ряд.
  */
  const chart = useMemo(() => {
    if (chartData?.series) return chartData.series;
    return {
      granularity: "month" as const,
      points: (chartData?.trend ?? []).map((r) => ({ ...r, start: `${r.month}-01`, end: `${r.month}-01` })),
    };
  }, [chartData]);

  const ownPeriodNote = (sp: { own: boolean; from: string; to: string }) =>
    sp.own ? ` (${human(sp.from)} — ${human(sp.to)})` : "";

  const handleCustomRange = (nextFrom: string, nextTo: string) => {
    setCustomFrom(nextFrom);
    setCustomTo(nextTo);
    setRange("custom");
  };

  // «Excel» и «PDF» — то, что на экране, со своими сроками разделов.
  const file = (): PnlFile | null => current ? {
    from, to, current, deltas,
    previous: data?.previous, prevPeriod: data?.prevPeriod,
    products: cogsByProduct.data, productsNote: ownPeriodNote(productsPeriod),
    payments: paymentBreakdown.data, paymentsNote: ownPeriodNote(paymentsPeriod), paymentsPeriod,
    seller: seller?.name || "", symbol,
  } : null;
  const save = () => { const f = file(); if (f) void exportPnlExcel(f); };
  const print = () => { const f = file(); if (f) printPnl(f); };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  return (
    <div className="page-stack">
      <PnLPeriodSelector
        range={range}
        onRangeChange={setRange}
        onCustomRange={handleCustomRange}
        onExportExcel={save}
        onExportPDF={print}
        ready={!!current}
        from={from}
        to={to}
        t={t}
        lang={lang}
      />

      {isLoading ? (
        // Заглушка повторяет раскладку — итог и четыре плитки, — чтобы страница не прыгала.
        <>
          <div className="report-panel animate-pulse" style={{ height: phone ? 330 : 220 }} />
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 md:gap-4">
            {[0, 1, 2, 3].map(i => <div key={i} className="kpi-hero animate-pulse" style={{ height: 136, borderRadius: 22 }} />)}
          </div>
        </>
      ) : (
        <>
          {/* Ответ страницы: заработали или нет, лучше или хуже, куда ушло. */}
          <PnLHeadline current={current} previous={data?.previous} deltas={deltas} prevPeriod={data?.prevPeriod} fmt={fmt} t={t} lang={lang} />
          <PnLSummaryCards current={current} previous={data?.previous} deltas={deltas} fmt={fmt} short={phone} t={t} />

          <PnLRevenueChart
            points={chart.points}
            granularity={chart.granularity}
            fmt={fmt}
            t={t}
            lang={lang}
            period={<SectionPeriodPicker period={chartPeriod} compact={phone} testId="pnl-chart-range" />}
          />

          <PnLExpenseBreakdown
            cogsByProduct={cogsByProduct.data}
            // Отказ запроса и пустой период — разные вещи: раздел получал только
            // data и оба случая показывал как «нет данных».
            error={cogsByProduct.isLoadingError}
            onRetry={() => void cogsByProduct.refetch()}
            fmt={fmt}
            lang={lang}
            period={<SectionPeriodPicker period={productsPeriod} compact={phone} testId="pnl-products-range" />}
          />

          <PnLPaymentBreakdown
            paymentBreakdown={paymentBreakdown.data}
            paymentTrend={paymentTrend.data}
            error={paymentBreakdown.isLoadingError}
            trendError={paymentTrend.isLoadingError}
            onRetry={() => {
              void paymentBreakdown.refetch();
              void paymentTrend.refetch();
            }}
            fmt={fmt}
            t={t}
            lang={lang}
            period={<SectionPeriodPicker period={paymentsPeriod} compact={phone} testId="pnl-payments-range" />}
          />

          <PnLTransportExpenses
            arrivals={arrivals.data?.data}
            from={transportPeriod.from}
            to={transportPeriod.to}
            error={arrivals.isLoadingError}
            onRetry={() => void arrivals.refetch()}
            fmt={fmt}
            lang={lang}
            period={<SectionPeriodPicker period={transportPeriod} compact={phone} testId="pnl-transport-range" />}
          />
        </>
      )}
    </div>
  );
}
