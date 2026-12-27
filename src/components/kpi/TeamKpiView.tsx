import { useEffect, useRef, useState } from "react";
import { Banknote, CalendarDays, MapPin, MapPinOff, Package, PackageCheck, PackageX, Settings, ShoppingCart, Star, Target, Truck, Users } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useCan } from "@/hooks/useCan";
import { useIsMobile } from "@/hooks/use-mobile";
import type { Lang } from "@/i18n";
import { Amount } from "@/components/Amount";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SectionCard } from "@/components/SectionCard";
import { plural } from "@/lib/plural";
import { averageScore } from "@contracts/kpi-score";
import { StatTile } from "@/components/StatTile";
import { useForecastByUser } from "@/components/plans/forecast-data";
import { AgentKpiTable } from "./AgentKpiTable";
import { AgentKpiView } from "./AgentKpiView";
import { CourierDaysChart } from "./CourierDaysChart";
import { CourierKpiView } from "./CourierKpiView";
import { CourierTable } from "./CourierKpiTable";
import { SalaryConfig } from "./SalaryConfig";
import { Waiting } from "./parts";
import { noGps, type AgentListEntry, type Fmt, type KpiData, type KpiPeriod, type SalaryData, type Tr } from "./kpi-types";

/** Показатели команды: агенты или курьеры, их сводка, таблица и разбор выбранного. */
export function TeamKpiView({ kpi, period, selectedKpi, selectedSalary, detailLoading, onSelect, selectedAgentId, fmt, t, lang }: {
  kpi: AgentListEntry[]; period: KpiPeriod;
  selectedKpi: KpiData | null; selectedSalary?: SalaryData; detailLoading: boolean;
  onSelect: (id: number | null) => void; selectedAgentId: number | null;
  fmt: Fmt; t: Tr; lang: Lang;
}) {
  const phone = useIsMobile();
  const { data: viewer } = trpc.auth.me.useQuery();
  const can = useCan();
  /*
    Ставки комиссии ставит тот, кому их разрешает сервер: commission.setRate
    и список людей внутри (user.list) — руководитель и оператор. Супервайзер
    на этот экран заходит по праву — команду он и должен видеть, — но
    настроить оплату не может.
  */
  const canConfigureSalary = (viewer?.role === "ceo" || viewer?.role === "operator") && can("commission.manage");

  /*
    Кого смотрим — агентов или курьеров. Строками в агентскую таблицу курьеров
    не дописать: там заказы, выручка, визиты и оценка по визитам, а у курьера
    ничего этого нет — вышло бы четыре нуля и «F» на человеке, который весь
    месяц возил.
  */
  const [tab, setTab] = useState<"agents" | "couriers">("agents");
  const [selectedCourierId, setSelectedCourierId] = useState<number | null>(null);
  const { data: courierDetail, isLoading: courierDetailLoading } = trpc.kpi.courierDetail.useQuery(
    { courierId: selectedCourierId!, period },
    { enabled: tab === "couriers" && selectedCourierId !== null },
  );
  const couriersAsked = trpc.kpi.courierList.useQuery({ period }, { enabled: tab === "couriers" });

  const [showSalaryConfig, setShowSalaryConfig] = useState(false);
  const [territoryFilter, setTerritoryFilter] = useState<string>("all");
  const { data: territories } = trpc.territory.list.useQuery();
  const territoryAsked = trpc.kpi.territoryKpi.useQuery(
    { territoryId: Number(territoryFilter), period: "month" },
    { enabled: territoryFilter !== "all" },
  );
  const territoryOptions = [
    { value: "all", label: t("Все территории", "Barcha territoriyalar") },
    ...(territories ?? []).map((x: { id: number; name: string }) => ({ value: String(x.id), label: x.name })),
  ];

  const filteredKpi = territoryFilter === "all" ? kpi : (territoryAsked.data?.agents ?? []);
  // Пока ответа нет, сводка и таблица показали бы нули и «агентов нет» — как новость.
  const asked = tab === "couriers" ? couriersAsked : territoryFilter === "all" ? null : territoryAsked;
  const unanswered = asked && asked.data === undefined
    ? asked.isLoadingError ? <QueryErrorFallback onRetry={() => void asked.refetch()} /> : <Waiting />
    : null;
  // Прогноз месячного плана — всегда за текущий месяц, какой бы период ни
  // стоял в фильтре: «дотянет ли до конца месяца» за неделю не спрашивают.
  const { byUser: forecastBy } = useForecastByUser();

  const totalRevenue = filteredKpi.reduce((s, k) => s + k.revenue, 0);
  const totalOrders = filteredKpi.reduce((s, k) => s + k.orderCount, 0);
  const totalVisits = filteredKpi.reduce((s, k) => s + k.visitedPlans, 0);
  const avgScore = averageScore(filteredKpi);
  const noGpsCount = filteredKpi.filter(noGps).length;

  /*
    Разбор выбранного агента — под таблицей, и на телефоне его не видно:
    строку нажали, а экран не сдвинулся. Подъезжаем к разбору, как только он
    загрузился.
  */
  const detailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selectedKpi && selectedAgentId !== null) detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selectedKpi, selectedAgentId]);

  const courierRows = couriersAsked.data ?? [];
  const delivered = courierRows.reduce((n, c) => n + c.delivered, 0);
  const failed = courierRows.reduce((n, c) => n + c.failed, 0);
  const assigned = delivered + failed;

  const settingsLabel = t("Настройка ЗП", "Oylik sozlash");
  const tabs = (
    <div role="group" aria-label={t("Кого смотрим", "Kimni ko'ramiz")} className={`seg${phone ? " seg-wide" : ""}`}>
      {([["agents", t("Агенты", "Agentlar")], ["couriers", t("Курьеры", "Kuryerlar")]] as const).map(([key, label]) => (
        <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>
      ))}
    </div>
  );
  /*
    «Настройка ЗП» — только тем, кто может её сохранить: внутри user.list и
    commission.setRate. Супервайзер видел кнопку, открывал пустой список и
    получал отказ на любую ставку.
  */
  const settings = (
    <>
      {canConfigureSalary && (
        <button type="button" className={`tool-btn${phone ? "" : " tool-btn-wide"}`} aria-pressed={showSalaryConfig} aria-label={settingsLabel} onClick={() => setShowSalaryConfig(!showSalaryConfig)}>
          <Settings size={phone ? 19 : 16} />{!phone && settingsLabel}
        </button>
      )}
    </>
  );

  return (
    <div className="page-stack">
      {phone ? (
        <div className="flex items-center gap-2">
          {tabs}
          {tab === "agents" && (
            <FiltersPanel phone count={territoryFilter === "all" ? 0 : 1} label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")} done={t("Показать", "Ko'rsatish")}
              onReset={() => setTerritoryFilter("all")} resetLabel={t("Сбросить", "Tozalash")}>
              <FilterGroup label={t("Территория", "Territoriya")}>
                {territoryOptions.map(o => <button key={o.value} type="button" className="pick-chip" aria-pressed={territoryFilter === o.value} onClick={() => setTerritoryFilter(o.value)}>{o.label}</button>)}
              </FilterGroup>
            </FiltersPanel>
          )}
          {settings}
        </div>
      ) : (
        <div className="tool-row">
          {tabs}
          {/* Территория отбирает агентов; у курьеров она ничего не меняла и только обещала. */}
          {tab === "agents" && <PremiumSelect value={territoryFilter} onChange={setTerritoryFilter} width="210px" aria-label={t("Территория", "Territoriya")} options={territoryOptions} />}
          <span className="flex-1" />
          {settings}
        </div>
      )}

      {canConfigureSalary && showSalaryConfig && <SalaryConfig t={t} />}

      {/* Сводка — под тех, кого смотрим: у курьера нет ни выручки, ни визитов, ни оценки по планам. */}
      {unanswered ?? (tab === "couriers" ? (
        <div className="tile-grid" data-n="6">
          <StatTile icon={Truck} color="indigo" label={t("Курьеров", "Kuryerlar")} value={courierRows.length} />
          <StatTile icon={PackageCheck} color="green" label={t("Довезено", "Yetkazildi")} value={delivered} />
          <StatTile icon={PackageX} color={failed > 0 ? "red" : "gray"} label={t("Сорвано", "Bajarilmadi")} value={failed} />
          {/* Доля — от ОБЩЕГО назначенного, а не средним по людям: средним курьер с двумя заявками весит столько же, сколько курьер с двумя сотнями. */}
          <StatTile icon={Target} color="teal" label={t("Доля успешных", "Muvaffaqiyat")} value={assigned > 0 ? `${Math.round((delivered / assigned) * 100)}%` : "—"}
            note={assigned > 0 ? undefined : t("нечего мерить", "o'lchash uchun narsa yo'q")} />
          <StatTile icon={Package} color="blue" label={t("Сумма довезённого", "Yetkazilgan summa")} value={<Amount value={courierRows.reduce((n, c) => n + c.deliveredAmount, 0)} short />} />
          <StatTile icon={Banknote} color="amber" label={t("Привезено денег", "Pul olib kelindi")} value={<Amount value={courierRows.reduce((n, c) => n + c.cashCollected, 0)} short />} />
        </div>
      ) : (
        <div className="tile-grid" data-n="6">
          <StatTile icon={Users} color="indigo" label={t("Агентов", "Agentlar")} value={filteredKpi.length} />
          <StatTile icon={Star} color="amber" label={t("Средний балл", "O'rtacha")} value={avgScore ?? "—"} />
          <StatTile icon={Banknote} color="green" label={t("Выручка", "Tushum")} value={<Amount value={totalRevenue} short />} />
          <StatTile icon={ShoppingCart} color="blue" label={t("Заказы", "Buyurtma")} value={totalOrders} />
          <StatTile icon={MapPin} color="orange" label={t("Визиты", "Tashrif")} value={totalVisits} />
          {/* Настоящий анти-фрод считает только карточка агента; список знает лишь, у кого нет следов. Так и пишем. */}
          <StatTile icon={MapPinOff} color={noGpsCount > 0 ? "red" : "gray"} label={t("Без GPS", "GPS yo'q")} value={noGpsCount}
            note={noGpsCount > 0 ? t(`${plural(noGpsCount, "агент", "агента", "агентов")} без следов`, "izsiz agentlar") : undefined} noteTone="warning" />
        </div>
      ))}

      {unanswered ? null : tab === "couriers" ? (
        <CourierTable rows={courierRows} selectedId={selectedCourierId}
          onSelect={id => setSelectedCourierId(selectedCourierId === id ? null : id)} fmt={fmt} t={t} />
      ) : (
        <AgentKpiTable rows={filteredKpi} selectedId={selectedAgentId} onSelect={onSelect} forecastBy={forecastBy} fmt={fmt} t={t} lang={lang} />
      )}

      {detailLoading && <Waiting />}
      {tab === "agents" && selectedKpi && (
        <div ref={detailRef} style={{ scrollMarginTop: 72 }}>
          <h2 className="detail-title">{selectedKpi.agentName}</h2>
          <AgentKpiView kpi={selectedKpi} salary={selectedSalary} fmt={fmt} t={t} lang={lang} />
        </div>
      )}

      {tab === "couriers" && selectedCourierId !== null && (
        courierDetailLoading ? <Waiting /> : courierDetail ? (
          <div>
            <h2 className="detail-title">{courierDetail.stats.courierName}</h2>
            {/* Показатели и оплата — тем же видом, что курьер видит у себя: два разных вида одних чисел разошлись бы через месяц. */}
            <div className="page-stack">
              <CourierKpiView stats={courierDetail.stats} salary={courierDetail.salary} fmt={fmt} t={t} />
              <SectionCard icon={CalendarDays} color="indigo" title={t("Ход по дням", "Kunlar bo'yicha")}>
                <CourierDaysChart days={courierDetail.daily} t={t} />
              </SectionCard>
            </div>
          </div>
        ) : null
      )}
    </div>
  );
}
