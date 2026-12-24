import { useState, useEffect, useMemo } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import {
  Zap, Timer, Gauge, AlertCircle, Clock, RefreshCw, Hourglass, BellRing, Eraser,
  Server, Database, Layers, TrendingUp, Banknote, ShoppingCart, PackagePlus, Users, Store,
} from "lucide-react";
import {
  Badge, ErrorDetailModal, ErrorLogViewer, Facts, ObservabilityPanel, PerformanceCharts,
  RawErrorLog, RealTimeMetrics, Section, SystemStatusBanner,
} from "@/components/monitoring";
import { StatTile } from "@/components/StatTile";
import { Failed, Loading } from "@/components/superadmin/console/ui";
import { buildMetricGrid } from "@/lib/metric-grid";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";

const REFRESH_INTERVAL = 3_000;

/*
  Ширина окна графиков, в секундах.

  Столько же точек держит и сервер (MAX_POINTS в api/lib/timeseries.ts), так
  что просить больше нечего: ряды запросов дальше двух минут просто не живут.
*/
const SPAN_SECONDS = 120;

/** Сервер отдаёт «3.4» — в русском экране дробь через запятую. */
const comma = (v: string | number) => String(v).replace(".", ",");

const SERVER_STATE: Record<string, string> = { ok: "Работает", degraded: "С перебоями" };

