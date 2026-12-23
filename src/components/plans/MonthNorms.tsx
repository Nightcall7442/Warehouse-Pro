import { useMemo, useState } from "react";
import { Loader2, Save, Target, Wand2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { plural } from "@/lib/plural";
import { SectionCard } from "@/components/SectionCard";
import { monthEnd, monthLabel } from "./month";
import { ForecastCell } from "@/components/plans/PlanForecast";
import { useForecastByUser } from "@/components/plans/forecast-data";
import { errorText } from "@/lib/error-text";

/*
  ── Нормы на месяц ──────────────────────────────────────────────────────────

  Норма — это три числа на сотрудника на месяц: сумма продаж, число заказов и
  доля закрытых визитов. Всё это на сервере было целиком: и запись
  (salesTarget.upsert, bulkUpsert), и подсказка по трёхмесячной истории
  (autoSuggest), и живой подсчёт выполнения. Не было только экрана — из веба
  вызывался ровно один метод, summary, и то ради полоски на карте слежения.
  То есть нормы поставить было НЕЧЕМ, и «выполнение плана» на всех экранах
  честно показывало прочерк.

  Здесь они ставятся так же, как визиты — на месяц и всем сразу: таблица,
  правки прямо в ячейках, одно сохранение. Рядом с нормой стоит план визитов
  за тот же месяц (из расстановки на соседней вкладке): норма «закрыть 90 %»
  без числа визитов — это процент неизвестно от чего.
*/

type Row = {
  userId: number;
  userName: string;
  /** Сколько визитов расставлено на месяц — из плана, не из нормы. */
  plannedVisits: number;
  amount: string;
  orders: string;
  visitPct: string;
  factAmount: number;
  factOrders: number;
  factVisitPct: number;
  saved: boolean;
};

/** Целое из поля ввода: пусто и мусор — это ноль, а не NaN в базе. */
const num = (v: string) => {
  const n = Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function Cell({ value, onChange, label, suffix, width = 104 }: {
  value: string; onChange: (v: string) => void; label: string; suffix?: string; width?: number | string;
}) {
  // «150 000 000» читается, «150000000» — нет. Пока поле правят, пробелов нет:
  // вставленный под рукой пробел сбивал бы курсор.
  const [editing, setEditing] = useState(false);
  return (
    <span className="norm-cell">
      <input className="rate-input" inputMode="numeric" aria-label={label} style={{ width }}
        value={editing ? value : value.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}
        onFocus={() => setEditing(true)} onBlur={() => setEditing(false)} onChange={e => onChange(e.target.value)} />
      {suffix && <small>{suffix}</small>}
    </span>
  );
}

export function MonthNorms({ month, lang }: { month: string; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const utils = trpc.useUtils();

  const monthStart = `${month}-01`;
  const periodEnd = monthEnd(month);

  /** Правки, ещё не сохранённые. Ключ — id сотрудника. */
  const [edits, setEdits] = useState<Record<number, { amount?: string; orders?: string; visitPct?: string }>>({});
  const [editedMonth, setEditedMonth] = useState(month);
  // Смена месяца сбрасывает правки без эффекта: держим рядом месяц, к которому
  // они относятся, и при несовпадении просто не читаем их (тот же приём, что
  // у исключённых магазинов в форме дневного плана).
  const pending = useMemo(() => editedMonth === month ? edits : {}, [editedMonth, month, edits]);

  const { data: targets = [], isLoading } = trpc.salesTarget.list.useQuery({
    periodType: "monthly", dateFrom: monthStart, dateTo: periodEnd,
  });
  const { data: overview } = trpc.schedule.monthOverview.useQuery({ month });
  // Прогноз — только у текущего месяца: у прошлого есть итог, у будущего — ничего.
  const { forecast, byUser: forecastBy } = useForecastByUser();
  const showForecast = forecast?.month === month;
  const suggest = trpc.salesTarget.autoSuggest.useQuery(
    { targetMonth: monthStart },
    { enabled: false },
  );

  const rows: Row[] = useMemo(() => {
    const byUser = new Map(targets.map(tg => [tg.userId, tg]));
    return (overview?.rows ?? []).map(agent => {
      const tg = byUser.get(agent.agentId);
      const edit = pending[agent.agentId] ?? {};
      return {
        userId: agent.agentId,
        userName: agent.agentName,
        plannedVisits: agent.planned,
        amount:   edit.amount   ?? (tg ? String(Math.round(Number(tg.targetAmount))) : ""),
        orders:   edit.orders   ?? (tg?.orderCountTarget != null ? String(tg.orderCountTarget) : ""),
        visitPct: edit.visitPct ?? (tg?.visitTarget != null ? String(Math.round(Number(tg.visitTarget))) : ""),
        factAmount:   Number(tg?.actualAmount ?? 0),
        factOrders:   Number(tg?.actualOrderCount ?? 0),
        factVisitPct: Number(tg?.actualVisitPct ?? 0),
        saved: !!tg,
      };
    });
  }, [targets, overview, pending]);

  const setEdit = (userId: number, patch: { amount?: string; orders?: string; visitPct?: string }) => {
    // Первая правка в новом месяце начинает с чистого листа: иначе
    // несохранённые числа прошлого месяца, лежащие в edits у ДРУГИХ
    // сотрудников, стали бы видимыми здесь, как только editedMonth сравняется.
    const fresh = editedMonth !== month;
    setEditedMonth(month);
    setEdits(prev => fresh ? { [userId]: patch } : { ...prev, [userId]: { ...prev[userId], ...patch } });
  };

  const bulk = trpc.salesTarget.bulkUpsert.useMutation({
    onSuccess: (r) => {
      utils.salesTarget.list.invalidate();
      utils.salesTarget.summary.invalidate();
      setEdits({});
      notify.success(t(
        `Нормы сохранены: новых ${r.created}, обновлено ${r.updated}`,
        `Normalar saqlandi: ${r.created} yangi, ${r.updated} yangilandi`,
      ));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const dirty = Object.keys(pending).length > 0;

  const save = () => {
    /*
      Отправляются только заполненные строки. Пустая строка означает «норму
      этому человеку не ставим», и отправить её нулями значило бы завести
      норму «продать на ноль» — она потом честно показывала бы стопроцентное
      выполнение у того, кто не сделал ничего.
    */
    const payload = rows
      .filter(r => num(r.amount) > 0 || num(r.orders) > 0 || num(r.visitPct) > 0)
      .map(r => ({
        userId: r.userId,
        targetAmount: num(r.amount),
        orderCountTarget: num(r.orders) || undefined,
        visitTarget: Math.min(100, num(r.visitPct)) || undefined,
      }));
    if (payload.length === 0) {
      notify.error(t("Нечего сохранять — все поля пустые", "Saqlashga narsa yo'q"));
      return;
    }
    bulk.mutate({ periodStart: monthStart, periodEnd, targets: payload });
  };

  const applySuggestions = async () => {
    const { data } = await suggest.refetch();
    if (!data || data.length === 0) {
      notify.error(t("По истории подсказать нечего — мало данных", "Tarix bo'yicha taklif yo'q"));
      return;
    }
    setEditedMonth(month);
    setEdits(Object.fromEntries(data.map(s => [s.userId, {
      amount:   String(s.suggestedRevenue),
      orders:   String(s.suggestedOrderCount),
      visitPct: String(s.suggestedVisitPct),
    }])));
    notify.success(t(
      "Подставлено по трём последним месяцам — проверьте и сохраните",
      "Oxirgi uch oy bo'yicha qo'yildi — tekshiring va saqlang",
    ));
  };

  const amountPct = (r: Row) => {
    const target = num(r.amount);
    return target > 0 ? Math.round((r.factAmount / target) * 100) : null;
  };
  const factRest = (r: Row) => `${r.factOrders} ${t(plural(r.factOrders, "заказ", "заказа", "заказов"), "buyurtma")} · ${t("визиты", "tashrif")} ${Math.round(r.factVisitPct)}%`;
  const inputs = (r: Row, full: boolean) => ({
    amount: <Cell value={r.amount} onChange={v => setEdit(r.userId, { amount: v })} label={`${t("Сумма продаж", "Savdo summasi")}: ${r.userName}`} width={full ? "100%" : 142} />,
    orders: <Cell value={r.orders} onChange={v => setEdit(r.userId, { orders: v })} label={`${t("Заказов", "Buyurtma")}: ${r.userName}`} width={full ? "100%" : 76} />,
    visits: <Cell value={r.visitPct} onChange={v => setEdit(r.userId, { visitPct: v })} label={`${t("Визиты", "Tashrif")}, %: ${r.userName}`} suffix={full ? undefined : "%"} width={full ? "100%" : 64} />,
  });

  const right = { textAlign: "right" as const };
  return (
    <SectionCard icon={Target} title={`${t("Нормы на", "Norma:")} ${monthLabel(month, lang).toLowerCase()}`}
      note={t("Сумма продаж, число заказов и доля закрытых визитов. Пустое поле — нормы нет.",
              "Savdo summasi, buyurtmalar soni va yopilgan tashriflar ulushi. Bo'sh maydon — norma yo'q.")}
      actions={
        <div className="head-actions">
          <button type="button" onClick={applySuggestions} disabled={suggest.isFetching} className="tool-btn tool-btn-wide">
            {suggest.isFetching ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />}
            {t("Подсказать по истории", "Tarix bo'yicha taklif")}
          </button>
          <button type="button" onClick={save} disabled={bulk.isPending || !dirty} className="neo-btn-primary flex items-center justify-center gap-2">
            {bulk.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {t("Сохранить нормы", "Normalarni saqlash")}
          </button>
        </div>
      }>
      {isLoading ? (
        <div className="flex justify-center" style={{ padding: 32 }}><Loader2 size={22} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>
      ) : rows.length === 0 ? (
        <p className="quiet-line">{t("В организации нет активных агентов.", "Tashkilotda faol agentlar yo'q.")}</p>
      ) : phone || tablet ? (
        <div className="norm-cards">
          {rows.map(r => {
            const cell = inputs(r, true);
            const line = showForecast ? forecastBy.get(r.userId) : undefined;
            return (
              <div key={r.userId} className="zone-card">
                <div className="row-card-top">
                  <b className="row-card-title">{r.userName}</b>
                  {!r.saved && <span className="state-pill" data-plain="">{t("нормы нет", "norma yo'q")}</span>}
                </div>
                <p className="quiet-line">
                  {t("Продано", "Sotilgan")} <b style={{ color: (amountPct(r) ?? 0) >= 100 ? "var(--color-success-text)" : "var(--color-text-primary)" }}>{fmt(r.factAmount, true)}</b> · {factRest(r)}
                  {" · "}{t("в плане", "rejada")} {r.plannedVisits} {t(plural(r.plannedVisits, "визит", "визита", "визитов"), "tashrif")}
                </p>
                <div className="norm-fields">
                  <label className="field"><span>{t("Сумма продаж", "Savdo summasi")}</span>{cell.amount}</label>
                  <label className="field"><span>{t("Заказов", "Buyurtma")}</span>{cell.orders}</label>
                  <label className="field"><span>{t("Визиты, %", "Tashrif, %")}</span>{cell.visits}</label>
                </div>
                {line && <div className="list-line"><span>{t("Прогноз", "Prognoz")}</span><ForecastCell line={line} lang={lang} fmt={v => fmt(v, true)} /></div>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="inner-table">
          <table className="orders-table">
            <thead>
              <tr>
                <th>{t("Сотрудник", "Xodim")}</th>
                <th style={right}>{t("Визитов в плане", "Rejadagi tashrif")}</th>
                <th style={right}>{t("Сумма продаж", "Savdo summasi")}</th>
                <th style={right}>{t("Заказов", "Buyurtma")}</th>
                <th style={right}>{t("Визиты", "Tashrif")}</th>
                <th style={right}>{t("Факт за месяц", "Oylik fakt")}</th>
                {showForecast && <th style={right}>{t("Прогноз", "Prognoz")}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const cell = inputs(r, false);
                return (
                  <tr key={r.userId} style={{ cursor: "default" }}>
                    <td><b className="cell-name">{r.userName}</b>{!r.saved && <span className="cell-sub">{t("нормы нет", "norma yo'q")}</span>}</td>
                    <td className="cell-num">{r.plannedVisits || "—"}</td>
                    <td className="cell-num">{cell.amount}</td>
                    <td className="cell-num">{cell.orders}</td>
                    <td className="cell-num">{cell.visits}</td>
                    <td className="cell-num">
                      <b className="cell-name" style={(amountPct(r) ?? 0) >= 100 ? { color: "var(--color-success-text)" } : undefined}>{fmt(r.factAmount)}</b>
                      <span className="cell-sub">{factRest(r)}</span>
                    </td>
                    {showForecast && (
                      <td className="cell-num">
                        {forecastBy.get(r.userId) ? <ForecastCell line={forecastBy.get(r.userId)!} lang={lang} fmt={v => fmt(v)} /> : "—"}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="quiet-line" style={{ marginTop: 14, fontSize: 12.5 }}>
        {t(
          "«Визиты» — какую долю расставленных визитов сотрудник обязан закрыть. Сам список визитов задаётся на вкладке «Месяц».",
          "«Tashrif» — joylashtirilgan tashriflarning qancha ulushi yopilishi kerak. Ro'yxatning o'zi «Oy» bo'limida.",
        )}
      </p>
    </SectionCard>
  );
}
