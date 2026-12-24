import { memo, useMemo, useState } from "react";
import { ChevronDown, FileDown } from "lucide-react";
import { COLORS } from "./report-constants";
import { SectionError } from "./ReportCharts";
import { formatPct, formatQty } from "@/lib/format";
import { unitShort, qtyByUnit } from "@/lib/units";
import { PremiumSelect } from "@/components/PremiumSelect";
import { RowCard } from "@/components/RowCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { useLang } from "@/i18n";

/*
  Деньги строки — те же, что в KPI агента и в P&L (services/agent-product-sales.ts):
  «Продажи» — после скидки заказа, «Возвраты» — проведённые в периоде,
  «Чистыми» (totalRevenue) — разница. Раньше «Сумма» была суммой строк: до
  скидки и вместе с вернувшимся товаром, — и у агента со скидками выходила
  больше его же KPI.
*/
export interface AgentProductRow {
  agentId: number | null;
  agentName: string | null;
  productId: number | null;
  productName: string | null;
  productCode: string | null;
  unit: string | null;
  totalQty: number | string;
  returnedQty?: number;
  salesRevenue?: number;
  returnedAmount?: number;
  totalRevenue: number | string;
  orderCount: number;
}

interface AgentProductsTabProps {
  rows: AgentProductRow[] | undefined;
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  fmt: (v: string | number) => string;
  t: (ru: string, uz: string) => string;
  /** null — все агенты; иначе — выбранный на экране. */
  onExport: (agent: { id: number | null; name: string } | null) => void;
}


