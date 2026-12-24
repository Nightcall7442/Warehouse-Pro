import { useMemo, useState, type CSSProperties } from "react";
import { Lightbulb, PackageX, Store } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { useUrlState, urlEnum } from "@/hooks/useUrlState";
import { exportToExcel } from "@/lib/excel";
import type { PageAction } from "@/components/ActionBar";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { RowCard } from "@/components/RowCard";
import { ABC_RULES, type AbcClass, type AbcMetric, type AbcSubject } from "@contracts/margin";
import { lightReasonText } from "@contracts/shop-light";
import { unitShort } from "@/lib/units";
import { ReportBar, ReportTile, Segmented } from "./ReportPeriod";
import { dmy, useReportPeriod } from "./report-period";
import { formatPct } from "@/lib/format";

/*
  «ABC» — раздел «Отчётов»: какие товары и магазины дают деньги.

  A — первые 80% денег, B — следующие 15%, C — остальное (границы и что
  бывает ровно на 80% — contracts/margin.ts). Таблица — с накопленной долей,
  чтобы граница класса была видна глазом, а не на слово.

  Ниже плиток — две подсказки, ради которых раздел и открывают: C-товары,
  которые лежат на основном складе (деньги, которые не работают), и
  A-магазины, которые давно не заказывали (самые дорогие потери).

  «По прибыли» — только директору: прибыль строки — та же наценка, что и в
  «Прибыли». Остальным переключателя нет, остаток C-товаров — по цене продажи.
*/

const OF_CODEC = urlEnum<AbcSubject>(["product", "shop"], "product");
const METRIC_CODEC = urlEnum<AbcMetric>(["revenue", "profit"], "revenue");
const CLS_CODEC = urlEnum<"all" | AbcClass>(["all", "A", "B", "C"], "all");

const ABC_TONE: Record<AbcClass, string> = {
  A: "var(--color-success-text)",
  B: "var(--color-warning-text)",
  C: "var(--color-text-tertiary)",
};

const LIGHT_DOT = { red: "var(--color-danger)", yellow: "var(--color-warning)", green: "var(--color-success)" } as const;

const qtyText = (v: number) => String(v).replace(".", ",");

/** Буква класса своим цветом. */
const Mark = ({ c }: { c: AbcClass }) => <span className="icon-tile abc-mark" style={{ "--tile": ABC_TONE[c] } as CSSProperties}>{c}</span>;

