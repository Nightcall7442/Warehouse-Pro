import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Coins, Percent, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { useUrlState, urlBool } from "@/hooks/useUrlState";
import { exportToExcel } from "@/lib/excel";
import type { PageAction } from "@/components/ActionBar";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { RowCard } from "@/components/RowCard";
import { MARGIN_RULES, marginReasonText, type MarginDim, type MarginRow } from "@contracts/margin";
import { ReportBar, ReportTile, ReportTiles, Segmented } from "./ReportPeriod";
import { dmy, useReportPeriod } from "./report-period";
import { BY_CODEC, DIR_CODEC, SORT_CODEC, sortMarginRows, type ProfitSort } from "./profit-sort";
import { formatPct } from "@/lib/format";

/*
  «Прибыль» — раздел «Отчётов» директора.

  Вопрос, ради которого он заведён, владелец сказал сам: кто продаёт много,
  но в минус. Поэтому сверху — итог периода и сверка с P&L (одно число на
  двух страницах, а не два похожих), ниже — разрез по товарам, магазинам или
  агентам, и отдельный фильтр «В минус / низкая маржа» с причинами словами.

  Всё в адресе (?tab=profit&by=shop&alarm=1&sort=margin&dir=asc): ссылку
  «магазины в минус за сентябрь» можно переслать.

  Раздел только директору (reports.margin — financeQuery): себестоимость и
  наценка в руках поля — это то, насколько магазин может давить на цену.
*/

const FLAG_BG = { loss: "var(--color-danger-subtle)", low: "var(--color-warning-subtle)" } as const;
const FLAG_TEXT = { loss: "var(--color-danger-text)", low: "var(--color-warning-text)" } as const;


