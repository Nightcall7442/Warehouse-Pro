import { useMemo, useRef, useState, type CSSProperties } from "react";
import { CalendarPlus, ExternalLink, MapPinOff, Store, TrendingDown, Wallet } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useUrlState, urlNumber } from "@/hooks/useUrlState";
import { exportToExcel } from "@/lib/excel";
import { canOperate } from "@/lib/permissions";
import type { PageAction } from "@/components/ActionBar";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { areaReasonText, areaStatusLabel, areaTitle, shopStateLabel, SALES_MAP_RULES, type SalesArea } from "@contracts/sales-map";
import { lightColorLabel, lightReasonText } from "@contracts/shop-light";
import { isNoOrderReason, noOrderReasonText } from "@contracts/no-order-reason";
import { ReportBar, ReportTile, ReportTiles } from "./ReportPeriod";
import { dmy, useReportPeriod } from "./report-period";
import { MapAction, SalesMapAreas } from "./SalesMapAreas";
import { SalesMapPlanModal } from "./SalesMapPlanModal";
import { SalesMapNoGps, SalesMapSilent, SilentWhy } from "./SalesMapSilent";
import { SalesMapView } from "./SalesMapView";
import { pctSigned, plainMoney, nb, STATE_DOT, type PlanTarget } from "./sales-map-text";

/*
  «Карта» — раздел «Отчётов»: где покупают, где пусто, куда отправить агента.

  Сверху — карта: магазин кружком, размер — выручка за период, цвет — что с
  ним (заказывает / перестал / не заказывает). Ниже — ради чего раздел
  открывают: районы по порядку «куда ехать первым» с причиной словами и
  действием рядом (показать на карте, открыть магазины района, поставить
  визиты агенту), замолчавшие магазины со светофором и последней причиной
  «без заказа», магазины без координат — со ссылкой туда, где их ставят.

  Правила — contracts/sales-map.ts, деньги — по правилу выручки отчётов
  (services/sales-map.ts). Период, агент и территория — в адресе:
  ?tab=map&from=…&to=…&agent=…&territory=… открывается тем же.

  Визиты ставит agent.createPlans — тот же пакетный вызов, что у планов
  супервайзера; открыт директору и супервайзеру, офису кнопки нет.
*/

