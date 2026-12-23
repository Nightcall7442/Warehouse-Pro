import { useState } from "react";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { Link } from "react-router";
import { bizToday, format } from "@/lib/business-time";
import { ScrollText, FileDown, Search, ChevronRight } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate, useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { FiltersPanel, FilterGroup } from "@/components/FiltersPanel";
import { Pager } from "@/components/Pager";
import { RowCard } from "@/components/RowCard";
import { exportToExcel } from "@/lib/excel";
import { SectionNotice } from "@/components/SectionNotice";
import { PremiumSelect } from "@/components/PremiumSelect";
import { errorText } from "@/lib/error-text";
import { DateRangePicker } from "@/components/DateRangePicker";
import { shiftDay } from "@/lib/date-range";

/**
 * Полный архив задолженности: кто когда взял в долг и кто когда погасил.
 *
 * ── Что это отвечает ────────────────────────────────────────────────────────
 *
 * Должники рядом показывают, СКОЛЬКО висит прямо сейчас. Здесь — КОГДА это
 * случилось, и за всё время, а не за выбранный месяц: «даже годы спустя, кто
 * когда взял долг и когда оплатил».
 *
 * Отсюда две вещи, без которых экран отвечал бы наполовину:
 *
 *   · период по умолчанию ПУСТ — это весь архив, а не текущий месяц. Даты
 *     сужают его, если нужно;
 *   · страницы, а не предел строк. Прежняя оболочка обрезала список и честно
 *     писала «показано не всё» — но на вопрос «а что было в позапрошлом году»
 *     такой ответ не годится, он звучит «а дальше не знаю».
 *
 * Итоги над таблицей считаются по ВСЕМУ набору под фильтрами, а не по видимой
 * странице: «взяли столько, погасили столько» — ответ про архив, а не про
 * пятьдесят строк на экране.
 *
 * ── Документ в строке ───────────────────────────────────────────────────────
 *
 * Номер заказа — ссылка на сам заказ. Спор о долге почти всегда упирается в
 * «а что это за отгрузка», и переход к документу здесь избавляет от поиска
 * заказа по номеру в другом разделе.
 */

/** Виды движения долга. Слово из базы человеку не показывается. */
const KIND: Record<string, { ru: string; uz: string }> = {
  order:   { ru: "Взял в долг",       uz: "Qarzga oldi" },
  payment: { ru: "Погасил",           uz: "To'ladi" },
  debt:    { ru: "Начислено вручную", uz: "Qo'lda hisoblandi" },
  return:  { ru: "Возврат товара",    uz: "Mahsulot qaytdi" },
};

const PAGE_SIZE = 50;

/** «2026-12-23» → «23.12.2026»: код базы на экране не показывается. */
const dmy = (day: string) => day.split("-").reverse().join(".");

type Kind = "order" | "payment" | "debt" | "return";

