import { useState, useCallback, useMemo } from "react";
import { FileDown, Wallet } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { exportToExcel } from "@/lib/excel";
import { plural } from "@/lib/plural";
import { PageHead } from "@/components/PageHead";
import { KpiIcon } from "@/components/KpiIcon";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { AgentKpiView } from "@/components/kpi/AgentKpiView";
import { CourierKpiView } from "@/components/kpi/CourierKpiView";
import { TeamKpiView } from "@/components/kpi/TeamKpiView";
import { Waiting } from "@/components/kpi/parts";
import { PERIODS, noGps, periodText, type KpiPeriod } from "@/components/kpi/kpi-types";

/*
  Показатели: агент видит себя, курьер — свои доставки, руководитель — команду.
  Части страницы лежат в components/kpi: здесь — кто смотрит, что спросить у
  сервера и какой вид показать.
*/
export default function AgentKpi() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);
  const phone = useIsMobile();
  const [period, setPeriod] = useState<KpiPeriod>("month");
  const { user } = useAuth();

  const isSupervisor = user?.role === "ceo" || user?.role === "operator" || user?.role === "supervisor";
  /*
    Курьер видит свой экран, а не агентский.

    Раньше он попадал в ветку «не начальник», и страница запрашивала ему
    агентский KPI и зарплату. Оба запроса курьеру отвечали отказом, и пункт
    «KPI» в его панели всегда вёл в «не удалось загрузить».

    Пустить его в агентский вид было бы не лучше: там визиты, заказы,
    средний чек, возвраты и магазины — у курьера всего этого нет, он увидел
    бы экран нулей. Считать ему есть что своё: доставки и собранные деньги,
    и то и другое расчёт уже берёт по нему самому.

    Зарплату ему теперь считают по-своему — фиксированной суммой за каждую
    довезённую заявку, а не процентом от оформленного. Раньше запрос был
    отключён именно потому, что агентский расчёт давал «оклад и три нуля».
  */
  const isCourier = user?.role === "courier";
  /*
    Оператор приравнен к директору — решение владельца.

    По правам он теперь видит то же, что руководитель: список агентов и
    разбор по каждому. А своя зарплата у него фиксированная: комиссия
    считается процентом от заказов, которые человек ОФОРМИЛ, а оператор их
    не оформляет — и комиссия выходит нулём сама собой. Значит его
    итог равен окладу, который заведён ему в плановой сумме.

    Показать оклад нужно отдельно: страница считает оператора начальником, и
    в этой ветке своя зарплата не запрашивалась вовсе — он не видел её ни
    здесь, ни где-либо ещё.
  */
  const isOperator = user?.role === "operator";

  /*
    Курьеру агентский расчёт не запрашивается: все его строки — визиты, планы,
    выручка, средний чек — меряют оформление заказов, которых у курьера нет.
    Ответ был бы полон нулей, и оценка «F» к работе человека отношения не
    имеет. Свои числа он берёт из courierKpi.
  */
  const mine = trpc.kpi.agentKpi.useQuery({ period }, { enabled: !isSupervisor && !isCourier });
  const team = trpc.kpi.agentList.useQuery({ period }, { enabled: isSupervisor });
  const myKpi = mine.data, agentList = team.data;
    /*
    Курьеру зарплата теперь считается и показывается.

    Запрос был отключён именно для него — и не зря: агентский расчёт давал ему
    «оклад и три нуля», потому что комиссия считается процентом от заказов,
    которые человек ОФОРМИЛ, а курьер их не оформляет. Теперь у него свой
    расчёт: фиксированная сумма за каждую довезённую заявку.
  */
  const { data: mySalary } = trpc.kpi.salary.useQuery({ period }, { enabled: !isSupervisor || isOperator });
  const rides = trpc.kpi.courierKpi.useQuery({ period }, { enabled: isCourier });
  const courierStats = rides.data;

  const [selectedAgentId, setSelectedAgentId] = useState<number | null>(null);
  const { data: selectedKpi, isLoading: detailLoading } = trpc.kpi.agentDetail.useQuery(
    { agentId: selectedAgentId!, period },
    { enabled: isSupervisor && selectedAgentId !== null },
  );
  /*
    Зарплата выбранного агента — его, а не того, кто смотрит. Здесь стоял
    запрос `salary` без agentId: под именем агента показывался оклад
    руководителя. Оператору чужую зарплату не показываем — как в ведомости.
  */
  const canSeeSalary = user?.role === "ceo" || user?.role === "supervisor";
  const { data: selectedSalary } = trpc.kpi.salaryOf.useQuery(
    { agentId: selectedAgentId!, period },
    { enabled: isSupervisor && canSeeSalary && selectedAgentId !== null },
  );

  const allKpi = useMemo(() => agentList ?? [], [agentList]);
  /*
    Главный ответ страницы. Не пришёл — говорим об этом: без связи курьер
    читал «Довезено 0 · привезено 0 сум», директор — «0 агентов, выручка 0»,
    а агент смотрел на пустой лист.
  */
  const main = isSupervisor ? team : isCourier ? rides : mine;

  const handleExport = useCallback(async () => {
    // Роль проверяется молча — кнопки у агента и нет вовсе. А вот пустой
    // список отдаётся выгрузке: она объяснит его словами.
    if (!isSupervisor) return;
    const rows = (allKpi ?? []).map((a, i) => ({
      "#": i + 1, "Агент": a.agentName, "Балл": a.kpiScore, "Грейд": a.kpiGrade,
      "Заказы": a.orderCount, "Выручка": a.revenue,
      "Визиты": a.visitedPlans, "Визитов в плане": a.totalPlans, "Без GPS": noGps(a) ? "да" : "нет",
    }));
    // «KPI month» — ключ программы, а не слово человека.
    await exportToExcel(rows, `kpi-agents-${period}`, "KPI Агентов", `KPI агентов: ${PERIODS.find(p => p.value === period)?.ru.toLowerCase() ?? period}`,
      { sum: ["Заказы", "Выручка", "Визиты", "Визитов в плане"] });
  }, [allKpi, isSupervisor, period]);

  const title = isSupervisor ? t("KPI Агентов", "Agentlar KPI") : isCourier ? t("Мои доставки", "Yetkazishlarim") : t("KPI Агента", "Agent KPI");
  const count = allKpi.length;
  const subtitle = isSupervisor ? agentList && t(`${count} ${plural(count, "агент", "агента", "агентов")}`, `${count} agent`) : isCourier ? courierStats?.courierName : myKpi?.agentName;

  return (
    <div className="page-stack">
      <PageHead quiet title={title} subtitle={subtitle} actions={
        <>
          <div role="group" aria-label={t("Период", "Davr")} className="range-pills" data-fill={phone || undefined}>
            {PERIODS.map(p => (
              <button key={p.value} type="button" onClick={() => setPeriod(p.value)} aria-pressed={period === p.value}
                className={"range-pill tap" + (period === p.value ? " active" : "")}>
                {lang === "uz" ? p.uz : p.ru}
              </button>
            ))}
          </div>
          {isSupervisor && allKpi.length > 0 && (
            <button type="button" onClick={handleExport} className={`tool-btn${phone ? "" : " tool-btn-wide"}`} aria-label="Excel">
              <FileDown size={phone ? 19 : 16} aria-hidden />{!phone && "Excel"}
            </button>
          )}
        </>
      } />

      {main.isLoading ? <Waiting /> : main.isLoadingError ? <QueryErrorFallback onRetry={() => void main.refetch()} /> : isCourier ? (
        /*
          Агентский вид показывал курьеру визиты, планы, выручку и оценку «F» —
          всё это меряет оформление заказов, которых он не оформляет. Он не
          работал плохо: его мерили не тем.
        */
        <CourierKpiView
          stats={courierStats ?? { delivered: 0, failed: 0, returned: 0, deliveredAmount: 0, cashCollected: 0, successRate: 0 }}
          salary={mySalary ?? null}
          fmt={fmt}
          t={t}
        />
      ) : isSupervisor ? (
        <>
          {/* Оклад оператора. Показываем, только когда он заведён: карточка
              с нулём выдавала бы за настоящую цифру то, что просто не
              заполнено, — а заводится оклад плановой суммой по сотруднику. */}
          {isOperator && mySalary && mySalary.totalSalary > 0 && (
            <div className="hint">
              <KpiIcon icon={Wallet} color="green" size={40} iconSize={19} />
              <div className="flex-1 min-w-0">
                <p className="hint-title">{t("Мой оклад", "Mening maoshim")}</p>
                <p className="hint-text">{periodText(mySalary.period)}</p>
              </div>
              <b data-testid="operator-salary" className="card-figure" style={{ color: "var(--color-primary-text)" }}>{fmt(mySalary.totalSalary)}</b>
            </div>
          )}
          <TeamKpiView kpi={allKpi} period={period} selectedKpi={selectedKpi ?? null} selectedSalary={selectedSalary} detailLoading={detailLoading} onSelect={setSelectedAgentId} selectedAgentId={selectedAgentId} fmt={fmt} t={t} lang={lang} />
        </>
      ) : myKpi ? (
        <AgentKpiView kpi={myKpi} salary={mySalary} self fmt={fmt} t={t} lang={lang} />
      ) : null}
    </div>
  );
}
