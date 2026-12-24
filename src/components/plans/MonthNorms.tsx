import { useMemo, useState } from "react";
import { Loader2, Save, Wand2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useCurrency } from "@/hooks/useCurrency";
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

function Cell({ value, onChange, suffix, width = "104px" }: {
  value: string; onChange: (v: string) => void; suffix?: string; width?: string;
}) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
      <input
        className="neo-input font-data"
        inputMode="numeric"
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{ width, textAlign: "right", fontSize: "12px", padding: "6px 8px" }}
      />
      {suffix && <span style={{ fontSize: "11px", color: "var(--color-text-tertiary)" }}>{suffix}</span>}
    </span>
  );
}

function Fact({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", lineHeight: 1.2 }}>
      <span className="font-data" style={{
        fontSize: "12px", fontWeight: 700,
        color: ok ? "var(--color-text-primary)" : "var(--color-text-secondary)",
      }}>
        {value}
      </span>
      <span style={{ fontSize: "10px", color: "var(--color-text-tertiary)" }}>{label}</span>
    </span>
  );
}

export function MonthNorms({ month, lang }: { month: string; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { fmt } = useCurrency();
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

  return (
    <div className="neo-card" style={{ padding: "20px", display: "flex", flexDirection: "column", gap: "16px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <h3 style={{ fontSize: "14px", fontWeight: 700, color: "var(--color-text-primary)", margin: 0 }}>
            {t("Нормы на", "Norma")} {monthLabel(month, lang).toLowerCase()}
          </h3>
          <p style={{ fontSize: "11px", color: "var(--color-text-tertiary)", margin: "4px 0 0" }}>
            {t("Сумма продаж, число заказов и доля закрытых визитов. Пустое поле — нормы нет.",
               "Savdo summasi, buyurtmalar soni va yopilgan tashriflar ulushi.")}
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            onClick={applySuggestions}
            disabled={suggest.isFetching}
            className="neo-btn flex items-center gap-2"
            style={{ fontSize: "12px", padding: "8px 14px" }}
          >
            {suggest.isFetching ? <Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} /> : <Wand2 size={13} />}
            {t("Подсказать по истории", "Tarix bo'yicha taklif")}
          </button>
          <button
            onClick={save}
            disabled={bulk.isPending || !dirty || !!failure}
            className="neo-btn-primary flex items-center gap-2"
            style={{ fontSize: "12px", padding: "8px 16px", opacity: dirty && !bulk.isPending ? 1 : 0.5 }}
          >
            {bulk.isPending ? <Loader2 size={13} style={{ animation: "spin 1s linear infinite" }} /> : <Save size={13} />}
            {t("Сохранить нормы", "Normalarni saqlash")}
          </button>
        </div>
      </div>

      {failure ? (
        // Не пустая таблица: из неё сохранили бы пустые нормы поверх настоящих.
        <SectionNotice kind="error" message={errorText(failure)} onRetry={() => { void norms.refetch(); void overview.refetch(); }} />
      ) : norms.isLoading || overview.isLoading ? (
        <div style={{ padding: "32px", textAlign: "center" }}>
          <Loader2 size={20} style={{ animation: "spin 1s linear infinite", color: "var(--color-primary-text)" }} />
        </div>
      ) : rows.length === 0 ? (
        <p style={{ fontSize: "13px", color: "var(--color-text-secondary)", margin: 0, padding: "24px 0", textAlign: "center" }}>
          {t("В организации нет активных агентов.", "Tashkilotda faol agentlar yo'q.")}
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="data-table" style={{ minWidth: showForecast ? "900px" : "760px" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>{t("Сотрудник", "Xodim")}</th>
                <th style={{ textAlign: "right" }}>{t("Визитов в плане", "Rejadagi tashrif")}</th>
                <th style={{ textAlign: "right" }}>{t("Сумма продаж", "Savdo summasi")}</th>
                <th style={{ textAlign: "right" }}>{t("Заказов", "Buyurtma")}</th>
                <th style={{ textAlign: "right" }}>{t("Визиты", "Tashrif")}</th>
                <th style={{ textAlign: "right" }}>{t("Факт за месяц", "Oylik fakt")}</th>
                {showForecast && <th style={{ textAlign: "right" }}>{t("Прогноз", "Prognoz")}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const wanted = { amount: num(r.amount) || 0, visitPct: num(r.visitPct) || 0 };
                return (
                  <tr key={r.userId} className="row-hover">
                    <td style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>
                      {r.userName}
                      {!r.own && (
                        <span style={{ display: "block", fontSize: "11px", fontWeight: 500, color: "var(--color-text-tertiary)" }}>
                          {r.carriedFrom
                            ? t(`действует норма за ${monthLabel(r.carriedFrom, lang).toLowerCase()}`, `${monthLabel(r.carriedFrom, lang).toLowerCase()} normasi amalda`)
                            : t("нормы нет", "norma yo'q")}
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <span className="font-data" style={{ fontSize: "12px", color: r.plannedVisits > 0 ? "var(--color-text-primary)" : "var(--color-text-tertiary)" }}>
                        {r.plannedVisits || "—"}
                      </span>
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Cell value={r.amount} onChange={v => setEdit(r.userId, { amount: v })} width="128px" />
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Cell value={r.orders} onChange={v => setEdit(r.userId, { orders: v })} width="72px" />
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Cell value={r.visitPct} onChange={v => setEdit(r.userId, { visitPct: v })} suffix="%" width="64px" />
                    </td>
                    <td style={{ textAlign: "right" }}>
                      {r.fact ? (
                        <span style={{ display: "inline-flex", gap: "14px", alignItems: "flex-start" }}>
                          <Fact label={t("продано", "sotilgan")} value={fmt(r.fact.amount)} ok={wanted.amount > 0 && r.fact.amount >= wanted.amount} />
                          <Fact label={t("заказов", "buyurtma")} value={String(r.fact.orders)} ok={r.fact.orders > 0} />
                          <Fact label={t("визитов", "tashrif")} value={`${Math.round(r.fact.visitPct)}%`} ok={wanted.visitPct > 0 && r.fact.visitPct >= wanted.visitPct} />
                        </span>
                      ) : "—"}
                    </td>
                    {showForecast && (
                      <td style={{ textAlign: "right" }}>
                        {forecastBy.get(r.userId) ? <ForecastCell line={forecastBy.get(r.userId)!} lang={lang} fmt={n => fmt(n)} /> : "—"}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p style={{ fontSize: "11px", color: "var(--color-text-tertiary)", margin: 0 }}>
        {t(
          "«Визиты» — какую долю расставленных визитов сотрудник обязан закрыть. Сам список визитов задаётся на вкладке «Месяц».",
          "«Tashrif» — joylashtirilgan tashriflarning qancha ulushi yopilishi kerak. Ro'yxatning o'zi «Oy» bo'limida.",
        )}
      </p>
    </div>
  );
}