export function ProfitTab({ hub }: { hub?: PageAction }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const navigate = useNavigate();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const period = useReportPeriod();
  const { from, to } = period;
  const [by, setBy] = useUrlState<MarginDim>("by", "product", BY_CODEC);
  const [alarm, setAlarm] = useUrlState("alarm", false, urlBool);
  const [sort, setSort] = useUrlState<ProfitSort>("sort", "revenue", SORT_CODEC);
  const [dir, setDir] = useUrlState<"asc" | "desc">("dir", "desc", DIR_CODEC);
  const [shown, setShown] = useState(phone ? 10 : 30);

  const q = trpc.reports.margin.useQuery({ from, to, by });
  const r = q.data;
  const money = (n: number) => fmt(n);
  // Плитка на телефоне в полэкрана: «192 723 734 сум» рвался посреди числа.
  const tile = (n: number) => fmt(n, phone);

  const rows = useMemo(() => {
    if (!r) return [];
    return sortMarginRows(alarm ? r.rows.filter(x => x.flag) : r.rows, sort, dir);
  }, [r, alarm, sort, dir]);

  const sortBy = (k: ProfitSort) => {
    if (k === sort) setDir(dir === "asc" ? "desc" : "asc");
    else { setSort(k); setDir(k === "name" ? "asc" : "desc"); }
  };

  const dimLabel = (d: MarginDim) => d === "product" ? t("Товары", "Tovarlar") : d === "shop" ? t("Магазины", "Do'konlar") : t("Агенты", "Agentlar");
  const nameHead = by === "product" ? t("Товар", "Tovar") : by === "shop" ? t("Магазин", "Do'kon") : t("Агент", "Agent");

  // Бумага — по-русски, на каком бы языке ни был экран.
  const exportXlsx = () => {
    if (!r) return;
    const nameCol = by === "product" ? "Товар" : by === "shop" ? "Магазин" : "Агент";
    const plain = (n: number) => `${n.toLocaleString("ru-RU")} сум`;
    void exportToExcel(rows.map(x => ({
      [nameCol]: x.name,
      ...(by === "product" ? { "Код": x.sub ?? "" } : by === "shop" ? { "Город": x.sub ?? "" } : {}),
      "Выручка": x.revenue,
      "Себестоимость": x.cost,
      "Валовая прибыль": x.profit,
      "Маржа, %": x.marginPct ?? "",
      "Доля в прибыли, %": x.profitShare ?? "",
      "Тревога": x.flag === "loss" ? "В минус" : x.flag === "low" ? "Низкая маржа" : "",
      "Причины": x.reasons.map(z => marginReasonText(z, "ru", plain)).join("; "),
    })), `pribyl-${by}-${from}_${to}`, "Прибыль", `Прибыль по ${by === "product" ? "товарам" : by === "shop" ? "магазинам" : "агентам"} ${dmy(from)} — ${dmy(to)}`,
    { sum: ["Выручка", "Себестоимость", "Валовая прибыль"] });
  };

  const SORTS: { key: ProfitSort; label: string }[] = [
    { key: "revenue", label: t("Выручка", "Tushum") },
    { key: "profit", label: t("Прибыль", "Foyda") },
    { key: "margin", label: t("Маржа", "Marja") },
    { key: "cost", label: t("Себестоимость", "Tannarx") },
    { key: "share", label: t("Доля в прибыли", "Foydadagi ulush") },
    { key: "name", label: nameHead },
  ];
  // Там, где столбцы сложены или их нет вовсе, порядок выбирают кнопками над списком.
  const chips = phone || tablet;
  const arrow = (k: ProfitSort) => sort === k && (dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />);
  const sortHead = (k: ProfitSort, num = true) => {
    const word = SORTS.find(s => s.key === k)!.label;
    return (
      <th key={k} className={num ? "num" : undefined} aria-sort={sort === k ? (dir === "asc" ? "ascending" : "descending") : "none"}>
        {chips ? word : <button type="button" onClick={() => sortBy(k)} data-testid={`profit-sort-${k}`} data-on={sort === k || undefined}>{word}{arrow(k)}</button>}
      </th>
    );
  };

  const flagText = (x: MarginRow) => x.flag && (
    <b style={{ fontWeight: 700, color: FLAG_TEXT[x.flag], whiteSpace: "nowrap" }}>{x.flag === "loss" ? t("в минус", "zararda") : t("низкая маржа", "past marja")}</b>
  );
  /*
    Тревога без причин в данных — тоже ответ: скидок, ступеней и возвратов нет,
    маржу съела закупочная цена.
  */
  const why = (x: MarginRow) => (x.reasons.length === 0
    ? x.flag && <span className="block">{t("Скидок, ступеней и возвратов нет — дело в цене закупки", "Chegirma, pog'ona va qaytarish yo'q — gap xarid narxida")}</span>
    : x.reasons.map(z => <span key={z.code} className="block" data-testid="profit-reason">{marginReasonText(z, lang, money)}</span>));
  const more = Math.min(30, rows.length - shown);

  return (
    <div className="page-stack" data-testid="profit-report">
      <ReportBar period={period} t={t} testid="profit" hub={hub} excel={{ onClick: exportXlsx, disabled: !r || rows.length === 0 }} />

      {q.isError ? <QueryErrorFallback onRetry={() => void q.refetch()} /> : !r ? <ReportTiles /> : (
        <>
          <ReportTiles testid="profit-totals">
            <ReportTile label={t("Выручка", "Tushum")} value={tile(r.totals.revenue)} sub={t("после скидок и возвратов", "chegirma va qaytarishdan keyin")} icon={<Wallet size={18} />} tone="var(--kpi-amber)" />
            <ReportTile label={t("Себестоимость", "Tannarx")} value={tile(r.totals.cost)} sub={t("по цене закупки в заказе", "buyurtmadagi xarid narxi bo'yicha")} icon={<Coins size={18} />} tone="var(--kpi-blue)" />
            <ReportTile label={t("Валовая прибыль", "Yalpi foyda")} value={tile(r.totals.profit)} sub={t("до расходов и зарплаты", "xarajat va oylikdan oldin")} icon={r.totals.profit < 0 ? <TrendingDown size={18} /> : <TrendingUp size={18} />} tone={r.totals.profit < 0 ? "var(--kpi-red)" : "var(--kpi-green)"} testid="profit-total-gross" />
            <ReportTile label={t("Средняя маржа", "O'rtacha marja")} value={formatPct(r.totals.marginPct)}
              sub={r.totals.flagged > 0 ? t(`в минус или ниже ${MARGIN_RULES.LOW_MARGIN_PCT}%: ${r.totals.flagged}`, `zarar yoki ${MARGIN_RULES.LOW_MARGIN_PCT}% dan past: ${r.totals.flagged}`) : t("тревожных строк нет", "xavotirli qator yo'q")}
              icon={<Percent size={18} />} tone="var(--kpi-purple)" />
          </ReportTiles>

          {/* ── Сверка с P&L ── */}
          <section className="report-panel report-check" data-testid="profit-reconcile" data-matches={r.pnl.matches ? "1" : "0"}>
            {r.pnl.matches ? <CheckCircle2 size={20} aria-hidden /> : <AlertTriangle size={20} aria-hidden />}
            <p>
              {r.pnl.matches ? (
                <>
                  <b>
                    {t(`Сходится с P&L за этот период: выручка ${fmt(r.pnl.revenue)}, себестоимость ${fmt(r.pnl.cost)}.`,
                       `Shu davr uchun P&L bilan mos: tushum ${fmt(r.pnl.revenue)}, tannarx ${fmt(r.pnl.cost)}.`)}
                  </b>{" "}
                  {t("Здесь валовая прибыль — до расходов: чистая прибыль в P&L меньше на расходы по приходам и выданную зарплату.",
                     "Bu yerda yalpi foyda — xarajatlardan oldin: P&L dagi sof foyda kirim xarajatlari va berilgan oylik qadar kamroq.")}
                </>
              ) : (
                <b>
                  {t(`Не сходится с P&L: там выручка ${fmt(r.pnl.revenue)} и себестоимость ${fmt(r.pnl.cost)} — больше на ${fmt(r.pnl.diff.revenue)} и ${fmt(r.pnl.diff.cost)}. В P&L есть заказы без строк товаров: их сумму не по чему разложить.`,
                     `P&L bilan mos emas: u yerda tushum ${fmt(r.pnl.revenue)}, tannarx ${fmt(r.pnl.cost)} — ${fmt(r.pnl.diff.revenue)} va ${fmt(r.pnl.diff.cost)} ko'p. P&L da tovar qatorlarisiz buyurtmalar bor: ularning summasini taqsimlab bo'lmaydi.`)}
                </b>
              )}
            </p>
            <button type="button" onClick={() => navigate("/pnl")} className="tool-btn tool-btn-wide">P&L</button>
          </section>

          {/* ── Разрез и тревога ── */}
          <div className="report-cut">
            <Segmented label={t("Разрез", "Kesim")} value={by} onChange={v => { setBy(v); setShown(phone ? 10 : 30); }}
              options={(["product", "shop", "agent"] as const).map(d => ({ key: d, label: dimLabel(d) }))} />
            <button type="button" onClick={() => setAlarm(!alarm)} aria-pressed={alarm} data-testid="profit-alarm" className="report-alarm">
              <AlertTriangle size={15} aria-hidden />
              {t("В минус / низкая маржа", "Zarar / past marja")}
              <b>{r.totals.flagged}</b>
            </button>
          </div>

          {rows.length === 0 ? (
            <div className="report-panel" data-testid="profit-empty"><p className="report-empty">
              {alarm ? t("Строк в минус и с низкой маржой нет", "Zarar va past marjali qatorlar yo'q") : t("За этот период продаж нет", "Bu davrda sotuv yo'q")}
            </p></div>
          ) : (
            <section className="report-panel">
              <p className="report-hint" style={{ marginBottom: 14 }}>
                {t(`Красным — валовая прибыль в минус; жёлтым — заметная доля выручки (от ${MARGIN_RULES.NOTABLE_REVENUE_SHARE_PCT}%) при марже ниже ${MARGIN_RULES.LOW_MARGIN_PCT}%.`,
                   `Qizil — yalpi foyda zararda; sariq — tushumda sezilarli ulush (${MARGIN_RULES.NOTABLE_REVENUE_SHARE_PCT}% dan) va marja ${MARGIN_RULES.LOW_MARGIN_PCT}% dan past.`)}
              </p>
              {chips && (
                <div role="group" aria-label={t("Порядок", "Tartib")} className="report-sort">
                  {SORTS.map(s => (
                    <button key={s.key} type="button" className="pick-chip" aria-pressed={sort === s.key} onClick={() => sortBy(s.key)} data-testid={`profit-sort-${s.key}`}>{s.label}{arrow(s.key)}</button>
                  ))}
                </div>
              )}
              {phone ? (
                <div className="list-flat" data-testid="profit-table">
                  {rows.slice(0, shown).map(x => (
                    <RowCard key={`${x.key ?? "none"}`} testId="profit-row" title={x.name} value={fmt(x.profit)} tone={x.profit < 0 ? "danger" : undefined}
                      strip={x.flag ? `var(--color-${x.flag === "loss" ? "danger" : "warning"})` : undefined}
                      note={<>
                        {(x.sub || x.flag) && <span className="block">{x.sub}{x.sub && x.flag && " · "}{flagText(x)}</span>}
                        <span className="block">{t("выручка", "tushum")} {fmt(x.revenue)} · {t("маржа", "marja")} <b style={{ color: x.flag ? FLAG_TEXT[x.flag] : "var(--color-text-primary)" }}>{formatPct(x.marginPct)}</b></span>
                        <span className="block">{t("себестоимость", "tannarx")} {fmt(x.cost)} · {t("доля в прибыли", "foydadagi ulush")} {formatPct(x.profitShare)}</span>
                        {why(x) && <span className="block" style={{ marginTop: 4, color: "var(--color-text-tertiary)" }}>{why(x)}</span>}
                      </>} />
                  ))}
                </div>
              ) : (
                <table className="report-table" data-bleed data-testid="profit-table">
                  <thead><tr>
                    {sortHead("name", false)}
                    {sortHead("revenue")}
                    {!tablet && sortHead("cost")}
                    {sortHead("profit")}
                    {sortHead("margin")}
                    {!tablet && sortHead("share")}
                    {!tablet && <th data-gap>{t("Почему", "Nega")}</th>}
                  </tr></thead>
                  <tbody>
                    {rows.slice(0, shown).map(x => (
                      <tr key={`${x.key ?? "none"}`} data-testid="profit-row" data-flag={x.flag ?? ""} style={x.flag ? { background: FLAG_BG[x.flag] } : undefined}>
                        <td>
                          <b>{x.name}</b>
                          {(x.sub || x.flag) && <small>{x.sub}{x.sub && x.flag && " · "}{flagText(x)}</small>}
                          {tablet && why(x) && <small style={{ color: "var(--color-text-secondary)" }}>{why(x)}</small>}
                        </td>
                        <td className="num">{fmt(x.revenue)}{tablet && <small>{t("себест.", "tannarx")} {fmt(x.cost)}</small>}</td>
                        {!tablet && <td className="num" data-quiet>{fmt(x.cost)}</td>}
                        <td className="num" style={{ fontWeight: 700, color: x.profit < 0 ? "var(--color-danger-text)" : undefined }}>
                          {fmt(x.profit)}{tablet && <small style={{ fontWeight: 500 }}>{t("доля", "ulush")} {formatPct(x.profitShare)}</small>}
                        </td>
                        <td className="num" style={{ fontWeight: 700, color: x.flag ? FLAG_TEXT[x.flag] : undefined }}>{formatPct(x.marginPct)}</td>
                        {!tablet && <td className="num" data-quiet>{formatPct(x.profitShare)}</td>}
                        {!tablet && <td data-gap data-quiet style={{ minWidth: 200, fontSize: 12.5 }}>{why(x) || "—"}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rows.length > shown && (
                <button type="button" onClick={() => setShown(n => n + 30)} className="neo-btn tap report-more">
                  {t(`Показать ещё ${more} (осталось ${rows.length - shown})`, `Yana ${more} ko'rsatish (qoldi ${rows.length - shown})`)}
                </button>
              )}
            </section>
          )}
          <p className="report-hint">
            {t("Скидка заказа делится между его строками по их сумме; возвраты вычитаются в месяце проведения — как в P&L.",
               "Buyurtma chegirmasi qatorlarga summasiga ko'ra bo'linadi; qaytarishlar o'tkazilgan oyda ayiriladi — P&L dagidek.")}
          </p>
        </>
      )}
    </div>
  );
}
