import { useMemo, useState, type CSSProperties } from "react";
import { CircleSlash, MapPin, PackageCheck, Swords, HelpCircle, Lightbulb } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { exportToExcel } from "@/lib/excel";
import type { PageAction } from "@/components/ActionBar";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { RowCard } from "@/components/RowCard";
import { useUrlState, urlNumber } from "@/hooks/useUrlState";
import {
  isNoOrderReason, noOrderReasonLabel, noOrderReasonText, NO_ORDER_STREAK_HINT,
  type NoOrderReason,
} from "@contracts/no-order-reason";
import { ReportBar, ReportTile, ReportTiles } from "./ReportPeriod";
import { dmy, useReportPeriod } from "./report-period";

/*
  «Визиты без заказа» — раздел «Отчётов» директора, офиса и супервайзера.

  Агент закрывает визит без заказа только с причиной (components/visits/
  NoOrderReason). Здесь — что из этого складывается за период: какая доля
  визитов уходит впустую, почему, у кого из агентов и в каких магазинах. Два
  вывода, ради которых раздел и заведён, стоят отдельно, а не в таблице:
  «три визита подряд — есть остаток» (заказ великоват) и «берёт у
  конкурента» (магазины, куда ехать с ценой).

  Фильтры живут в адресе (?tab=noorder&from=…&to=…&agent=…&territory=…):
  ссылку на «Юнусабад за сентябрь» можно переслать, и она откроется тем же.
*/