export function DebtJournalPanel() {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const utils = trpc.useUtils();

  // Пустые даты — весь архив. Это и есть ответ на «за всё время».
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  /*
    Период выбирается готовыми отрезками, а не двумя полями даты.

    Родные поля type="date" в пустом виде показывают «дд.мм.гггг» — то есть по
    умолчанию экран встречал двумя незаполненными полями, и «за всё время»
    выглядело как «вы забыли выбрать даты». Отрезки называют ответ словами, а
    поля даты появляются, только когда человек просит свой период.
  */
  const [span, setSpan] = useState<"all" | "30" | "90" | "365" | "custom">("all");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [page, setPage] = useState(1);
  useScrollTopOnChange(page);
  const debouncedSearch = useDebouncedValue(search, 350);

  const { data, isLoading, isLoadingError, error, refetch } = trpc.shop.debtJournal.useQuery({
    dateFrom: from || undefined,
    // День, а не момент: границы ташкентских суток ставит сервер, и последнее
    // число входит в период целиком.
    dateTo: to || undefined,
    search: debouncedSearch.trim() || undefined,
    kind: kind || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  /** Сброс на первую страницу: иначе новый фильтр открывается на сороковой. */
  const refilter = (apply: () => void) => { apply(); setPage(1); };

  /** Готовый отрезок в две даты. «Всё время» — это отсутствие обеих. */
  const pickSpan = (next: typeof span) => refilter(() => {
    setSpan(next);
    if (next === "custom") return;
    if (next === "all") { setFrom(""); setTo(""); return; }
    // Местные даты, а не toISOString(): в Ташкенте до пяти утра UTC-строка
    // давала вчерашнее число, и «30 дней» кончались вчера.
    const today = bizToday();
    setFrom(shiftDay(today, -Number(next)));
    setTo(today);
  });

  const toExcel = async () => {
    /*
      В файл уходит ВЕСЬ набор под фильтрами, а не видимая страница: файл со
      «страницы 1 из 40» ответом на вопрос «за всё время» не является.
    */
    const all = await utils.shop.debtJournal.fetch({
      dateFrom: from || undefined,
      dateTo: to || undefined,
      search: debouncedSearch.trim() || undefined,
      kind: kind || undefined,
      all: true,
    });
    const rows = all.rows.map(r => ({
      "Дата": format(new Date(r.date), "dd.MM.yyyy HH:mm"),
      "Магазин": r.shopName,
      "Город": r.city ?? "—",
      "Агент": r.agentName ?? "—",
      "Операция": KIND[r.kind]?.ru ?? "—",
      "Документ": r.doc ?? r.note ?? "—",
      // Взятое и погашенное — разные столбцы, а не одна колонка со знаком: так
      // сумму по каждому виду видно в Excel без формул.
      "Взял в долг": r.amount > 0 ? r.amount : "",
      "Погасил": r.amount < 0 ? -r.amount : "",
    }));
    await exportToExcel(rows, `debt-journal-${from || "all"}_${to || "now"}`, "Архив задолженности",
      from || to ? `Архив задолженности за ${from || "начало"} — ${to || "сегодня"}` : "Архив задолженности за всё время");
  };

  if (isLoadingError) {
    return (
      <SectionNotice
        kind="error"
        message={[
          t("Не удалось собрать архив.", "Arxivni yig'ib bo'lmadi."),
          errorText(error),
        ].filter(Boolean).join(" ")}
        onRetry={refetch}
      />
    );
  }

  const KINDS: { value: Kind | ""; label: string }[] = [
    { value: "", label: t("Все операции", "Barcha amallar") },
    ...(Object.keys(KIND) as Kind[]).map(k => ({ value: k, label: KIND[k][lang] })),
  ];
  const SPANS: { value: typeof span; label: string }[] = [
    { value: "all", label: t("За всё время", "Butun davr") },
    { value: "30", label: t("30 дней", "30 kun") },
    { value: "90", label: t("90 дней", "90 kun") },
    { value: "365", label: t("Год", "Yil") },
  ];
  /*
    Календарь вместо пары полей даты: пустые «дд.мм.гггг» читались как
    незаполненная форма. Пустой период здесь — «за всё время» (это говорит
    список рядом), а кнопка предлагает выбрать даты.
  */
  const calendar = (
    <DateRangePicker
      from={from}
      to={to}
      max={bizToday()}
      onChange={(f, tt) => refilter(() => { setSpan("custom"); setFrom(f); setTo(tt); })}
      placeholder={t("Выбрать даты", "Sanani tanlang")}
      active={span === "custom"}
      align="start"
      aria-label={t("Период", "Davr")}
      testId="debt-journal-range"
    />
  );
  const kindWord = (r: { kind: string }) => KIND[r.kind]?.[lang] ?? "—";
  /*
    Номер заказа — ссылка: спор о долге почти всегда упирается в «а что это за
    отгрузка».
  */
  const doc = (r: { orderId: number | null; doc: string | null; note: string | null }) => (r.orderId && r.doc
    ? <Link to={`/orders/${r.orderId}`} className="report-link">{r.doc}<ChevronRight size={13} aria-hidden /></Link>
    : (r.doc ?? r.note ?? null));

  return (
    <div>
      <div className="report-head" style={{ flexWrap: "nowrap" }}>
        <div className="min-w-0">
          <h3><ScrollText size={16} aria-hidden /> <span>{t("Архив задолженности", "Qarzdorlik arxivi")}</span></h3>
          <p style={{ margin: "2px 0 0" }}>
            {!from && !to
              ? t("за всё время", "butun davr uchun")
              : `${from ? dmy(from) : t("начало", "boshidan")} — ${to ? dmy(to) : t("сегодня", "bugun")}`}
          </p>
        </div>
        <button type="button" onClick={toExcel} className={"tool-btn" + (phone ? "" : " tool-btn-wide")} aria-label="Excel">
          <FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}
        </button>
      </div>

      <div className="report-search">
        <div className="relative min-w-0" style={{ flex: "1 1 160px" }}>
          <Search size={17} aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: "var(--color-text-tertiary)" }} />
          <input className="tool-search" placeholder={t("Магазин…", "Do'kon…")}
            value={search} onChange={e => refilter(() => setSearch(e.target.value))} />
        </div>
        {phone ? (
          <FiltersPanel phone count={(kind ? 1 : 0) + (span !== "all" ? 1 : 0)}
            label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")} done={t("Показать", "Ko'rsatish")}
            resetLabel={t("Сбросить", "Tozalash")} onReset={() => { pickSpan("all"); setKind(""); }}>
            <FilterGroup label={t("Период", "Davr")}>
              {SPANS.map(s => <button key={s.value} type="button" className="pick-chip" aria-pressed={span === s.value} onClick={() => pickSpan(s.value)}>{s.label}</button>)}
              {calendar}
            </FilterGroup>
            <FilterGroup label={t("Вид операции", "Amal turi")}>
              {KINDS.map(k => <button key={k.value} type="button" className="pick-chip" aria-pressed={kind === k.value} onClick={() => refilter(() => setKind(k.value))}>{k.label}</button>)}
            </FilterGroup>
          </FiltersPanel>
        ) : (
          <>
            <PremiumSelect value={kind} onChange={v => refilter(() => setKind(v as Kind | ""))} options={KINDS}
              width="156px" aria-label={t("Вид операции", "Amal turi")} />
            <PremiumSelect value={span} onChange={v => pickSpan(v as typeof span)}
              options={[...SPANS, { value: "custom", label: t("Свой период", "O'z davri") }]}
              width="140px" aria-label={t("Период", "Davr")} />
            {calendar}
          </>
        )}
      </div>

      {/* Уперлись в предел выборки — сказать вслух. Молча укоротить архив
          значит соврать про период. */}
      {data?.truncated && (
        <p className="report-hint" style={{ margin: "0 0 12px", color: "var(--color-warning-text)" }}>
          {t("Движений слишком много — показаны не все. Сузьте период или отберите магазин.",
             "Harakatlar juda ko'p — hammasi ko'rsatilmagan. Davrni toraytiring yoki do'konni tanlang.")}
        </p>
      )}

      {/* Итог по всему набору, а не по странице: это ответ про архив. */}
      {data && (
        <div className="report-cells" style={{ marginBottom: 16 }}>
          <div data-tone="danger"><span>{t("Взяли в долг", "Qarzga olindi")}</span><b>{fmt(data.totals.taken)}</b></div>
          <div data-tone="success"><span>{t("Погасили", "To'landi")}</span><b>{fmt(data.totals.paid)}</b></div>
          <div><span>{t("Изменение долга", "Qarz o'zgarishi")}</span><b>{fmt(data.totals.taken - data.totals.paid)}</b></div>
          <div><span>{t("Движений", "Harakatlar")}</span><b>{data.total.toLocaleString("ru-RU")}</b></div>
        </div>
      )}

      {isLoading ? (
        <div className="h-32 bg-surface-light animate-pulse rounded-xl" />
      ) : (data?.rows.length ?? 0) === 0 ? (
        <SectionNotice kind="empty" message={t("Движений по долгам не найдено", "Qarz harakatlari topilmadi")} />
      ) : phone ? (
        <div className="list-flat">
          {data!.rows.map((r, i) => (
            <RowCard key={`${r.kind}-${r.shopId}-${i}`}
              title={<Link to={`/shops/${r.shopId}`} className="report-name">{r.shopName}</Link>}
              value={`${r.amount > 0 ? "+" : "−"}${fmt(Math.abs(r.amount))}`} tone={r.amount > 0 ? "danger" : "success"}
              note={<div className="flex items-center justify-between gap-3">
                <span>{[format(new Date(r.date), "dd.MM.yyyy"), kindWord(r), r.agentName].filter(Boolean).join(" · ")}</span>
                {r.orderId && r.doc && doc(r)}
              </div>} />
          ))}
        </div>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Дата", "Sana")}</th>
              <th>{t("Магазин", "Do'kon")}</th>
              {!tablet && <th>{t("Агент", "Agent")}</th>}
              <th>{t("Операция", "Amal")}</th>
              {!tablet && <th>{t("Документ", "Hujjat")}</th>}
              <th className="num">{t("Взял в долг", "Qarzga oldi")}</th>
              <th className="num">{t("Погасил", "To'ladi")}</th>
            </tr>
          </thead>
          <tbody>
            {data!.rows.map((r, i) => (
              <tr key={`${r.kind}-${r.shopId}-${i}`}>
                <td data-quiet style={{ whiteSpace: "nowrap" }}>{format(new Date(r.date), "dd.MM.yyyy")}</td>
                <td>
                  <Link to={`/shops/${r.shopId}`} className="report-name">{r.shopName}</Link>
                  {tablet && r.agentName && <small>{r.agentName}</small>}
                </td>
                {!tablet && <td data-quiet>{r.agentName ?? "—"}</td>}
                <td>{kindWord(r)}{tablet && doc(r) && <small>{doc(r)}</small>}</td>
                {!tablet && <td data-quiet>{doc(r) ?? "—"}</td>}
                <td className="num" style={{ fontWeight: 600, color: "var(--color-danger-text)" }}>{r.amount > 0 ? fmt(r.amount) : ""}</td>
                <td className="num" style={{ fontWeight: 600, color: "var(--color-success-text)" }}>{r.amount < 0 ? fmt(-r.amount) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {data && data.total > data.pageSize && (
        <div style={{ marginTop: 16 }}><Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} /></div>
      )}
    </div>
  );
}