export default function Monitoring() {
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [selectedErrorId, setSelectedErrorId] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const statusQ = trpc.system.status.useQuery(undefined, {
    refetchInterval: autoRefresh ? REFRESH_INTERVAL : false,
    refetchOnWindowFocus: true,
  });
  const { data, isLoading, refetch, isRefetching } = statusQ;

  const { data: errorStats, refetch: refetchErrorStats } = trpc.system.errorStats.useQuery(undefined, {
    refetchInterval: autoRefresh ? 10_000 : false,
  });

  const { data: groupedErrors, refetch: refetchGroupedErrors } = trpc.system.groupedErrors.useQuery(
    { minutes: 60 },
    { refetchInterval: autoRefresh ? 10_000 : false }
  );

  const { data: errorTrend, refetch: refetchErrorTrend } = trpc.system.errorTrend.useQuery(
    { minutes: 60 },
    { refetchInterval: autoRefresh ? 30_000 : false }
  );

  const refetchErrors = () => {
    refetchErrorStats();
    refetchGroupedErrors();
    refetchErrorTrend();
  };

  const clearCacheMutation = trpc.system.clearCache.useMutation({
    onSuccess: () => notify.success("Кэш очищен"),
  });

  const purgeErrorsMutation = trpc.system.purgeErrors.useMutation({
    onSuccess: (data) => {
      notify.success(`Очищено ошибок: ${data.purged}, осталось: ${data.remaining}`);
      // На паузе список сам не обновится, и очистка выглядела бы несработавшей.
      refetchErrors();
    },
  });

  // checkAlerts is a query on the server, so it is fetched on demand rather than
  // mutated. staleTime: 0 overrides the global 30s window — every press must
  // re-evaluate the thresholds instead of replaying a cached verdict.
  const [checkingAlerts, setCheckingAlerts] = useState(false);
  const runAlertCheck = async () => {
    setCheckingAlerts(true);
    try {
      const result = await utils.system.checkAlerts.fetch(undefined, { staleTime: 0 });
      if (result.alerts.length > 0) {
        notify.error(`Тревоги: ${result.alerts.join("; ")}`);
      } else {
        notify.success("Всё в порядке — тревог нет");
      }
    } catch (e) {
      notify.error(errorText(e, "Не удалось проверить тревоги"));
    } finally {
      setCheckingAlerts(false);
    }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "r" && !e.ctrlKey && !e.metaKey && e.target === document.body) {
        refetch();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [refetch]);

  /*
    Ряды укладываются на общую секундную сетку — см. src/lib/metric-grid.ts.
    Раньше они сливались здесь в Map и отдавались в порядке вставки, отчего
    ось времени у графиков шла вспять.
  */
  const chartData = useMemo(
    () => buildMetricGrid(data?.series ?? {}, SPAN_SECONDS),
    [data?.series],
  );

  if (isLoading) return <Loading />;
  // Без ответа плитки показывали «0 мс» и «Ошибки 0%» — здоровый с виду сервер, который не отвечает.
  if (statusQ.isLoadingError) return <Failed q={statusQ} />;

  const server = data?.server;
  const db = data?.database;
  const dbOk = db?.connected;
  const dbMs = db?.responseTimeMs ?? 0;
  const active = db?.connections?.active ?? 0;
  const cached = Number(data?.cache.size ?? 0);

  return (
    <div className="page-stack">
      {selectedErrorId && <ErrorDetailModal errorId={selectedErrorId} onClose={() => setSelectedErrorId(null)} />}

      {/*
        Шапка — строка состояния и действия. Заголовок «Мониторинг системы»
        ушёл в раздел «Система» консоли платформы (/super-admin/system), где
        это вкладка «Состояние».
      */}
      <div className="mon-top">
        <p>Node {server?.nodeVersion} &middot; PID {server?.pid} &middot; v{server?.version}</p>
        {/* На телефоне — четыре кнопки в ряд, значок над словом: раньше они шли в две строки разной длины. */}
        <div className="console-actions">
          <button type="button" onClick={() => setAutoRefresh(!autoRefresh)} aria-pressed={autoRefresh} className="neo-btn" data-testid="monitoring-live">
            <span className="console-live"><span className={autoRefresh ? "animate-pulse" : undefined} /></span>
            {/* «Обновляется» в четверть экрана телефона не входит. */}
            <span className="hidden md:inline">{autoRefresh ? "Обновляется" : "На паузе"}</span>
            <span className="md:hidden">{autoRefresh ? "Авто" : "Пауза"}</span>
          </button>
          <button type="button" onClick={() => { refetch(); refetchErrors(); }} disabled={isRefetching} className="neo-btn">
            <RefreshCw size={16} className={isRefetching ? "animate-spin" : undefined} /> Обновить
          </button>
          <button type="button" onClick={runAlertCheck} disabled={checkingAlerts} className="neo-btn">
            <BellRing size={16} /> <span><span className="hidden md:inline">Проверить </span>тревоги</span>
          </button>
          <button type="button" onClick={() => clearCacheMutation.mutate()} disabled={clearCacheMutation.isPending} className="neo-btn">
            <Eraser size={16} /> <span><span className="hidden md:inline">Очистить </span>кэш</span>
          </button>
        </div>
      </div>

      <SystemStatusBanner server={server ?? {}} database={db ?? {}} timestamp={data?.timestamp} />

      <div className="grid gap-3 md:gap-4 grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <StatTile icon={Zap} color="amber" label="Запросов в секунду" value={comma(data?.requests.rps ?? "0.0")} />
        <StatTile icon={Timer} color="green" label="Средний ответ" value={data?.requests.avgResponseTime ?? 0} suffix="мс" />
        <StatTile icon={Gauge} color="blue" label="Медленный ответ" value={data?.requests.p95 ?? 0} suffix="мс" note="95 из 100 быстрее" />
        <StatTile icon={Hourglass} color="orange" label="Самый медленный" value={data?.requests.p99 ?? 0} suffix="мс" note="99 из 100 быстрее" />
        <StatTile icon={AlertCircle} color={parseFloat(data?.requests.errorRate ?? "0") > 5 ? "red" : "green"} label="Ошибки" value={comma(data?.requests.errorRate ?? "0.0%")} note={`${data?.requests.windowErrors ?? 0} за минуту`} />
        <StatTile icon={Clock} color="purple" label="Без остановки" value={server?.uptimeFormatted ?? "—"} />
      </div>

      <PerformanceCharts chartData={chartData} />

      <ObservabilityPanel />

      <div className="mon-trio">
        <Section title="Сервер" icon={Server} color="blue">
          <Facts rows={[
            ["Состояние", <Badge status={server?.status ?? "error"} label={SERVER_STATE[server?.status ?? ""] ?? server?.status ?? "нет ответа"} />],
            ["Версия", server?.version],
            ["Node.js", server?.nodeVersion],
            ["PID", server?.pid],
            // Боевая среда — обычное состояние консоли; красным она читалась как поломка.
            ["Окружение", <span className="state-pill" data-plain="" data-tone={server?.environment === "production" ? undefined : "warning"}>{server?.environment ?? "—"}</span>],
          ]} />
        </Section>
        <Section title="База данных" icon={Database} color="teal">
          <Facts rows={[
            ["Состояние", <Badge status={dbOk ? "connected" : "disconnected"} label={dbOk ? "Подключена" : "Отключена"} />],
            ["Отклик", <span data-tone={dbMs > 200 ? "warning" : "success"}>{dbMs} мс</span>],
            ["Соединения", db?.connections?.total ?? 0],
            ["Активные", <span data-tone={active > 10 ? "warning" : "success"}>{active}</span>],
            ["Ожидание", db?.connections?.idle ?? 0],
          ]} />
        </Section>
        <Section title="Кэш и обновления" icon={Layers} color="purple">
          <Facts rows={[
            ["Попадания в кэш", data?.cache.hitRate],
            ["Размер кэша", `${cached.toLocaleString("ru")} ${plural(cached, "запись", "записи", "записей")}`],
            ["Каналы обновлений", data?.sse.channels],
            ["Открытых экранов", data?.sse.totalListeners],
          ]} />
        </Section>
      </div>

      {data?.business && (
        <Section title="Бизнес за сутки" note="По всем организациям" icon={TrendingUp} color="green">
          <div className="mon-business">
            <StatTile wide icon={Banknote} color="green" label="Выручка" value={Number(data.business.revenue24h).toLocaleString("ru")} suffix="сум" />
            <StatTile icon={ShoppingCart} color="amber" label="Заказы" value={data.business.orders24h.toLocaleString("ru")} />
            <StatTile icon={PackagePlus} color="blue" label="Новых товаров" value={data.business.newProducts.toLocaleString("ru")} />
            <StatTile icon={Users} color="purple" label="Активных людей" value={data.business.activeUsers.toLocaleString("ru")} />
            <StatTile icon={Store} color="teal" label="Магазинов" value={data.business.totalShops.toLocaleString("ru")} />
          </div>
        </Section>
      )}

      <ErrorLogViewer
        groupedErrors={groupedErrors ?? []}
        errorStats={errorStats}
        errorTrend={errorTrend}
        onSelectError={setSelectedErrorId}
        onPurgeErrors={() => purgeErrorsMutation.mutate()}
        purging={purgeErrorsMutation.isPending}
      />

      {/* Сырой журнал — для разбора происшествия, когда группы не отвечают. */}
      <RawErrorLog onSelectError={setSelectedErrorId} />

      <RealTimeMetrics metrics={data?.metrics ?? {}} />

      <p className="mon-foot">
        Обновление раз в {REFRESH_INTERVAL / 1000} с &middot; на графиках последние {SPAN_SECONDS / 60} минуты &middot; хранится до 200 ошибок
        <span> &middot; <kbd>R</kbd> — обновить</span>
      </p>
    </div>
  );
}
