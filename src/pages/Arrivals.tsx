import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { useLastPage } from "@/hooks/useLastPage";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { format } from "@/lib/business-time";
import { Banknote, CheckCircle2, FileDown, Package, Plus, Trash2, Truck } from "lucide-react";
import { ActionBar } from "@/components/ActionBar";
import { Amount } from "@/components/Amount";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { RowCard } from "@/components/RowCard";
import { StatTile } from "@/components/StatTile";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsCompact, useIsNarrow } from "@/hooks/use-width";
import { plural } from "@/lib/plural";
import { exportToExcel, formatArrivalsForExport } from "@/lib/excel";
import { notify } from "@/lib/toast";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useConfirm } from "@/components/ConfirmDialog";
import { CounterpartiesSection } from "@/components/counterparties";
import { money } from "@/components/counterparties/constants";
import { useUrlState, urlEnum } from "@/hooks/useUrlState";
import { errorText } from "@/lib/error-text";


/** Вкладка живёт в адресе: ссылку на раздел долгов можно переслать. */
const TAB_CODEC = urlEnum(["arrivals", "counterparties"] as const, "arrivals");

const STATUS: Record<string, { ru: string; uz: string; many: [ru: string, uz: string]; color: string }> = {
  pending:   { ru: "Ожидает", uz: "Kutilmoqda", many: ["Ожидают", "Kutilmoqda"], color: "var(--color-warning-text)" },
  unloading: { ru: "Разгрузка", uz: "Tushirilmoqda", many: ["На разгрузке", "Tushirilmoqda"], color: "var(--color-info-text)" },
  completed: { ru: "Завершён", uz: "Yakunlandi", many: ["Завершены", "Yakunlandi"], color: "var(--color-success-text)" },
};
const statusOf = (status: string | null | undefined) => STATUS[status ?? "pending"] ?? STATUS.pending;

function StatusBadge({ status, lang }: { status: string | null | undefined; lang: string }) {
  const s = statusOf(status);
  return <span className="state-pill" style={{ "--pill": s.color } as CSSProperties}>{lang === "uz" ? s.uz : s.ru}</span>;
}

