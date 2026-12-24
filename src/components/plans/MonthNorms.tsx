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
import { parseSum } from "@/lib/decimal-input";
import { SectionNotice } from "@/components/SectionNotice";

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

type Fields = { amount: string; orders: string; visitPct: string };
type Norm = { targetAmount: string; orderCountTarget: number | null; visitTarget: string | null };

type Row = Fields & {
  userId: number;
  userName: string;
  /** Сколько визитов расставлено на месяц — из плана, не из нормы. */
  plannedVisits: number;
  /** Что действует сейчас — теми же строками, что в полях. */
  was: Fields;
  /** null — нормы нет, и выполнять нечего. */
  fact: { amount: number; orders: number; visitPct: number } | null;
  /** С какого месяца норма, если на этот её не заводили. */
  carriedFrom: string | null;
  /** Норма заведена именно на этот месяц. */
  own: boolean;
};

const inFields = (n?: Norm): Fields => ({
  amount:   Number(n?.targetAmount) > 0 ? String(Math.round(Number(n!.targetAmount))) : "",
  orders:   n?.orderCountTarget ? String(n.orderCountTarget) : "",
  visitPct: Number(n?.visitTarget) > 0 ? String(Math.round(Number(n!.visitTarget))) : "",
});

/** Число из поля: null — пусто (нормы нет), NaN — набрано не число. */
const num = (v: string): number | null => {
  const n = parseSum(v);
  return n ? Math.round(n) : n === 0 ? null : n;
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

  // Действующие нормы, а не только заведённые на этот месяц: не завели на
  // декабрь — действует ноябрьская, и экран обязан показать её, а не «нормы нет».
  const norms = trpc.salesTarget.summary.useQuery({ month });
  const overview = trpc.schedule.monthOverview.useQuery({ month });
  const failure = norms.error ?? overview.error;
  // Прогноз — только у текущего месяца: у прошлого есть итог, у будущего — ничего.
  const { forecast, byUser: forecastBy } = useForecastByUser();
  const showForecast = forecast?.month === month;
  const suggest = trpc.salesTarget.autoSuggest.useQuery(
    { targetMonth: monthStart },
    { enabled: false },
  );

  const rows: Row[] = useMemo(() => {
    const byUser = new Map((norms.data ?? []).map(n => [n.userId, n]));
    return (overview.data?.rows ?? []).map(agent => {
      const n = byUser.get(agent.agentId);
      const was = inFields(n);
      return {
        userId: agent.agentId,
        userName: agent.agentName,
        plannedVisits: agent.planned,
        ...was, ...pending[agent.agentId], was,
        fact: n ? { amount: Number(n.actualAmount), orders: n.actualOrderCount, visitPct: Number(n.actualVisitPct) } : null,
        carriedFrom: n && n.since < monthStart ? n.since.slice(0, 7) : null,
        own: !!n && n.since >= monthStart,
      };
    });
  }, [norms.data, overview.data, pending, monthStart]);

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
      void utils.salesTarget.invalidate();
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
      Уходит только изменённое. Раньше уходили все заполненные строки целиком:
      правка одного числа переписывала остальные тем, что стояло на экране, а
      стёртая норма не уходила вовсе — «сохранено», и она на месте.

      Стёртое поле — null, «нормы больше нет». На месяц без своей нормы она
      заводится целиком: перенесённая с прошлого действует, пока новой нет.
    */
    const wrong = rows.find(r => [r.amount, r.orders, r.visitPct].some(v => Number.isNaN(num(v))));
    if (wrong) {
      notify.error(t(`Проверьте числа: ${wrong.userName}`, `Raqamlarni tekshiring: ${wrong.userName}`));
      return;
    }
    const targets = rows.flatMap(r => {
      const changed = (f: keyof Fields) => num(r[f]) !== num(r.was[f]);
      if (!changed("amount") && !changed("orders") && !changed("visitPct")) return [];
      const send = (f: keyof Fields) => !r.own || changed(f);
      return [{
        userId: r.userId,
        ...(send("amount")   ? { targetAmount: num(r.amount) ?? 0 } : {}),
        ...(send("orders")   ? { orderCountTarget: num(r.orders) } : {}),
        ...(send("visitPct") ? { visitTarget: num(r.visitPct) === null ? null : Math.min(100, num(r.visitPct)!) } : {}),
      }];
    });
    if (targets.length === 0) {
      notify.info(t("Нормы не изменились — сохранять нечего", "Normalar o'zgarmadi — saqlashga narsa yo'q"));
      return;
    }
    bulk.mutate({ periodStart: monthStart, periodEnd, targets });
  };

  const applySuggestions = async () => {
    const { data, error } = await suggest.refetch();
    if (error) {
      notify.error(errorText(error));
      return;
    }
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

  type Fact = NonNullable<Row["fact"]>;
  const reached = (r: Row) => !!r.fact && (num(r.amount) || 0) > 0 && r.fact.amount >= num(r.amount)!;
  const factRest = (f: Fact) => `${f.orders} ${t(plural(f.orders, "заказ", "заказа", "заказов"), "buyurtma")} · ${t("визиты", "tashrif")} ${Math.round(f.visitPct)}%`;
  /** Под именем: чья норма действует, если на этот месяц её не заводили. */
  const whose = (r: Row) => r.own ? null
    : r.carriedFrom
      ? t(`действует норма за ${monthLabel(r.carriedFrom, lang).toLowerCase()}`, `${monthLabel(r.carriedFrom, lang).toLowerCase()} normasi amalda`)
      : t("нормы нет", "norma yo'q");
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
          <button type="button" onClick={save} disabled={bulk.isPending || !dirty || !!failure} className="neo-btn-primary flex items-center justify-center gap-2">
            {bulk.isPending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {t("Сохранить нормы", "Normalarni saqlash")}
          </button>
        </div>
      }>
      {failure ? (
        // Не пустая таблица: из неё сохранили бы пустые нормы поверх настоящих.
        <SectionNotice kind="error" message={errorText(failure)} onRetry={() => { void norms.refetch(); void overview.refetch(); }} />
      ) : norms.isLoading || overview.isLoading ? (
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
                  {!r.own && !r.carriedFrom && <span className="state-pill" data-plain="">{whose(r)}</span>}
                </div>
                {r.carriedFrom && <p className="quiet-line first-upper">{whose(r)}</p>}
                <p className="quiet-line">
                  {r.fact && <>{t("Продано", "Sotilgan")} <b style={{ color: reached(r) ? "var(--color-success-text)" : "var(--color-text-primary)" }}>{fmt(r.fact.amount, true)}</b> · {factRest(r.fact)} · </>}
                  {r.fact ? t("в плане", "rejada") : t("В плане", "Rejada")} {r.plannedVisits} {t(plural(r.plannedVisits, "визит", "визита", "визитов"), "tashrif")}
                </p>
                <div className="norm-fields">
                  <label className="field"><span>{t("Сумма продаж", "Savdo summasi")}</span>{cell.amount}</label>
                  <label className="field"><span>{t("Заказов", "Buyurtma")}</span>{cell.orders}</label>
                  <label className="field"><span className="whitespace-nowrap">{t("Визиты %", "Tashrif %")}</span>{cell.visits}</label>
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
                    <td><b className="cell-name">{r.userName}</b>{!r.own && <span className="cell-sub">{whose(r)}</span>}</td>
                    <td className="cell-num">{r.plannedVisits || "—"}</td>
                    <td className="cell-num">{cell.amount}</td>
                    <td className="cell-num">{cell.orders}</td>
                    <td className="cell-num">{cell.visits}</td>
                    <td className="cell-num">
                      {r.fact ? <>
                        <b className="cell-name" style={reached(r) ? { color: "var(--color-success-text)" } : undefined}>{fmt(r.fact.amount)}</b>
                        <span className="cell-sub">{factRest(r.fact)}</span>
                      </> : "—"}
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