const pct = (share: number) => `${Math.round(share * 100)}%`;
/** «3 визита», «5 визитов» — по-русски число меняет слово. */
const visitsRu = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "визит" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "визита" : "визитов"}`;
/** Больше половины визитов впустую — красным, от трети — жёлтым. */
const shareTone = (share: number) => (share >= 0.5 ? "danger" as const : share >= 0.3 ? "warning" as const : undefined);

const REASON_TONE: Record<NoOrderReason | "none", string> = {
  closed: "var(--color-text-tertiary)",
  no_money: "var(--color-danger)",
  has_stock: "var(--color-warning)",
  competitor: "var(--color-primary)",
  no_owner: "var(--color-info)",
  other: "var(--color-text-secondary)",
  none: "var(--color-border-strong)",
};

export function NoOrderVisitsTab({ hub }: { hub?: PageAction }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const period = useReportPeriod();
  const { from, to } = period;
  const [agentId, setAgentId] = useUrlState("agent", undefined, urlNumber);
  const [territoryId, setTerritoryId] = useUrlState("territory", undefined, urlNumber);

  const q = trpc.reports.noOrderVisits.useQuery({ dateFrom: from, dateTo: to, agentId, territoryId });
  const { data: agents } = trpc.agent.listAgents.useQuery();
  const { data: territories } = trpc.territory.list.useQuery();

  const reasonText = (r: string | null, note?: string | null) => noOrderReasonText(isNoOrderReason(r) ? r : null, note, lang);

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

  const r = q.data;
  // Магазинов за месяц — десятки: на телефоне это лента на десять экранов.
  // Сначала самые долгие серии, остальное — по кнопке.
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const [shopRows, setShopRows] = useState(phone ? 8 : 15);

  const exportXlsx = () => {
    if (!r) return;
    void exportToExcel(r.byShop.map(s => ({
      [t("Магазин", "Do'kon")]: s.shopName,
      [t("Город", "Shahar")]: s.city ?? "",
      [t("Визитов", "Tashriflar")]: s.visits,
      [t("Без заказа", "Buyurtmasiz")]: s.withoutOrder,
      [t("Доля, %", "Ulush, %")]: Math.round(s.share * 100),
      [t("Подряд", "Ketma-ket")]: s.streak ? `${s.streak.count} × ${reasonText(s.streak.reason)}` : "",
      [t("Последняя причина", "Oxirgi sabab")]: s.last ? reasonText(s.last.reason, s.last.note) : "",
      [t("Дата", "Sana")]: s.last ? dmy(s.last.day) : "",
    })), `no-order-${from}_${to}`, t("Без заказа", "Buyurtmasiz"), t(`Визиты без заказа ${dmy(from)} — ${dmy(to)}`, `Buyurtmasiz tashriflar ${dmy(from)} — ${dmy(to)}`),
    { sum: [t("Визитов", "Tashriflar"), t("Без заказа", "Buyurtmasiz")] });
  };

  const ofVisits = (x: { withoutOrder: number; visits: number }) => t(`без заказа ${x.withoutOrder} из ${x.visits}`, `${x.visits} tadan ${x.withoutOrder} buyurtmasiz`);

  return (
    <div className="page-stack" data-testid="no-order-report">
      <ReportBar period={period} t={t} testid="no-order" hub={hub} excel={{ onClick: exportXlsx, disabled: !r || r.byShop.length === 0 }}>
        <div className="report-pick">
          <PremiumSelect aria-label={t("Агент", "Agent")} value={agentId ? String(agentId) : ""} onChange={v => setAgentId(v ? Number(v) : undefined)} options={agentOptions} width="100%" />
        </div>
        <div className="report-pick">
          <PremiumSelect aria-label={t("Территория", "Hudud")} value={territoryId ? String(territoryId) : ""} onChange={v => setTerritoryId(v ? Number(v) : undefined)} options={territoryOptions} width="100%" />
        </div>
      </ReportBar>

      {q.isError ? <QueryErrorFallback onRetry={() => void q.refetch()} /> : !r ? <ReportTiles /> : (
        <>
          <ReportTiles testid="no-order-totals">
            <ReportTile label={t("Визитов", "Tashriflar")} value={String(r.totals.visits)} sub={t(`с заказом: ${r.totals.withOrder}`, `buyurtma bilan: ${r.totals.withOrder}`)} icon={<MapPin size={18} />} tone="var(--kpi-blue)" />
            <ReportTile label={t("Без заказа", "Buyurtmasiz")} value={pct(r.totals.share)} sub={t(`${r.totals.withoutOrder} из ${r.totals.visits}`, `${r.totals.visits} tadan ${r.totals.withoutOrder}`)} icon={<CircleSlash size={18} />} tone="var(--kpi-red)" />
            <ReportTile label={t("Причина не указана", "Sabab ko'rsatilmagan")} value={String(r.totals.unspecified)} sub={t("закрыли, не назвав причину", "sababi aytilmay yopilgan")} icon={<HelpCircle size={18} />} tone="var(--kpi-amber)" />
            <ReportTile label={t("Берут у конкурента", "Raqobatchidan oladi")} value={String(r.competitorShops.length)} sub={t("магазинов за период", "davr ichida do'konlar")} icon={<Swords size={18} />} tone="var(--kpi-purple)" />
          </ReportTiles>

          {r.totals.visits === 0 ? (
            <div className="report-panel"><p className="report-empty">{t("За этот период визитов нет", "Bu davrda tashrif yo'q")}</p></div>
          ) : (
            <>
              <div className="report-pair">
                {/* ── Причины ── */}
                <section className="report-panel" data-testid="no-order-reasons">
                  <div className="report-head"><h3>{t("Почему без заказа", "Nega buyurtmasiz")}</h3></div>
                  {r.byReason.length === 0 ? (
                    <p className="report-empty">{t("Все визиты — с заказом", "Barcha tashriflar buyurtma bilan")}</p>
                  ) : r.byReason.map(x => (
                    <div key={x.reason ?? "none"} className="report-meter" style={{ "--dot": REASON_TONE[x.reason ?? "none"] } as CSSProperties} data-testid="no-order-reason-row">
                      <span><b>{noOrderReasonLabel(x.reason, lang)}</b><span>{x.count} · {pct(x.share)}</span></span>
                      <i aria-hidden><b style={{ width: `${Math.max(2, Math.round(x.share * 100))}%` }} /></i>
                    </div>
                  ))}
                </section>

                {/* ── Что из этого следует ── */}
                <section className="report-panel" data-testid="no-order-hints">
                  <div className="report-head"><h3><Lightbulb size={16} aria-hidden />{t("Что из этого следует", "Bundan nima kelib chiqadi")}</h3></div>
                  {r.stockStreaks.length === 0 && r.competitorShops.length === 0 && (
                    <p className="report-empty">{t("Повторяющихся причин нет", "Takrorlanadigan sabablar yo'q")}</p>
                  )}
                  {r.stockStreaks.map(s => (
                    <div key={`s${s.shopId}`} className="report-note" data-testid="no-order-stock-streak">
                      <PackageCheck size={18} aria-hidden />
                      <span>
                        {t(`«${s.shopName}» — ${visitsRu(s.count)} подряд «есть остаток»: заказ, похоже, великоват для его оборота`,
                           `«${s.shopName}» — ketma-ket ${s.count} marta «qoldiq bor»: buyurtma uning aylanmasi uchun kattaroq ko'rinadi`)}
                      </span>
                    </div>
                  ))}
                  {r.competitorShops.length > 0 && (
                    <div style={{ marginTop: r.stockStreaks.length ? 18 : 0 }} data-testid="no-order-competitors">
                      <p className="report-sub">{t("Берут у конкурента — ехать с ценой", "Raqobatchidan oladi — narx bilan borish kerak")}</p>
                      <div className="report-rows">
                        {r.competitorShops.slice(0, phone ? 6 : 12).map(c => (
                          <div key={`c${c.shopId}`}>
                            <span><b>{c.shopName}</b>{c.city && <small> · {c.city}</small>}</span>
                            <span>{c.count}× · {dmy(c.lastDay)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* ── По агентам ── */}
              <section className="report-panel">
                <div className="report-head"><h3>{t("По агентам", "Agentlar bo'yicha")}</h3></div>
                {phone ? (
                  <div className="list-flat" data-testid="no-order-agents">
                    {r.byAgent.map(a => (
                      <RowCard key={a.agentId} title={a.agentName} value={pct(a.share)} tone={shareTone(a.share)}
                        note={<>{ofVisits(a)}{a.withoutOrder > 0 && <> · {noOrderReasonLabel(a.topReason, lang)}</>}</>} />
                    ))}
                  </div>
                ) : (
                  <table className="report-table" data-testid="no-order-agents">
                    <thead><tr>
                      <th>{t("Агент", "Agent")}</th>
                      <th className="num">{t("Визитов", "Tashriflar")}</th>
                      <th className="num">{t("Без заказа", "Buyurtmasiz")}</th>
                      <th className="num">{t("Доля", "Ulush")}</th>
                      <th data-gap>{t("Чаще всего", "Ko'pincha")}</th>
                    </tr></thead>
                    <tbody>
                      {r.byAgent.map(a => (
                        <tr key={a.agentId}>
                          <td><b>{a.agentName}</b></td>
                          <td className="num">{a.visits}</td>
                          <td className="num">{a.withoutOrder}</td>
                          <td className="num" style={{ fontWeight: 700, color: shareTone(a.share) && `var(--color-${shareTone(a.share)}-text)` }}>{pct(a.share)}</td>
                          <td data-gap data-quiet>{a.withoutOrder > 0 ? noOrderReasonLabel(a.topReason, lang) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>

              {/* ── По магазинам ── */}
              <section className="report-panel">
                <div className="report-head">
                  <h3>{t("По магазинам", "Do'konlar bo'yicha")}</h3>
                  <p>{t("Сверху — кто дольше подряд без заказа", "Tepada — ketma-ket uzoqroq buyurtmasizlar")}</p>
                </div>
                {phone ? (
                  <div className="list-flat" data-testid="no-order-shops">
                    {r.byShop.slice(0, shopRows).map(s => (
                      <RowCard key={s.shopId} title={s.shopName} value={pct(s.share)} tone={shareTone(s.share)}
                        note={<>
                          {[s.city, ofVisits(s)].filter(Boolean).join(" · ")}
                          {/* Серия и последняя причина — почти всегда одно и то же: дважды не пишем. */}
                          <span className="block" style={{ color: (s.streak?.count ?? 0) >= NO_ORDER_STREAK_HINT ? "var(--color-warning-text)" : undefined }}>
                            {s.streak ? `${s.streak.count} × ${reasonText(s.streak.reason, s.streak.count === 1 ? s.last?.note : null)}` : s.last && reasonText(s.last.reason, s.last.note)}
                            {s.last && ` · ${dmy(s.last.day)}`}
                          </span>
                        </>} />
                    ))}
                  </div>
                ) : (
                  <table className="report-table" data-testid="no-order-shops">
                    <thead><tr>
                      <th>{t("Магазин", "Do'kon")}</th>
                      {!tablet && <th className="num">{t("Визитов", "Tashriflar")}</th>}
                      <th className="num">{t("Без заказа", "Buyurtmasiz")}</th>
                      <th data-gap>{t("Подряд", "Ketma-ket")}</th>
                      <th>{t("Последняя причина", "Oxirgi sabab")}</th>
                    </tr></thead>
                    <tbody>
                      {r.byShop.slice(0, shopRows).map(s => {
                        const hot = (s.streak?.count ?? 0) >= NO_ORDER_STREAK_HINT;
                        return (
                          <tr key={s.shopId}>
                            <td><b>{s.shopName}</b>{s.city && <small>{s.city}</small>}</td>
                            {!tablet && <td className="num">{s.visits}</td>}
                            <td className="num">{tablet ? `${s.withoutOrder} ${t("из", "/")} ${s.visits}` : s.withoutOrder} · {pct(s.share)}</td>
                            <td data-gap data-quiet style={hot ? { fontWeight: 700, color: "var(--color-warning-text)" } : undefined}>
                              {s.streak ? `${s.streak.count} × ${reasonText(s.streak.reason)}` : "—"}
                            </td>
                            <td data-quiet>{s.last ? <>{reasonText(s.last.reason, s.last.note)}<small>{dmy(s.last.day)}</small></> : "—"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                {r.byShop.length > shopRows && (
                  <button type="button" onClick={() => setShopRows(n => n + 30)} className="neo-btn tap report-more" data-testid="no-order-shops-more">
                    {t(`Показать ещё ${Math.min(30, r.byShop.length - shopRows)} (осталось ${r.byShop.length - shopRows})`,
                       `Yana ${Math.min(30, r.byShop.length - shopRows)} ko'rsatish (qoldi ${r.byShop.length - shopRows})`)}
                  </button>
                )}
              </section>
              {r.truncated && (
                <p className="report-hint" style={{ color: "var(--color-warning-text)" }}>
                  {t("Визитов за период слишком много — сузьте период или выберите агента.", "Davr ichida tashriflar juda ko'p — davrni qisqartiring yoki agentni tanlang.")}
                </p>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