// ── Main Page ────────────────────────────────────────────────────────────────
/*
  Список приходов. Сам приход — отдельная страница (ArrivalEditor):
  новый набирается сеткой, сохранённый открывается документом.
*/
export default function Arrivals() {
  const [page, setPage] = useState(1);
  useScrollTopOnChange(page);
  const [status, setStatus] = useState("");
  const navigate = useNavigate();
  const [tab, setTab] = useUrlState("tab", "arrivals" as const, TAB_CODEC);
  const { lang } = useLang();
  const phone = useIsMobile();
  const compact = useIsCompact();
  const cards = [phone, useIsNarrow()].some(Boolean);
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);
  const { confirm, dialog } = useConfirm();

  const { data, isLoading, isLoadingError, refetch } = trpc.arrival.list.useQuery({ page, pageSize: 25, status: (status || undefined) as "pending" | "unloading" | "completed" | undefined });
  useLastPage(page, 25, data?.total, setPage);
  const utils = trpc.useUtils();
  /*
    Выгрузка — по нажатию, а не на каждое открытие страницы.

    Здесь висел второй запрос на все приходы (до 5000 строк) ради одной
    кнопки «Excel»: страницу открывают часто, выгружают редко. Размер тот же,
    что у выгрузки заказов: страница в пятьсот строк была молчаливым
    потолком — у организации с шестьюстами приходами в файл попадали пятьсот.
  */
  const [exporting, setExporting] = useState(false);
  const exportAll = async () => {
    setExporting(true);
    try {
      const all = await utils.arrival.list.fetch({ page: 1, pageSize: 5000 });
      await exportToExcel(formatArrivalsForExport(all.data), "arrivals");
    } catch (e) {
      notify.error(errorText(e));
    } finally {
      setExporting(false);
    }
  };

  const updateStatus = trpc.arrival.update.useMutation({
    onSuccess: () => { utils.arrival.list.invalidate(); notify.success(t("Статус обновлён", "Holat yangilandi")); },
    onError: (e) => notify.error(errorText(e)),
  });
  const deleteMutation = trpc.arrival.delete.useMutation({
    onSuccess: () => { utils.arrival.list.invalidate(); notify.success(t("Приход удалён", "Kelish o'chirildi")); },
    onError: (e) => notify.error(errorText(e)),
  });

  const arrivals = useMemo(() => data?.data ?? [], [data]);
  // Плитки — сводка сервера по всем приходам под фильтром, а не сумма строк
  // страницы: см. arrival.list (api/arrival-router.ts).
  const kpis = data?.summary ?? { total: 0, expenses: 0, completed: 0, debtUzs: 0, debtUsd: 0 };

  const startUnloading = (id: number) => updateStatus.mutate({ id, status: "unloading" });
  const remove = async (id: number) => {
    const ok = await confirm({ title: t("Удалить приход?", "Kelish o'chirilsinmi?"), message: t("Данные будут удалены безвозвратно.", "Ma'lumotlar qaytarib bo'lmaydigan tarzda o'chiriladi."), confirmText: t("Удалить", "O'chirish"), danger: true });
    if (ok) deleteMutation.mutate({ id });
  };
  const sum = (v: string | number | null, currency: string | null) => v == null ? "—" : money(Number(v), currency ?? "UZS");
  const date = (a: { arrivalDate: Date | string | null }) => a.arrivalDate ? format(new Date(a.arrivalDate), "dd.MM.yyyy") : "—";
  const newLabel = t("Новый приход", "Yangi kelish");

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  /** Что делать с приходом дальше — одной кнопкой; «Удалить» стоит отдельно и тихо. */
  const rowActions = (a: { id: number; status: string | null }) => (<>
    {a.status === "pending" && <button type="button" className="row-btn row-btn-main" onClick={e => { e.stopPropagation(); startUnloading(a.id); }}>{t("Разгрузка", "Tushirish")}</button>}
    {/* «Завершить» открывает документ, а не проводит вслепую: из списка не
        видно, что строки не посчитаны, а проведённый приход уже не правится.
        Там — сверка и подтверждение. */}
    {a.status === "unloading" && <button type="button" className="row-btn row-btn-main" onClick={e => { e.stopPropagation(); navigate(`/arrivals/${a.id}`); }} data-testid={`arrivals-complete-${a.id}`}>{t("Завершить", "Yakunlash")}</button>}
    {a.status !== "completed" && <button type="button" className="row-btn row-btn-danger" onClick={e => { e.stopPropagation(); void remove(a.id); }} aria-label={t("Удалить приход", "Kelishni o'chirish")}><Trash2 size={16} /></button>}
  </>);

  const empty = <p className="table-card" style={{ margin: 0, padding: "48px 24px", textAlign: "center", fontSize: 14, color: "var(--color-text-secondary)" }}>{t("Нет приходов", "Kelishlar yo'q")}</p>;
  const tabs = (
    /* Долг перед заводом рождается в момент прихода товара и гасится оттуда же —
       поэтому расчёты с контрагентами живут здесь же, соседней вкладкой, а не
       отдельным пунктом меню, между которыми оператору пришлось бы ходить. */
    <div className="seg seg-wide">
      {([
        { key: "arrivals" as const,       label: t("Приходы", "Kelishlar") },
        { key: "counterparties" as const, label: t("Контрагенты и долги", "Kontragentlar va qarzlar") },
      ]).map(x => <button key={x.key} type="button" data-testid={`arrivals-tab-${x.key}`} aria-pressed={tab === x.key} onClick={() => setTab(x.key)}>{x.label}</button>)}
    </div>
  );

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Приходы", "Kelishlar")}
        subtitle={tab === "counterparties"
          ? t("Расчёты с поставщиками и задолженность", "Yetkazib beruvchilar bilan hisob-kitob va qarzdorlik")
          : t("Поступление товаров на склад", "Omborga mahsulot kelishi")}
        actions={!phone && tab === "arrivals" && (
          <ActionBar actions={[
            { icon: FileDown, label: "Excel", onClick: exportAll, busy: exporting },
            { icon: Plus, label: newLabel, onClick: () => navigate("/arrivals/new"), primary: true, testId: "arrivals-new" },
          ]} />
        )} />

      <div className="flex items-center gap-2">
        {tabs}
        {phone && tab === "arrivals" && <button type="button" className="neo-btn-primary tool-btn-cta" onClick={() => navigate("/arrivals/new")} aria-label={newLabel} data-testid="arrivals-new"><Plus size={21} /></button>}
      </div>

      {/* Раздел монтируется только когда выбран: пока открыты приходы, ни один
          его запрос не уходит на сервер. */}
      {tab === "counterparties" && <CounterpartiesSection />}

      {tab === "arrivals" && <>
      <div className="kpi-strip">
        <StatTile icon={Package} color="amber" label={t("Всего приходов", "Jami kelishlar")} value={kpis.total} loading={isLoading} />
        <StatTile icon={CheckCircle2} color="green" label={t("Завершены", "Yakunlandi")} value={kpis.completed} loading={isLoading} />
        <StatTile icon={Truck} color="orange" label={t("Расходы", "Xarajatlar")} value={<Amount value={kpis.expenses} short={phone || compact} />} loading={isLoading} />
        {/* Долларовые поставки — отдельной строкой, как в «Контрагентах»: с сумами в одно число их не сложить. */}
        <StatTile icon={Banknote} color="red" label={t("Долг поставщикам", "Yetkazuvchilarga qarz")} value={<Amount value={kpis.debtUzs} short={phone || compact} />}
          note={kpis.debtUsd > 0 ? `+ ${money(kpis.debtUsd, "USD")}` : undefined} noteTone="danger" loading={isLoading} />
      </div>

      <div className="status-strip status-strip-scroll">
        {([["", t("Все", "Barchasi")], ...Object.entries(STATUS).map(([k, s]) => [k, t(...s.many)])] as [string, string][]).map(([key, label]) => (
          <button key={key} type="button" className="status-chip" aria-pressed={status === key} onClick={() => { setStatus(key); setPage(1); }}>{label}</button>
        ))}
      </div>

      {phone && (
        <div className="list-line" style={{ margin: "-4px 0 -6px" }}>
          <span>{data && t(`${data.total} ${plural(data.total, "приход", "прихода", "приходов")}`, `${data.total} kelish`)}</span>
          <button type="button" className="row-btn" onClick={exportAll} disabled={exporting}><FileDown size={15} />Excel</button>
        </div>
      )}

      {isLoading ? (
        <div className="list-stack animate-pulse">{[0, 1, 2, 3, 4].map(i => <div key={i} style={{ height: cards ? 104 : 62, borderRadius: 18, background: "var(--color-surface-light)" }} />)}</div>
      ) : arrivals.length === 0 ? empty : cards ? (
        <div className="list-stack">
          {arrivals.map(a => (
            <RowCard key={a.id} strip={statusOf(a.status).color} onClick={() => navigate(`/arrivals/${a.id}`)}
              title={a.supplierName ?? a.arrivalNumber} value={a.supplyAmount == null ? undefined : <>{sum(a.supplyAmount, a.supplyCurrency)}{Number(a.supplyDebt ?? 0) > 0 && <small data-tone="danger">{t("долг", "qarz")} {sum(a.supplyDebt, a.supplyCurrency)}</small>}</>}
              note={[a.supplierName && a.arrivalNumber, date(a), a.truckId].filter(Boolean).join(" · ")}>
              <StatusBadge status={a.status} lang={lang} />
              {a.status !== "completed" && <span className="row-card-actions">{rowActions(a)}</span>}
            </RowCard>
          ))}
        </div>
      ) : (
        <div className="table-card">
          <table className="orders-table">
            <thead>
              <tr>
                <th>{t("Приход", "Kelish")}</th>
                {!compact && <th>{t("Дата", "Sana")}</th>}
                <th>{t("Поставщик", "Yetkazuvchi")}</th>
                <th className="cell-num">{t("Сумма", "Summa")}</th>
                {!compact && <th className="cell-num">{t("Оплачено", "To'langan")}</th>}
                <th className="cell-num">{t("Остаток", "Qoldiq")}</th>
                <th>{t("Статус", "Holat")}</th>
                <th aria-label={t("Действия", "Amallar")} />
              </tr>
            </thead>
            <tbody>
              {arrivals.map(a => (
                <tr key={a.id} onClick={() => navigate(`/arrivals/${a.id}`)}>
                  <td style={{ whiteSpace: "nowrap", fontWeight: 600, color: "var(--color-text-primary)" }}>{a.arrivalNumber}{compact && <span className="cell-sub">{date(a)}</span>}</td>
                  {!compact && <td style={{ whiteSpace: "nowrap" }}>{date(a)}</td>}
                  <td style={{ width: "100%" }}>{a.supplierName ?? "—"}{a.truckId && <span className="cell-sub">{a.truckId}</span>}</td>
                  <td className="cell-num" style={{ fontWeight: 700, color: "var(--color-text-primary)" }}>
                    {sum(a.supplyAmount, a.supplyCurrency)}
                    {compact && Number(a.supplyPaid ?? 0) > 0 && <span className="cell-sub">{t("оплачено", "to'langan")} {sum(a.supplyPaid, a.supplyCurrency)}</span>}
                  </td>
                  {!compact && <td className="cell-num" style={{ color: Number(a.supplyPaid ?? 0) > 0 ? "var(--color-success-text)" : undefined }}>{sum(a.supplyPaid, a.supplyCurrency)}</td>}
                  <td className="cell-num" style={Number(a.supplyDebt ?? 0) > 0 ? { fontWeight: 700, color: "var(--color-danger-text)" } : undefined}>{sum(a.supplyDebt, a.supplyCurrency)}</td>
                  <td><StatusBadge status={a.status} lang={lang} /></td>
                  <td><span className="cell-actions">{rowActions(a)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pager page={page} pageSize={25} total={data?.total ?? 0} onPage={setPage} />
      </>}

      {dialog}
    </div>
  );
}