export function SalesMapTab({ hub }: { hub?: PageAction }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { user } = useAuth();
  // agent.createPlans — supervisorQuery: директор и супервайзер.
  const canPlan = user?.role === "ceo" || user?.role === "supervisor";
  // Координаты правит карточка магазина — shop.update, operatorQuery: директор и офис.
  const canFixGps = canOperate(user?.role);
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const period = useReportPeriod();
  const { from, to } = period;
  const [agentId, setAgentId] = useUrlState("agent", undefined, urlNumber);
  const [territoryId, setTerritoryId] = useUrlState("territory", undefined, urlNumber);

  const q = trpc.reports.salesMap.useQuery({ from, to, agentId, territoryId });
  const { data: agents } = trpc.agent.listAgents.useQuery();
  const { data: territories } = trpc.territory.list.useQuery();
  const r = q.data;

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ key: number; bounds: [[number, number], [number, number]] } | null>(null);
  const [plan, setPlan] = useState<PlanTarget | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);

  const areaByKey = useMemo(() => new Map((r?.areas ?? []).map(a => [a.key, a])), [r]);
  const titleOf = (key: string) => { const a = areaByKey.get(key); return a ? areaTitle(a, lang) : "—"; };
  const selected = r && selectedId != null ? r.points.find(p => p.id === selectedId) ?? null : null;
  const selectedSilent = r && selectedId != null ? r.silent.find(s => s.id === selectedId) ?? null : null;
  const money = (n: number) => (phone ? fmt(n, true) : fmt(n));

  const agentOptions = useMemo(() => [
    { value: "", label: t("Все агенты", "Barcha agentlar") },
    ...(agents ?? []).map(a => ({ value: String(a.id), label: a.name ?? `#${a.id}` })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [agents, lang]);
  const territoryOptions = useMemo(() => [
    { value: "", label: t("Все территории", "Barcha hududlar") },
    ...(territories ?? []).map(x => ({ value: String(x.id), label: x.name })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [territories, lang]);

  const showOnMap = (a: SalesArea) => {
    if (!a.bounds) return;
    setFocus(f => ({ key: (f?.key ?? 0) + 1, bounds: a.bounds! }));
    mapBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  /** «На карте» у магазина: выбрать его и подвести карту к нему. */
  const showShop = (id: number) => {
    const p = r?.points.find(x => x.id === id);
    setSelectedId(id);
    if (p) setFocus(f => ({ key: (f?.key ?? 0) + 1, bounds: [[p.lat, p.lng], [p.lat, p.lng]] }));
    mapBox.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const planArea = (a: SalesArea) => setPlan({ title: areaTitle(a, lang), agentId: a.suggestedAgentId, silentIds: a.silentShopIds, idleIds: a.idleShopIds });
  const planShop = (s: { id: number; name: string; agentId: number | null }) => setPlan({ title: s.name, agentId: s.agentId, silentIds: [s.id], idleIds: [] });

  const exportAreas = () => {
    if (!r) return;
    const kindRu: Record<SalesArea["kind"], string> = { territory: "Территория", district: "Район из карточки", grid: "Квартал по координатам", none: "—" };
    void exportToExcel(r.areas.map((a, i) => ({
      "№": i + 1,
      "Район": areaTitle(a, "ru"),
      "Вид": kindRu[a.kind],
      "Агенты": a.agents.map(x => x.name).join(", "),
      "Магазинов": a.shops,
      "Заказывают": a.buying,
      "Перестали заказывать": a.silent,
      "Не заказывают": a.idle,
      "Без координат": a.noGps,
      "Выручка": a.revenue,
      "Прошлый период": a.prevRevenue,
      "Изменение, %": a.changePct ?? "",
      "Что делать": areaStatusLabel(a.status, "ru"),
      "Почему": a.reasons.map(x => areaReasonText(x, "ru", plainMoney)).join("; "),
    })), `karta-rayony-${r.from}_${r.to}`, "Районы",
    `Карта продаж: районы ${dmy(r.from)} — ${dmy(r.to)} (прошлый период ${dmy(r.prevFrom)} — ${dmy(r.prevTo)})`,
    { sum: ["Магазинов", "Заказывают", "Перестали заказывать", "Не заказывают", "Без координат", "Выручка", "Прошлый период"] });
  };
  const exportSilent = () => {
    if (!r) return;
    void exportToExcel(r.silent.map((s, i) => ({
      "№": i + 1,
      "Магазин": s.name,
      "Район": areaByKey.get(s.areaKey) ? areaTitle(areaByKey.get(s.areaKey)!, "ru") : "",
      "Агент": s.agentName ?? "",
      "Выручка в прошлом периоде": s.prevRevenue,
      "Последний заказ": s.lastOrderDay ? dmy(s.lastOrderDay) : "",
      "Светофор": s.light ? lightColorLabel(s.light.color, "ru") : "",
      "Почему": s.light ? s.light.reasons.map(x => lightReasonText(x, "ru", plainMoney)).join("; ") : "",
      "Последний визит без заказа": s.lastNoOrder
        ? `${noOrderReasonText(isNoOrderReason(s.lastNoOrder.reason) ? s.lastNoOrder.reason : null, s.lastNoOrder.note, "ru")} (${dmy(s.lastNoOrder.date)})` : "",
    })), `karta-perestali-${r.from}_${r.to}`, "Перестали заказывать",
    `Перестали заказывать ${dmy(r.from)} — ${dmy(r.to)}: за ${SALES_MAP_RULES.SILENT_LOOKBACK_DAYS} дней до периода заказывали, в периоде — нет`,
    { sum: ["Выручка в прошлом периоде"] });
  };

  return (
    <div className="page-stack" data-testid="sales-map-report">
      <ReportBar period={period} t={t} testid="sales-map" hub={hub}>
        <div className="report-pick">
          <PremiumSelect value={agentId != null ? String(agentId) : ""} onChange={v => { setAgentId(v ? Number(v) : undefined); setSelectedId(null); }}
            options={agentOptions} aria-label={t("Агент", "Agent")} width="100%" />
        </div>
        <div className="report-pick">
          <PremiumSelect value={territoryId != null ? String(territoryId) : ""} onChange={v => { setTerritoryId(v ? Number(v) : undefined); setSelectedId(null); }}
            options={territoryOptions} aria-label={t("Территория", "Hudud")} width="100%" />
        </div>
      </ReportBar>

      {q.isError ? <QueryErrorFallback onRetry={() => void q.refetch()} /> : !r ? (
        <>
          <ReportTiles />
          <div className="kpi-hero animate-pulse" style={{ height: phone ? 340 : 460, borderRadius: 22 }} />
        </>
      ) : r.totals.shops === 0 ? (
        <div className="report-panel"><p className="report-empty">
          {agentId != null || territoryId != null
            ? t("Под этот отбор не попал ни один магазин", "Bu tanlovga birorta ham do'kon tushmadi")
            : t("В справочнике пока нет магазинов", "Ma'lumotnomada hali do'konlar yo'q")}
        </p></div>
      ) : (
        <>
          {/* ── Итоги ── */}
          <ReportTiles testid="sales-map-totals">
            <ReportTile testid="sales-map-tile-revenue" label={t("Выручка за период", "Davr tushumi")} value={money(r.totals.revenue)}
              icon={<Wallet size={18} />} tone="var(--kpi-amber)"
              sub={r.totals.changePct != null
                ? t(`${pctSigned(r.totals.changePct)} к прошлому периоду`, `o'tgan davrga ${pctSigned(r.totals.changePct)}`)
                : t("в прошлом периоде продаж не было", "o'tgan davrda sotuv bo'lmagan")} />
            <ReportTile testid="sales-map-tile-buying" label={t("Заказывают", "Buyurtma beradi")} value={`${r.totals.buying} / ${r.totals.shops}`}
              icon={<Store size={18} />} tone="var(--kpi-green)"
              sub={t(`не заказывают ${r.totals.idle}`, `buyurtma bermaydi: ${r.totals.idle}`)} />
            <ReportTile testid="sales-map-tile-silent" label={t("Перестали заказывать", "To'xtatganlar")} value={String(r.totals.silent)}
              icon={<TrendingDown size={18} />} tone="var(--kpi-red)"
              sub={r.totals.silentLost > 0
                ? t(`в прошлом периоде дали ${money(r.totals.silentLost)}`, `o'tgan davrda ${money(r.totals.silentLost)} bergan`)
                : t(`заказывали за ${SALES_MAP_RULES.SILENT_LOOKBACK_DAYS} дн. до периода`, `davrdan oldingi ${SALES_MAP_RULES.SILENT_LOOKBACK_DAYS} kunda buyurtma bergan`)} />
            <ReportTile testid="sales-map-tile-nogps" label={t("Без координат", "Koordinatasiz")} value={String(r.totals.noGps)}
              icon={<MapPinOff size={18} />} tone="var(--kpi-blue)"
              sub={r.totals.noGps > 0 ? t("на карте их нет — список ниже", "xaritada yo'q — ro'yxat pastda") : t("все магазины на карте", "barcha do'konlar xaritada")} />
          </ReportTiles>

          {/* ── Карта ── */}
          <section ref={mapBox} className="report-panel report-map">
            <SalesMapView points={r.points} fitKey={`${from}|${to}|${agentId ?? ""}|${territoryId ?? ""}`} focus={focus}
              selectedId={selectedId} onSelect={setSelectedId} phone={phone} height={phone ? 340 : "clamp(380px, 56vh, 560px)"} t={t} />
            <div className="report-legend" data-testid="sales-map-legend">
              {(["buying", "silent", "idle"] as const).map(s => (
                <span key={s} data-state={s} style={{ "--dot": STATE_DOT[s] } as CSSProperties}><i aria-hidden />{shopStateLabel(s, lang)}</span>
              ))}
              <small>{t("Размер кружка — выручка за период", "Doira kattaligi — davr tushumi")}</small>
              {r.points.length === 0 && (
                <b style={{ color: "var(--color-warning-text)" }}>{t("Ни у одного магазина нет координат", "Birorta do'konda koordinata yo'q")}</b>
              )}
            </div>
            {selected && (
              <div className="report-picked" data-testid="sales-map-selected">
                <div className="min-w-0" style={{ flex: "1 1 260px" }}>
                  <span className="report-dot" style={{ "--dot": STATE_DOT[selected.state] } as CSSProperties}><b style={{ fontSize: 15 }}>{selected.name}</b></span>
                  <p>{shopStateLabel(selected.state, lang)} · {titleOf(selected.areaKey)}{selected.agentName ? ` · ${selected.agentName}` : ""}</p>
                  <p>
                    <span style={{ whiteSpace: "nowrap" }}>{t("За период", "Davrda")}: <b>{fmt(selected.revenue)}</b></span>
                    {" · "}
                    <span style={{ whiteSpace: "nowrap" }}>{t("до него", "undan oldin")}: {fmt(selected.prevRevenue)}</span>
                    {selected.lastOrderDay && <>{" · "}<span style={{ whiteSpace: "nowrap" }}>{t("последний заказ", "oxirgi buyurtma")} {dmy(selected.lastOrderDay)}</span></>}
                  </p>
                  {selectedSilent && <p><SilentWhy s={selectedSilent} lang={lang} t={t} /></p>}
                </div>
                <div className="report-acts" style={{ margin: 0 }}>
                  <MapAction to={`/shops/${selected.id}`} icon={<ExternalLink size={15} aria-hidden />} label={t("Открыть", "Ochish")} />
                  {canPlan && <MapAction onClick={() => planShop(selected)} icon={<CalendarPlus size={15} aria-hidden />} label={t("Визит", "Tashrif")} />}
                </div>
              </div>
            )}
          </section>

          <SalesMapAreas areas={r.areas} prevFrom={r.prevFrom} prevTo={r.prevTo} canPlan={canPlan}
            onShow={showOnMap} onPlan={planArea} onExport={exportAreas} lang={lang} t={t} />
          <SalesMapSilent silent={r.silent} titleOf={titleOf} canPlan={canPlan}
            onShow={showShop} onPlan={planShop} onExport={exportSilent} lang={lang} t={t} />
          {r.totals.noGps > 0 && <SalesMapNoGps shops={r.noGps} total={r.totals.noGps} titleOf={titleOf} canFix={canFixGps} t={t} />}

          {r.outside && (
            <p className="report-hint" data-testid="sales-map-outside">
              {t(`Ещё ${nb(fmt(r.outside.revenue))} за период — продажи магазинов, убранных в архив; на карте их нет, в P&L они есть.`,
                 `Davrda yana ${nb(fmt(r.outside.revenue))} — arxivga olingan do'konlar savdosi; xaritada yo'q, P&L da bor.`)}
            </p>
          )}
        </>
      )}

      {plan && <SalesMapPlanModal target={plan} onClose={() => setPlan(null)} t={t} />}
    </div>
  );
}