export function AbcTab({ hub }: { hub?: PageAction }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { user } = useAuth();
  const finance = user?.role === "ceo";
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const period = useReportPeriod();
  const { from, to } = period;
  const [of, setOf] = useUrlState<AbcSubject>("of", "product", OF_CODEC);
  const [metricRaw, setMetric] = useUrlState<AbcMetric>("metric", "revenue", METRIC_CODEC);
  // Чужая ссылка «по прибыли» у офиса открывается по выручке, а не отказом.
  const metric: AbcMetric = finance ? metricRaw : "revenue";
  const [cls, setCls] = useUrlState<"all" | AbcClass>("cls", "all", CLS_CODEC);
  const [shown, setShown] = useState(phone ? 10 : 40);

  const q = trpc.reports.abc.useQuery({ from, to, of, metric });
  const r = q.data;
  const rows = useMemo(() => (r ? (cls === "all" ? r.rows : r.rows.filter(x => x.abc === cls)) : []), [r, cls]);
  const valueHead = metric === "profit" ? t("Прибыль", "Foyda") : t("Выручка", "Tushum");
  const moneyWord = metric === "profit" ? t("прибыли", "foydaning") : t("выручки", "tushumning");

  const exportXlsx = () => {
    if (!r) return;
    const nameCol = of === "product" ? "Товар" : "Магазин";
    void exportToExcel(rows.map((x, i) => ({
      "№": i + 1,
      "Класс": x.abc,
      [nameCol]: x.name,
      [of === "product" ? "Код" : "Город"]: x.sub ?? "",
      "Выручка": x.revenue,
      ...(metric === "profit" ? { "Прибыль": x.profit ?? 0 } : {}),
      "Доля, %": x.share,
      "Накопленная доля, %": x.cumShare,
      ...(of === "product" ? { "Остаток на основном складе": x.stockQty ?? 0 } : {}),
    })), `abc-${of}-${metric}-${from}_${to}`, "ABC",
    `ABC-анализ ${of === "product" ? "товаров" : "магазинов"} по ${metric === "profit" ? "прибыли" : "выручке"} ${dmy(from)} — ${dmy(to)}`, { sum: ["Выручка", "Прибыль"] });
  };

  const classTile = (c: AbcClass) => {
    const x = r!.totals[c];
    const bound = c === "A" ? t(`первые ${ABC_RULES.A_SHARE_PCT}%`, `birinchi ${ABC_RULES.A_SHARE_PCT}%`)
      : c === "B" ? t(`следующие ${ABC_RULES.B_SHARE_PCT - ABC_RULES.A_SHARE_PCT}%`, `keyingi ${ABC_RULES.B_SHARE_PCT - ABC_RULES.A_SHARE_PCT}%`)
      : t("остальное", "qolgani");
    if (phone) {
      // Три плитки в столбик — экран прокрутки ради трёх чисел; в ряд — коротко.
      return (
        <div key={c} className="kpi-hero kpi-box abc-tile" data-testid={`abc-tile-${c}`}>
          <span className="flex items-center justify-between gap-2"><Mark c={c} /><b className="stat-value">{x.count}</b></span>
          <span className="stat-note" style={{ margin: 0 }}>{formatPct(x.share)} {moneyWord}</span>
        </div>
      );
    }
    return (
      <ReportTile key={c} testid={`abc-tile-${c}`}
        label={t(`Класс ${c} · ${bound}`, `${c} sinf · ${bound}`)}
        value={String(x.count)}
        sub={t(`${formatPct(x.share)} ${moneyWord} · ${fmt(x.value)}`, `${moneyWord} ${formatPct(x.share)} · ${fmt(x.value)}`)}
        icon={<span style={{ fontWeight: 800, fontSize: 17 }}>{c}</span>} tone={ABC_TONE[c]} />
    );
  };
  const tiles = phone ? "grid grid-cols-3 gap-2" : "grid grid-cols-3 gap-4";
  const stock = (x: { stockQty?: number | null }) => (x.stockQty != null ? qtyText(x.stockQty) : "—");
  const more = Math.min(40, rows.length - shown);

  return (
    <div className="page-stack" data-testid="abc-report">
      <ReportBar period={period} t={t} testid="abc" hub={hub} excel={{ onClick: exportXlsx, disabled: !r || rows.length === 0 }}>
        <Segmented label={t("Что делим", "Nimani bo'lamiz")} value={of} wide={!finance} onChange={v => { setOf(v); setCls("all"); setShown(phone ? 10 : 40); }}
          options={[{ key: "product", label: t("Товары", "Tovarlar") }, { key: "shop", label: t("Магазины", "Do'konlar") }]} />
        {finance && (
          <Segmented label={t("По чему", "Nima bo'yicha")} value={metric} onChange={setMetric}
            options={[{ key: "revenue", label: t("По выручке", "Tushum bo'yicha") }, { key: "profit", label: t("По прибыли", "Foyda bo'yicha") }]} />
        )}
      </ReportBar>

      {q.isError ? <QueryErrorFallback onRetry={() => void q.refetch()} /> : !r ? (
        <div className={tiles}>{[0, 1, 2].map(i => <div key={i} className="kpi-hero animate-pulse" style={{ height: phone ? 84 : 124, borderRadius: 22 }} />)}</div>
      ) : (
        <>
          <div className={tiles} data-testid="abc-totals">{(["A", "B", "C"] as const).map(classTile)}</div>

          {/* ── Что из этого следует ── */}
          {(r.cStock || r.idleA) && (
            <section className="report-panel" data-testid="abc-hints">
              <div className="report-head"><h3><Lightbulb size={16} aria-hidden />{t("Что из этого следует", "Bundan nima kelib chiqadi")}</h3></div>
              {r.cStock && (r.cStock.count === 0 ? (
                <p className="report-hint">{t("C-товаров на основном складе нет", "Asosiy omborda C-tovarlar yo'q")}</p>
              ) : (
                <div data-testid="abc-c-stock">
                  <div className="report-note">
                    <PackageX size={18} aria-hidden />
                    <span>
                      {r.cStock.atCost != null
                        ? t(`C-товары, которые лежат на основном складе: ${r.cStock.count} поз. на ${fmt(r.cStock.atCost)} по себестоимости — деньги, которые не работают`,
                            `Asosiy omborda yotgan C-tovarlar: ${r.cStock.count} ta, tannarx bo'yicha ${fmt(r.cStock.atCost)} — ishlamayotgan pul`)
                        : t(`C-товары, которые лежат на основном складе: ${r.cStock.count} поз. на ${fmt(r.cStock.atPrice)} по цене продажи`,
                            `Asosiy omborda yotgan C-tovarlar: ${r.cStock.count} ta, sotuv narxida ${fmt(r.cStock.atPrice)}`)}
                    </span>
                  </div>
                  <div className="report-rows">
                    {r.cStock.top.slice(0, phone ? 5 : 10).map(c => (
                      <div key={c.key}><b>{c.name}</b><span>{qtyText(c.qty)} {unitShort(c.unit, lang)} · {fmt(c.atCost ?? c.atPrice)}</span></div>
                    ))}
                  </div>
                </div>
              ))}
              {r.idleA && (r.idleA.length === 0 ? (
                <p className="report-hint">
                  {t(`Все A-магазины заказывали за последние ${ABC_RULES.A_SHOP_IDLE_DAYS} дней`, `Barcha A-do'konlar so'nggi ${ABC_RULES.A_SHOP_IDLE_DAYS} kunda buyurtma bergan`)}
                </p>
              ) : (
                <div data-testid="abc-idle-a">
                  <div className="report-note" data-tone="danger">
                    <Store size={18} aria-hidden />
                    <span>
                      {t(`A-магазины, которые не заказывали ${ABC_RULES.A_SHOP_IDLE_DAYS}+ дней: ${r.idleA.length} — самые дорогие потери, ехать в первую очередь`,
                         `${ABC_RULES.A_SHOP_IDLE_DAYS}+ kun buyurtma bermagan A-do'konlar: ${r.idleA.length} — eng qimmat yo'qotish, birinchi navbatda borish kerak`)}
                    </span>
                  </div>
                  <div className="report-rows">
                    {r.idleA.slice(0, phone ? 6 : 12).map(s => (
                      <div key={s.key} data-testid="abc-idle-shop">
                        <span className="report-dot" style={{ "--dot": LIGHT_DOT[s.color] } as CSSProperties}>
                          <b>{s.name}</b>{s.sub && <small> · {s.sub}</small>}
                          {s.reasons.length > 0 && <small className="block">{s.reasons.map(x => lightReasonText(x, lang, n => fmt(n))).join(" · ")}</small>}
                        </span>
                        <span style={{ color: "var(--color-danger-text)", fontWeight: 700 }}>{t(`${s.daysSinceOrder} дн.`, `${s.daysSinceOrder} kun`)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )}

          <div role="radiogroup" aria-label={t("Класс", "Sinf")} className="range-pills report-seg" style={{ alignSelf: "flex-start" }}>
            {(["all", "A", "B", "C"] as const).map(c => (
              <button key={c} type="button" role="radio" aria-checked={cls === c} onClick={() => setCls(c)} data-testid={`abc-cls-${c}`}
                className={"range-pill tap" + (cls === c ? " active" : "")}>
                {c === "all" ? t("Все", "Barchasi") : c}
              </button>
            ))}
          </div>

          {rows.length === 0 ? (
            <div className="report-panel"><p className="report-empty">{t("За этот период продаж нет", "Bu davrda sotuv yo'q")}</p></div>
          ) : (
            <section className="report-panel">
              {phone ? (
                <div className="list-flat" data-testid="abc-table">
                  {rows.slice(0, shown).map(x => (
                    <RowCard key={`${x.key ?? "none"}`} testId="abc-row" lead={<Mark c={x.abc} />} title={x.name} value={fmt(x.value)} tone={x.value < 0 ? "danger" : undefined}
                      note={<>
                        {[x.sub, of === "product" && `${t("на складе", "omborda")} ${stock(x)}`].filter(Boolean).join(" · ")}
                        <span className="block">{t("доля", "ulush")} {formatPct(x.share)} · {t("накоплено", "jamlangan")} {formatPct(x.cumShare)}</span>
                      </>} />
                  ))}
                </div>
              ) : (
                <table className="report-table" data-testid="abc-table">
                  <thead><tr>
                    <th>{of === "product" ? t("Товар", "Tovar") : t("Магазин", "Do'kon")}</th>
                    <th className="num">{valueHead}</th>
                    <th className="num">{t("Доля", "Ulush")}</th>
                    <th className="num">{t("Накоплено", "Jamlangan")}</th>
                    {of === "product" && <th className="num">{t("На складе", "Omborda")}</th>}
                  </tr></thead>
                  <tbody>
                    {rows.slice(0, shown).map(x => (
                      <tr key={`${x.key ?? "none"}`} data-testid="abc-row" data-abc={x.abc}>
                        <td><span className="abc-name"><Mark c={x.abc} /><span><b>{x.name}</b>{x.sub && <small>{x.sub}</small>}</span></span></td>
                        <td className="num" style={{ fontWeight: 700, color: x.value < 0 ? "var(--color-danger-text)" : undefined }}>{fmt(x.value)}</td>
                        <td className="num" data-quiet>{formatPct(x.share)}</td>
                        <td className="num">
                          <span className="report-share" style={{ "--dot": ABC_TONE[x.abc] } as CSSProperties}>
                            {!tablet && <i aria-hidden><b style={{ width: `${Math.min(100, x.cumShare)}%` }} /></i>}
                            {formatPct(x.cumShare)}
                          </span>
                        </td>
                        {of === "product" && <td className="num" data-quiet>{stock(x)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rows.length > shown && (
                <button type="button" onClick={() => setShown(n => n + 40)} className="neo-btn tap report-more">
                  {t(`Показать ещё ${more} (осталось ${rows.length - shown})`, `Yana ${more} ko'rsatish (qoldi ${rows.length - shown})`)}
                </button>
              )}
            </section>
          )}
          <p className="report-hint">
            {t(`Позиция, на которой накопленная доля доходит до ${ABC_RULES.A_SHARE_PCT}%, — ещё A, следующая — B; так же на ${ABC_RULES.B_SHARE_PCT}%. Убыточные и без продаж — C.`,
               `Jamlangan ulush ${ABC_RULES.A_SHARE_PCT}% ga yetgan pozitsiya — hali A, keyingisi — B; ${ABC_RULES.B_SHARE_PCT}% da ham shunday. Zarardagi va sotuvsizlar — C.`)}
          </p>
        </>
      )}
    </div>
  );
}
