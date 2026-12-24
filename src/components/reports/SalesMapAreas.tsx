import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router";
import { CalendarPlus, Crosshair, FileDown, Store } from "lucide-react";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { RowCard } from "@/components/RowCard";
import { areaReasonText, areaStatusLabel, areaTitle, SALES_MAP_RULES, type SalesArea, type SalesAreaStatus } from "@contracts/sales-map";
import { dmy } from "./report-period";
import { areaShopsLink, changeColor, changeLabel, nb, STATUS_PILL } from "./sales-map-text";

/** Действие в строке: зона касания 40 точек, слово рядом со значком. */
export function MapAction({ onClick, to, icon, label, testid }: { onClick?: () => void; to?: string; icon: ReactNode; label: string; testid?: string }) {
  return to
    ? <Link to={to} className="row-btn" data-testid={testid}>{icon}{label}</Link>
    : <button type="button" onClick={onClick} className="row-btn" data-testid={testid}>{icon}{label}</button>;
}

const StatusPill = ({ status, lang }: { status: SalesAreaStatus; lang: string }) => (
  <span className="state-pill" style={{ "--pill": STATUS_PILL[status] } as CSSProperties}>{areaStatusLabel(status, lang)}</span>
);

/** «Куда отправить агента»: районы по порядку, с причиной словами и действием рядом. */
export function SalesMapAreas({ areas, prevFrom, prevTo, canPlan, onShow, onPlan, onExport, lang, t }: {
  areas: SalesArea[]; prevFrom: string; prevTo: string; canPlan: boolean;
  onShow: (a: SalesArea) => void; onPlan: (a: SalesArea) => void; onExport: () => void;
  lang: string; t: (ru: string, uz: string) => string;
}) {
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const [shown, setShown] = useState(phone ? 8 : 20);

  const people = (a: SalesArea) => (
    <span className="block" style={a.agents.length ? undefined : { color: "var(--color-warning-text)" }}>
      {a.agents.length
        ? a.agents.slice(0, 2).map(x => x.name).join(", ") + (a.agents.length > 2 ? ` +${a.agents.length - 2}` : "")
        : t("Агент не закреплён", "Agent biriktirilmagan")}
    </span>
  );
  const counts = (a: SalesArea) => (
    <span className="block">
      {nb(t(`Магазинов ${a.shops}:`, `Do'konlar ${a.shops}:`))} {nb(t(`заказывают ${a.buying},`, `buyurtma beradi ${a.buying},`))} {nb(t(`перестали ${a.silent},`, `to'xtatgan ${a.silent},`))} {nb(t(`не заказывают ${a.idle}`, `bermaydi ${a.idle}`))}
    </span>
  );
  const reasons = (a: SalesArea) => (
    <div className="report-why">{a.reasons.map((x, i) => <p key={i}>{areaReasonText(x, lang, n => nb(fmt(n)))}</p>)}</div>
  );
  const actions = (a: SalesArea) => {
    const link = areaShopsLink(a);
    const canPlanHere = canPlan && a.silentShopIds.length + a.idleShopIds.length > 0;
    if (!a.bounds && !link && !canPlanHere) return null;
    return (
      <div className="report-acts">
        {a.bounds && <MapAction onClick={() => onShow(a)} icon={<Crosshair size={15} aria-hidden />} label={t("На карте", "Xaritada")} />}
        {link && <MapAction to={link} icon={<Store size={15} aria-hidden />} label={t("Магазины", "Do'konlar")} />}
        {canPlanHere && <MapAction onClick={() => onPlan(a)} icon={<CalendarPlus size={15} aria-hidden />} label={t("Визиты", "Tashriflar")} testid="sales-map-plan-area" />}
      </div>
    );
  };
  const change = (a: SalesArea) => <b style={{ fontWeight: 700, color: changeColor(a.changePct) }}>{a.changePct == null ? "—" : changeLabel(a.changePct)}</b>;

  return (
    <section className="report-panel" data-testid="sales-map-areas">
      <div className="report-head" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div className="min-w-0">
          <h3>{t("Куда отправить агента", "Agentni qayerga yuborish")}</h3>
          <p style={{ margin: "3px 0 0" }}>
            {t(`Сначала районы, где деньги уходят. Прошлый период — с ${dmy(prevFrom)} по ${dmy(prevTo)}.`, `Avval pul ketayotgan hududlar. O'tgan davr — ${dmy(prevFrom)} dan ${dmy(prevTo)} gacha.`)}
          </p>
        </div>
        <button type="button" onClick={onExport} disabled={areas.length === 0} className={"tool-btn" + (phone ? "" : " tool-btn-wide")} aria-label="Excel">
          <FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}
        </button>
      </div>
      {phone ? (
        <div className="list-flat" data-testid="sales-map-areas-table">
          {areas.slice(0, shown).map(a => (
            <RowCard key={a.key} testId="sales-map-area" title={areaTitle(a, lang)}
              value={<>{fmt(a.revenue)}<small>{change(a)}</small></>}
              note={<>{people(a)}{counts(a)}<span className="block">{t(`до периода ${fmt(a.prevRevenue)}`, `davrdan oldin ${fmt(a.prevRevenue)}`)}</span></>}>
              <StatusPill status={a.status} lang={lang} />
              {reasons(a)}
              {actions(a)}
            </RowCard>
          ))}
        </div>
      ) : (
        <table className="report-table" data-top data-testid="sales-map-areas-table">
          <thead><tr>
            <th>{t("Район", "Hudud")}</th>
            {!tablet && <th>{t("Магазины", "Do'konlar")}</th>}
            <th className="num">{t("Выручка", "Tushum")}</th>
            {!tablet && <th className="num">{t("К прошлому", "O'tganga")}</th>}
            <th data-gap>{t("Что делать", "Nima qilish")}</th>
          </tr></thead>
          <tbody>
            {areas.slice(0, shown).map(a => (
              <tr key={a.key} data-testid="sales-map-area" data-status={a.status}>
                <td><b>{areaTitle(a, lang)}</b><small>{people(a)}{tablet && counts(a)}</small></td>
                {!tablet && (
                  <td>
                    <b>{a.shops}</b>
                    <small style={{ whiteSpace: "nowrap" }} title={t("заказывают · перестали · не заказывают", "buyurtma beradi · to'xtatgan · bermaydi")}>
                      <span style={{ color: "var(--color-success-text)" }}>{a.buying}</span>
                      {" · "}<span style={{ color: a.silent ? "var(--color-danger-text)" : undefined }}>{a.silent}</span>
                      {" · "}{a.idle}
                    </small>
                  </td>
                )}
                <td className="num"><b style={{ fontWeight: 700 }}>{fmt(a.revenue)}</b>{tablet && <small>{change(a)}<br />{t("до", "oldin")} {fmt(a.prevRevenue)}</small>}</td>
                {!tablet && <td className="num">{change(a)}<small>{fmt(a.prevRevenue)}</small></td>}
                <td data-gap style={{ width: tablet ? "54%" : "42%" }}><StatusPill status={a.status} lang={lang} />{reasons(a)}{actions(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {areas.length > shown && (
        <button type="button" onClick={() => setShown(n => n + 20)} className="neo-btn tap report-more">
          {t(`Показать ещё (осталось ${areas.length - shown})`, `Yana ko'rsatish (qoldi ${areas.length - shown})`)}
        </button>
      )}
      <p className="report-hint" style={{ marginTop: 16 }}>
        {t(`Магазины: заказывают · перестали · не заказывают. «Перестали» — заказывали за ${SALES_MAP_RULES.SILENT_LOOKBACK_DAYS} дней до периода, в периоде — нет. Район — территория; без неё — район из карточки магазина; без него — квартал около 2 км по координатам.`,
           `Do'konlar: buyurtma beradi · to'xtatgan · bermaydi. «To'xtatgan» — davrdan oldingi ${SALES_MAP_RULES.SILENT_LOOKBACK_DAYS} kunda buyurtma bergan, davrda — yo'q. Hudud — hudud (territoriya); bo'lmasa — do'kon kartasidagi tuman; u ham bo'lmasa — koordinatalar bo'yicha ~2 km kvartal.`)}
      </p>
    </section>
  );
}