export const AgentProductsTab = memo(function AgentProductsTab({
  rows, isLoading, isError, onRetry, fmt, t, onExport,
}: AgentProductsTabProps) {
  // Единицы — на языке экрана: «12 шт» на узбекском читалось чужим словом.
  const { lang } = useLang();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const [agentFilter, setAgentFilter] = useState<string>("all");

  const agentOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of rows ?? []) {
      const id = String(r.agentId ?? "0");
      map.set(id, r.agentName ?? t("Не назначен", "Tayinlanmagan"));
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows, t]);

  /*
    Доля — от суммы положительных итогов ВСЕХ агентов, а не отфильтрованных:
    при выбранном агенте она показывала «100%» и ничего не говорила.
  */
  const grandTotal = useMemo(() => {
    const byAgent = new Map<string, number>();
    for (const r of rows ?? []) {
      const k = String(r.agentId ?? "0");
      byAgent.set(k, (byAgent.get(k) ?? 0) + Number(r.totalRevenue));
    }
    return [...byAgent.values()].reduce((s, v) => s + Math.max(0, v), 0);
  }, [rows]);

  const grouped = useMemo(() => {
    const filtered = (rows ?? []).filter(r => agentFilter === "all" || String(r.agentId ?? "0") === agentFilter);
    const byAgent = new Map<string, { key: string; agentName: string; rows: AgentProductRow[]; totalQty: number; totalRevenue: number; returnedAmount: number }>();
    for (const r of filtered) {
      const key = String(r.agentId ?? "0");
      const entry = byAgent.get(key) ?? { key, agentName: r.agentName ?? t("Не назначен", "Tayinlanmagan"), rows: [], totalQty: 0, totalRevenue: 0, returnedAmount: 0 };
      entry.rows.push(r);
      entry.totalQty += Number(r.totalQty);
      entry.totalRevenue += Number(r.totalRevenue);
      entry.returnedAmount += Number(r.returnedAmount ?? 0);
      byAgent.set(key, entry);
    }
    return [...byAgent.values()]
      .map(a => ({
        ...a,
        // Порядок задаётся здесь, один раз на загрузку данных.
        //
        // Ниже в разметке стоял `agent.rows.sort(...)` прямо в render: sort
        // правит массив на месте, а этот массив — тот самый, что лежит в кэше
        // запроса. То есть отрисовка молча переставляла данные под соседними
        // потребителями и делала это заново на каждый ререндер.
        rows: a.rows.slice().sort((x, y) => Number(y.totalRevenue) - Number(x.totalRevenue)),
      }))
      .sort((a, b) => b.totalRevenue - a.totalRevenue);
  }, [rows, agentFilter, t]);

  // Агенту с отрицательным итогом (только возвраты прошлых продаж) доля не
  // показывается вовсе: со знаковым знаменателем выходило «125%» и «−25%».
  const shareOf = (sum: number) => (grandTotal > 0 && sum > 0 ? (sum / grandTotal) * 100 : null);
  const product = (r: AgentProductRow) => r.productName ?? (r.productId == null
    ? t("Возврат без строк товара", "Mahsulot qatorisiz qaytarish")
    : t("Без товара", "Mahsulotsiz"));
  const sold = (r: AgentProductRow) => `${formatQty(r.totalQty)} ${unitShort(r.unit, lang)}`;
  const back = (r: AgentProductRow) => (Number(r.returnedQty ?? 0) > 0 ? `${formatQty(r.returnedQty ?? 0)} ${unitShort(r.unit, lang)}` : null);
  const backSum = (r: AgentProductRow) => (Number(r.returnedAmount ?? 0) > 0 ? `−${fmt(r.returnedAmount ?? 0)}` : null);
  const rowKey = (r: AgentProductRow, i: number) => r.productId ?? `${r.productName}-${i}`;
  const red = { color: "var(--color-danger-text)" };

  /** Итог агента одной строкой: позиции, количество, возвраты, выручка и доля. */
  const facts = (agent: (typeof grouped)[number]) => {
    const share = shareOf(agent.totalRevenue);
    return (
      <>
        <span>{t("Позиций", "Pozitsiya")}: <b>{agent.rows.length}</b></span>
        <span>{t("Продано", "Sotildi")}: <b data-testid="agent-qty-by-unit">{qtyByUnit(agent.rows, lang)}</b></span>
        {agent.returnedAmount > 0 && <span>{t("Возвраты", "Qaytarish")}: <b style={red}>−{fmt(agent.returnedAmount)}</b></span>}
        <strong>{fmt(agent.totalRevenue)}</strong>
        {share !== null && <span>({formatPct(share)})</span>}
        {/* Отчёт сходится с P&L и потому уходит в минус; KPI и зарплата ниже
            нуля не опускаются. Сказать это здесь — иначе «−500 000» рядом с
            «KPI: 0» читается как ошибка. */}
        {agent.totalRevenue < 0 && <span data-testid="agent-returns-exceed">{t("возвраты больше продаж — в KPI 0", "qaytarish sotuvdan ko'p — KPI da 0")}</span>}
      </>
    );
  };

  return (
    <div className="agent-goods">
      <div className="agent-goods-bar">
        {/* Откуда числа — одной строкой: директор сверяет этот блок с KPI и
            зарплатой, и сходиться они обязаны. */}
        <p data-testid="agent-products-basis">
          {t("Суммы — после скидки заказа, за вычетом возвратов периода, как в P&L и KPI агента",
             "Summalar — buyurtma chegirmasidan keyin, davr qaytarishlari ayirilgan, P&L va agent KPI dagidek")}
        </p>
        {/* Своих полей дат больше нет: период — переключатель страницы. */}
        <PremiumSelect
          value={agentFilter}
          onChange={setAgentFilter}
          width={phone ? "100%" : "190px"}
          aria-label={t("Агент", "Agent")}
          options={[
            { value: "all", label: t("Все агенты", "Barcha agentlar") },
            ...agentOptions.map(([id, name]) => ({ value: id, label: name })),
          ]}
        />
        <button type="button" data-testid="agent-products-export"
          onClick={() => onExport(agentFilter === "all" ? null : {
            id: agentFilter === "0" ? null : Number(agentFilter),
            name: agentOptions.find(([id]) => id === agentFilter)?.[1] ?? "",
          })}
          className={"tool-btn" + (phone ? "" : " tool-btn-wide")} aria-label="Excel">
          <FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}
        </button>
      </div>

      {/* Отказ показывался как «Нет данных за период»: упавший запрос выглядел
          ровно как честный ответ «за эти даты не продавали». */}
      {isError && onRetry ? (
        <SectionError onRetry={onRetry} t={t} />
      ) : isLoading ? (
        <p className="report-empty">{t("Загрузка…", "Yuklanmoqda…")}</p>
      ) : grouped.length === 0 ? (
        <p className="report-empty">
          {agentFilter === "all"
            ? t("За выбранные даты продаж не было", "Tanlangan sanalarda sotuv bo'lmagan")
            : t("У этого агента за выбранные даты продаж не было", "Bu agentda tanlangan sanalarda sotuv bo'lmagan")}
        </p>
      ) : grouped.map((agent, n) => (
        // Ключ — по идентификатору агента, а не по имени: двух Азизов React
        // считал одной и той же панелью.
        phone ? (
          // На телефоне видны все агенты сразу, товары — по касанию: иначе до
          // третьего агента надо пролистать два десятка строк.
          <details key={agent.key} className="agent-goods-one" open={n === 0}>
            <summary>
              <h3>{agent.agentName}<ChevronDown size={16} aria-hidden /></h3>
              <div className="agent-goods-facts">{facts(agent)}</div>
            </summary>
            <div className="list-flat">
              {agent.rows.map((r, i) => (
                <RowCard key={rowKey(r, i)} title={product(r)} value={fmt(r.totalRevenue)}
                  note={<>
                    {[r.productCode, sold(r), `${r.orderCount} ${t("заказов", "buyurtma")}`].filter(Boolean).join(" · ")}
                    {(back(r) || backSum(r)) && <div style={red}>{t("вернули", "qaytdi")} {[back(r), backSum(r)].filter(Boolean).join(" · ")}</div>}
                  </>} />
              ))}
            </div>
          </details>
        ) : (
          <section key={agent.key} className="agent-goods-one">
            <div className="report-head">
              <h3>{agent.agentName}</h3>
              <div className="agent-goods-facts">{facts(agent)}</div>
            </div>
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Товар", "Mahsulot")}</th>
                  {!tablet && <th>{t("Код", "Kod")}</th>}
                  <th className="num">{t("Продано", "Sotildi")}</th>
                  {!tablet && <th className="num">{t("Вернули", "Qaytdi")}</th>}
                  <th className="num">{t("Заказов", "Buyurtma")}</th>
                  <th className="num">{t("Продажи", "Sotuv")}</th>
                  {!tablet && <th className="num">{t("Возвраты", "Qaytarish")}</th>}
                  <th className="num">{t("Чистыми", "Sof")}</th>
                </tr>
              </thead>
              <tbody>
                {agent.rows.map((r, i) => (
                  <tr key={rowKey(r, i)}>
                    <td>{product(r)}{tablet && r.productCode && <small>{r.productCode}</small>}</td>
                    {!tablet && <td data-quiet>{r.productCode ?? "—"}</td>}
                    <td className="num">{sold(r)}{tablet && back(r) && <small style={red}>{t("вернули", "qaytdi")} {back(r)}</small>}</td>
                    {!tablet && <td className="num" style={back(r) ? red : undefined} data-quiet={back(r) ? undefined : ""}>{back(r) ?? "—"}</td>}
                    <td className="num">{r.orderCount}</td>
                    <td className="num">{fmt(r.salesRevenue ?? r.totalRevenue)}{tablet && backSum(r) && <small style={red}>{backSum(r)}</small>}</td>
                    {!tablet && <td className="num" style={backSum(r) ? red : undefined} data-quiet={backSum(r) ? undefined : ""}>{backSum(r) ?? "—"}</td>}
                    <td className="num" style={{ fontWeight: 700, color: COLORS.primaryText }}>{fmt(r.totalRevenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )
      ))}
    </div>
  );
});
