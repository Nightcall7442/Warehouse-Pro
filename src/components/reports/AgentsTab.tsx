import { memo, useMemo, useState } from "react";
import { Award, FileDown, Printer, ArrowDown, ArrowUp, Minus } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { KpiIcon } from "@/components/KpiIcon";
import { RowCard } from "@/components/RowCard";
import { COLORS, delta } from "./report-constants";
import { GlassPanel, SectionError, Share } from "./ReportCharts";
import { formatPct } from "@/lib/format";

/** Строка агента за период. Выручка приходит строкой из decimal — приводится здесь один раз. */
export interface AgentRow {
  agentId: number;
  agentName: string | null;
  orders: number;
  revenue: number;
  avgOrderValue: number;
  /** Выручка того же агента за предыдущий такой же период; null — его тогда не было в списке. */
  prevRevenue: number | null;
}

type SortKey = "revenue" | "orders" | "avgOrderValue";

interface AgentsTabProps {
  agents: AgentRow[] | undefined;
  days: number;
  isLoading?: boolean;
  onRetry?: () => void;
  isError?: boolean;
  fmt: (v: string | number, short?: boolean) => string;
  t: (ru: string, uz: string) => string;
  onExport: () => void;
  onExportPDF: () => void;
}

/**
 * «Агенты» — ответ на вопрос «кто везёт, а кто просел».
 *
 * Одна таблица, которую можно отсортировать по любому числу, и колонка «к
 * прошлому периоду» — та самая, ради которой сюда и приходят: выручка говорит,
 * кто больше, но не говорит, кто ПРОСЕЛ. Агент с третьим местом и минус сорока
 * процентами — разговор на завтра, а на пьедестале с медалями, который стоял
 * здесь раньше, он выглядел призёром.
 *
 * ── Почему нет визитов ──────────────────────────────────────────────────────
 *
 * reports.getAgentPerformance, откуда они брались, считает выручку по любому
 * неудалённому заказу — вместе с отменёнными и возвращёнными, — а соседние
 * «Продажи по магазинам» только по доставленным: две вкладки одной страницы
 * расходились. Здесь analytics.agentPerformance — тот же набор заказов, что у
 * остальных чисел страницы; визиты и конверсия остались в выгрузке
 * «Эффективность агентов» в каталоге.
 */
