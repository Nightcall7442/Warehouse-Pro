import type { CSSProperties, KeyboardEvent } from "react";
import { Users } from "lucide-react";
import type { Lang } from "@/i18n";
import { Amount } from "@/components/Amount";
import { RowCard } from "@/components/RowCard";
import { ForecastCell } from "@/components/plans/PlanForecast";
import { FORECAST_TONE_COLOR, type ForecastLine } from "@contracts/plan-forecast";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { plural } from "@/lib/plural";
import { GRADES, noGps, pct, type AgentListEntry, type Fmt, type Tr } from "./kpi-types";

/**
 * Агенты: место, балл, заказы, выручка, визиты, прогноз месяца, след GPS.
 *
 * На телефоне — карточками в три строки, на планшете счётные колонки сложены
 * под имя: семь колонок шириной 766 точек обрезались справа, и прогноза с GPS
 * там не было видно вовсе.
 */
export function AgentKpiTable({ rows, selectedId, onSelect, forecastBy, fmt, t, lang }: {
  rows: AgentListEntry[]; selectedId: number | null; onSelect: (id: number | null) => void;
  forecastBy: Map<number, ForecastLine>; fmt: Fmt; t: Tr; lang: Lang;
}) {
  const phone = useIsMobile();
  const tablet = useIsTablet();

  if (rows.length === 0) return (
    <div className="empty-card"><Users size={28} aria-hidden /><p>{t("Агентов в этом отборе нет", "Bu tanlovda agentlar yo'q")}</p></div>
  );

  const toggle = (id: number) => onSelect(selectedId === id ? null : id);
  // «0/0» — не результат, а отсутствие плана: визитов не назначали, и сравнивать не с чем.
  const visits = (a: AgentListEntry) => a.totalPlans > 0 ? `${a.visitedPlans}/${a.totalPlans}` : "—";
  // Красное «N (100%)» было приговором за выключенный GPS. Серая подпись говорит ровно то, что известно.
  const gps = (a: AgentListEntry) => noGps(a) ? t("нет GPS", "GPS yo'q") : a.gpsPings > 0 ? t("есть", "bor") : "—";
  const orders = (a: AgentListEntry) => t(`${a.orderCount} ${plural(a.orderCount, "заказ", "заказа", "заказов")}`, `${a.orderCount} ta buyurtma`);
  const summary = (a: AgentListEntry) => [orders(a), `${t("визиты", "tashrif")} ${visits(a)}`, noGps(a) && gps(a)].filter(Boolean).join(" · ");

  /*
    Есть ли что мерить. Ни заказов, ни планов — человеку ничего не назначали
    или он не начинал: балл от нулей выходит «15 · F», красная плашка и
    приговор работе, которой не было.
  */
  const score = (a: AgentListEntry) => {
    const measurable = a.orderCount > 0 || a.totalPlans > 0;
    const grade = GRADES[a.kpiGrade] ?? GRADES.F;
    return measurable
      ? <span className="state-pill" data-plain="" style={{ "--pill": grade.color } as CSSProperties}><b>{Math.round(a.kpiScore)}</b> {a.kpiGrade}</span>
      : <span className="state-pill" data-plain="">{t("нет данных", "ma'lumot yo'q")}</span>;
  };

  if (phone) return (
    <div className="list-stack">
      {rows.map((a, i) => {
        const line = forecastBy.get(a.agentId);
        return (
          <RowCard key={a.agentId} testId="kpi-agent-card" selected={selectedId === a.agentId} onClick={() => toggle(a.agentId)}
            lead={<span className="row-letter" data-quiet={i > 2 || undefined}>{i + 1}</span>}
            title={a.agentName} value={a.revenue > 0 ? <Amount value={a.revenue} short /> : "—"} note={summary(a)}>
            {score(a)}
            {line && (
              <span className="state-pill" data-plain="" style={{ "--pill": FORECAST_TONE_COLOR[line.tone] } as CSSProperties}>
                {t("прогноз", "prognoz")} {fmt(line.forecast, true)}{line.forecastPct != null && ` · ${pct(line.forecastPct)}`}
              </span>
            )}
          </RowCard>
        );
      })}
    </div>
  );

  const right = { textAlign: "right" as const };
  const onKey = (e: KeyboardEvent, id: number) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(id); } };
  return (
    <div className="table-card">
      <table className="orders-table" data-tight={tablet || undefined}>
        <thead>
          <tr>
            <th style={{ width: 52 }} aria-label={t("Место", "O'rin")} />
            <th style={{ textAlign: "left" }}>{t("Агент", "Agent")}</th>
            <th style={{ textAlign: "left" }}>{t("Балл", "Ball")}</th>
            {!tablet && <th style={right}>{t("Заказы", "Buyurtma")}</th>}
            <th style={right}>{t("Выручка", "Tushum")}</th>
            {!tablet && <th style={right}>{t("Визиты", "Tashrif")}</th>}
            <th style={right}>{t("Прогноз месяца", "Oy prognozi")}</th>
            {!tablet && <th style={right}>GPS</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((a, i) => (
            <tr key={a.agentId} data-selected={selectedId === a.agentId || undefined} tabIndex={0} onClick={() => toggle(a.agentId)} onKeyDown={e => onKey(e, a.agentId)}>
              <td><span className="row-place" data-quiet={i > 2 || undefined}>{i + 1}</span></td>
              <td data-col="shopName"><b className="cell-name">{a.agentName}</b>{tablet && <span className="cell-sub">{summary(a)}</span>}</td>
              <td>{score(a)}</td>
              {!tablet && <td className="tabular-nums" style={right}>{a.orderCount}</td>}
              <td className="cell-sum" style={right}>{a.revenue > 0 ? fmt(a.revenue) : "—"}</td>
              {!tablet && <td className="tabular-nums" style={right}>{visits(a)}</td>}
              <td className="cell-sum" style={right}>
                {forecastBy.get(a.agentId) ? <ForecastCell line={forecastBy.get(a.agentId)!} lang={lang} fmt={tablet ? n => fmt(n, true) : fmt} /> : "—"}
              </td>
              {!tablet && <td style={right}>{gps(a)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