export const AgentsTab = memo(function AgentsTab({
  agents, days, isLoading, isError, onRetry, fmt, t, onExport, onExportPDF,
}: AgentsTabProps) {
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const [sort, setSort] = useState<SortKey>("revenue");

  const rows = useMemo(
    // Копия перед sort(): он правит массив на месте, а эти же ряды страница
    // отдаёт и в «Обзор», где порядок свой.
    () => (agents ?? []).slice().sort((a, b) => b[sort] - a[sort]),
    [agents, sort],
  );
  const totalRevenue = rows.reduce((s, a) => s + a.revenue, 0);
  // Доля — от суммы положительных: выручка агента за вычетом возвратов бывает
  // отрицательной, и со знаковым знаменателем у остальных выходило больше 100%.
  const positiveTotal = rows.reduce((s, a) => s + Math.max(0, a.revenue), 0);
  const share = (a: AgentRow) => (positiveTotal > 0 ? (Math.max(0, a.revenue) / positiveTotal) * 100 : 0);
  // У молодой организации прошлого периода нет ни у кого: столбец из одних
  // прочерков выглядит поломкой, поэтому он есть, только когда есть с чем сравнить.
  const hasComparison = rows.some(a => delta(a.revenue, a.prevRevenue) !== null);

  const name = (a: AgentRow) => a.agentName ?? `${t("Агент", "Agent")} #${a.agentId}`;
  const SORTS: { key: SortKey; ru: string; uz: string }[] = [
    { key: "orders", ru: "Заказов", uz: "Buyurtma" },
    { key: "avgOrderValue", ru: "Средний чек", uz: "O'rtacha chek" },
    { key: "revenue", ru: "Выручка", uz: "Tushum" },
  ];
  const word = "tool-btn" + (phone ? "" : " tool-btn-wide");

  return (
    <GlassPanel>
      <div className="report-head" style={{ flexWrap: "nowrap" }}>
        <div className="card-title">
          <KpiIcon icon={Award} color="purple" size={40} iconSize={19} />
          <div className="min-w-0">
            <h2 style={{ display: "block" }}>{t(`Агенты за ${days} дней`, `Agentlar (${days} kun)`)}</h2>
            <p style={{ margin: "1px 0 0" }}>{rows.length} {t("агентов", "ta agent")} · {t("выручка", "tushum")} {fmt(totalRevenue)}</p>
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <button type="button" onClick={onExport} className={word} aria-label="Excel"><FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}</button>
          <button type="button" onClick={onExportPDF} className={word} aria-label={t("Печать", "Chop etish")}
            title={t("Откроется окно печати. Чтобы получить файл, выберите принтер «Сохранить как PDF».",
                     "Chop etish oynasi ochiladi. Fayl olish uchun «PDF sifatida saqlash» printerini tanlang.")}>
            <Printer size={phone ? 18 : 15} aria-hidden />{!phone && t("Печать", "Chop etish")}
          </button>
        </div>
      </div>

      {isError && onRetry ? (
        <SectionError onRetry={onRetry} t={t} />
      ) : isLoading ? (
        <p className="report-empty">{t("Загрузка…", "Yuklanmoqda…")}</p>
      ) : rows.length === 0 ? (
        <p className="report-empty">{t("За период агенты не продавали", "Davrda agentlar sotmagan")}</p>
      ) : phone ? (
        <>
          <div role="group" aria-label={t("Порядок", "Tartib")} className="report-sort">
            {SORTS.slice().reverse().map(s => (
              <button key={s.key} type="button" className="pick-chip" aria-pressed={sort === s.key} onClick={() => setSort(s.key)}>{t(s.ru, s.uz)}</button>
            ))}
          </div>
          <div className="list-flat">
            {rows.map((a, i) => (
              <RowCard key={a.agentId} lead={<Place at={i + 1} />} title={name(a)} value={fmt(a.revenue)}
                note={`${a.orders} ${t("заказов", "buyurtma")} · ${t("чек", "chek")} ${a.orders > 0 ? fmt(a.avgOrderValue) : "—"}`}>
                <Share pct={share(a)} />
                {hasComparison && <span style={{ marginLeft: "auto", fontSize: 13 }}><DeltaCell pct={delta(a.revenue, a.prevRevenue)?.pct ?? null} t={t} /></span>}
              </RowCard>
            ))}
          </div>
        </>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Агент", "Agent")}</th>
              {SORTS.map(s => (
                <th key={s.key} className="num" aria-sort={sort === s.key ? "descending" : undefined}>
                  <button type="button" onClick={() => setSort(s.key)} data-on={sort === s.key || undefined}>
                    {t(s.ru, s.uz)}{sort === s.key && <ArrowDown size={11} aria-hidden />}
                  </button>
                </th>
              ))}
              {!tablet && <th className="num">{t("Доля", "Ulush")}</th>}
              {hasComparison && <th className="num">{t(`К прошлым ${days} дн.`, `Oldingi ${days} kunga`)}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((a, i) => (
              <tr key={a.agentId}>
                <td><Place at={i + 1} /><b>{name(a)}</b></td>
                <td className="num">{a.orders}</td>
                <td className="num">{a.orders > 0 ? fmt(a.avgOrderValue) : "—"}</td>
                <td className="num" style={{ fontWeight: 700, color: COLORS.primaryText }}>
                  {fmt(a.revenue)}
                  {tablet && <small><Share pct={share(a)} /></small>}
                </td>
                {!tablet && <td className="num"><Share pct={share(a)} /></td>}
                {hasComparison && <td className="num"><DeltaCell pct={delta(a.revenue, a.prevRevenue)?.pct ?? null} t={t} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </GlassPanel>
  );
});

/** Место: у тройки лидеров — кружок фирменного цвета, а не золото-серебро-бронза. */
function Place({ at }: { at: number }) {
  return <span className="report-place" data-top={at <= 3 || undefined}>{at}</span>;
}

/**
 * Изменение к прошлому периоду.
 *
 * Прочерк, а не «0 %», когда сравнивать не с чем: у нового агента прошлого
 * периода нет, и ноль тут читался бы как «стоит на месте».
 */
const DeltaCell = memo(function DeltaCell({ pct, t }: { pct: number | null; t: (ru: string, uz: string) => string }) {
  if (pct === null) return <span title={t("В прошлом периоде продаж не было", "Oldingi davrda sotuv bo'lmagan")} style={{ color: COLORS.textTertiary }}>—</span>;
  const dir = pct > 0.5 ? "up" : pct < -0.5 ? "down" : "flat";
  const color = dir === "up" ? COLORS.successText : dir === "down" ? COLORS.dangerText : COLORS.textTertiary;
  const Icon = dir === "up" ? ArrowUp : dir === "down" ? ArrowDown : Minus;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", color, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
      <Icon size={12} aria-hidden />
      {formatPct(pct, { digits: Math.abs(pct) < 10 ? 1 : 0, signed: true })}
    </span>
  );
});
