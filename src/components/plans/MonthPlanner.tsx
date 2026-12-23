import { useMemo, useState } from "react";
import { CalendarDays, CalendarRange, ChevronDown, Eraser, Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { plural } from "@/lib/plural";
import { currentMonth, monthDays, monthLabel, weekdayOf } from "./month";
import { errorText } from "@/lib/error-text";
import { bizNow } from "@/lib/business-time";

/*
  ── Месяц целиком ───────────────────────────────────────────────────────────

  План визита ставился на ОДИН день: выбрать агента, выбрать территорию,
  сохранить — и так двадцать шесть раз, чтобы занять человека на месяц.
  Расписание (магазин × день недели) умело разворачиваться в планы, но лежало
  свёрнутым разделом внизу страницы и требовало ткнуть в каждую клетку таблицы
  «сорок магазинов × семь дней».

  Здесь месяц ставится одним движением: агент, территория, дни недели —
  «Расставить». И тут же видно, что получилось: сетка «агенты × числа месяца»,
  где клетка — сколько визитов стоит в этот день и сколько из них закрыто.

  Дни недели считаются в UTC, как на сервере: организация живёт в Ташкенте
  (+5), и местное время браузера сдвинуло бы «первое октября» на день.
*/

const WEEKDAYS_RU = [
  { dow: 1, ru: "ПН", uz: "DU" },
  { dow: 2, ru: "ВТ", uz: "SE" },
  { dow: 3, ru: "СР", uz: "CH" },
  { dow: 4, ru: "ЧТ", uz: "PA" },
  { dow: 5, ru: "ПТ", uz: "JU" },
  { dow: 6, ru: "СБ", uz: "SH" },
  { dow: 0, ru: "ВС", uz: "YA" },
];

const visitsWord = (n: number) => plural(n, "визит", "визита", "визитов");

type Overview = {
  days: string[];
  rows: Array<{
    agentId: number; agentName: string; templateShops: number;
    planned: number; visited: number; skipped: number;
    byDay: Record<string, { planned: number; visited: number; skipped: number }>;
  }>;
  totals: { planned: number; visited: number; skipped: number };
};

// ── Расстановка ───────────────────────────────────────────────────────────────
function SetupPanel({ month, lang, onDone }: { month: string; lang: string; onDone: () => void }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [agentId, setAgentId] = useState(0);
  /** 0 — «по расписанию агента»: дни берёт сервер из самого расписания. */
  const [territoryId, setTerritoryId] = useState(0);
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]);
  const [saveTemplate, setSaveTemplate] = useState(true);
  /*
    Прошедшие дни текущего месяца по умолчанию не заполняются.

    Визит, поставленный задним числом, никто уже не закроет — он навсегда
    останется «запланирован». А доля закрытых визитов и есть норма: расставь
    пятнадцатого числа весь месяц с первого — и выполнение сразу падает вдвое
    из-за дней, которых не было.
  */
  const [skipPast, setSkipPast] = useState(true);

  const { data: agents = [] } = trpc.agent.listAgents.useQuery();
  const { data: territories = [] } = trpc.territory.list.useQuery();
  const utils = trpc.useUtils();

  const byTemplate = territoryId === 0;
  /*
    Точки берутся тем же запросом, что и на сервере, — только действующие.
    В territory.list счётчик shopCount считает все, включая закрытые, и
    предпросмотр «40 визитов» разошёлся бы с реально поставленными 37.
  */
  const { data: territoryShops } = trpc.territory.getShops.useQuery(
    { territoryId },
    { enabled: territoryId > 0 },
  );

  /*
    Сколько визитов встанет — считается здесь же, до нажатия.

    «Расставить» без числа — это кнопка, после которой в базе появляется
    неизвестно сколько строк. Сорок точек по три дня в неделю дают полтораста
    визитов за месяц, и человек имеет право увидеть это заранее, а не в
    сообщении об успехе.
  */
  const isCurrentMonth = month === currentMonth();
  const fromDay = isCurrentMonth && skipPast ? bizNow().getDate() : undefined;
  const workDays = useMemo(
    () => monthDays(month)
      .filter(d => !fromDay || Number(d.slice(-2)) >= fromDay)
      .filter(d => weekdays.includes(weekdayOf(d))),
    [month, weekdays, fromDay],
  );
  const shopCount = territoryShops?.length ?? 0;
  const estimate = byTemplate ? null : shopCount * workDays.length;

  const planMonth = trpc.schedule.planMonth.useMutation({
    onSuccess: (r) => {
      utils.schedule.monthOverview.invalidate();
      utils.agent.getPlans.invalidate();
      notify.success(
        r.created === 0
          ? t(`Всё уже стояло: ${r.skipped} ${visitsWord(r.skipped)}`, `Hammasi allaqachon bor edi: ${r.skipped} tashrif`)
          : t(
            `Поставлено ${r.created} ${visitsWord(r.created)}${r.skipped ? `, уже были ${r.skipped}` : ""}`,
            `${r.created} tashrif qo'yildi${r.skipped ? `, ${r.skipped} tasi bor edi` : ""}`,
          ),
      );
      onDone();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const toggleDay = (dow: number) =>
    setWeekdays(prev => prev.includes(dow) ? prev.filter(d => d !== dow) : [...prev, dow].sort());

  const canRun = agentId > 0 && (byTemplate || (weekdays.length > 0 && shopCount > 0));

  return (
    <SectionCard icon={CalendarRange} title={t("Расставить визиты на месяц", "Oyga tashriflarni joylashtirish")}
      note={t("Кто, по каким точкам и в какие дни", "Kim, qaysi nuqtalar va qaysi kunlar")}>
      <div className="form-stack">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="field">
            <span>{t("Сотрудник", "Xodim")}</span>
            <PremiumSelect
              value={String(agentId)}
              onChange={v => setAgentId(Number(v))}
              width="100%"
              aria-label={t("Сотрудник", "Xodim")}
              options={[
                { value: "0", label: t("Выберите…", "Tanlang…") },
                ...agents.map(a => ({ value: String(a.id), label: a.name })),
              ]}
            />
          </div>
          <div className="field">
            <span>{t("Что ставим", "Nima qo'yamiz")}</span>
            <PremiumSelect
              value={String(territoryId)}
              onChange={v => setTerritoryId(Number(v))}
              width="100%"
              aria-label={t("Что ставим", "Nima qo'yamiz")}
              options={[
                { value: "0", label: t("По расписанию сотрудника", "Xodim jadvali bo'yicha") },
                ...territories.map(tr => ({
                  value: String(tr.id),
                  label: `${tr.name} — ${tr.shopCount} ${t(plural(Number(tr.shopCount), "точка", "точки", "точек"), "nuqta")}`,
                })),
              ]}
            />
          </div>
        </div>

        {/*
          При работе по расписанию дни недели не спрашиваются: у каждой точки в
          нём свои дни, и общий переключатель здесь означал бы не то, что
          показывает. Вместо него — прямая подсказка, откуда возьмутся дни.
        */}
        {byTemplate ? (
          <p className="quiet-line">
            {t(
              "Дни возьмутся из расписания сотрудника — у каждой точки свои. Расписание настраивается на вкладке «День», в разделе «Расписание визитов».",
              "Kunlar xodim jadvalidan olinadi — har bir nuqtaning o'z kuni bor. Jadval «Kun» bo'limida, «Tashrif jadvali»da sozlanadi.",
            )}
          </p>
        ) : (
          <div className="field">
            <span>{t("Дни недели", "Hafta kunlari")}</span>
            <div role="group" aria-label={t("Дни недели", "Hafta kunlari")} className="day-toggles">
              {WEEKDAYS_RU.map(d => (
                <button key={d.dow} type="button" aria-pressed={weekdays.includes(d.dow)} onClick={() => toggleDay(d.dow)} className="day-toggle">
                  {lang === "uz" ? d.uz : d.ru}
                </button>
              ))}
            </div>
          </div>
        )}

        {(!byTemplate || isCurrentMonth) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {!byTemplate && (
              <label className="check-line" data-on={saveTemplate || undefined}>
                <input type="checkbox" checked={saveTemplate} onChange={e => setSaveTemplate(e.target.checked)} />
                <span>
                  {t("Запомнить расписанием", "Jadval sifatida eslab qolish")}
                  <small>{t("Следующий месяц — одной кнопкой", "Keyingi oy bir tugma bilan")}</small>
                </span>
              </label>
            )}
            {isCurrentMonth && (
              <label className="check-line" data-on={skipPast || undefined}>
                <input type="checkbox" checked={skipPast} onChange={e => setSkipPast(e.target.checked)} />
                <span>
                  {t("Не заполнять прошедшие дни", "O'tgan kunlarni to'ldirmaslik")}
                  <small>{t("Визит задним числом никто не закроет", "O'tgan kundagi tashrifni hech kim yopmaydi")}</small>
                </span>
              </label>
            )}
          </div>
        )}
      </div>

      <div className="form-end">
        {estimate != null && estimate > 0 && (
          <p className="quiet-line">
            {t(
              `${shopCount} ${plural(shopCount, "точка", "точки", "точек")} × ${workDays.length} ${plural(workDays.length, "день", "дня", "дней")}${fromDay ? `, начиная с ${fromDay}-го` : ` в месяце ${monthLabel(month, lang).toLowerCase()}`}`,
              `${shopCount} nuqta × ${workDays.length} kun`,
            )}
          </p>
        )}
        <button
          type="button"
          onClick={() => planMonth.mutate({
            agentId, month,
            territoryId: byTemplate ? undefined : territoryId,
            weekdays: byTemplate ? undefined : weekdays,
            saveTemplate: byTemplate ? false : saveTemplate,
            fromDay,
          })}
          disabled={!canRun || planMonth.isPending}
          className="neo-btn-primary form-submit"
        >
          {planMonth.isPending && <Loader2 size={16} className="animate-spin" />}
          {estimate != null && estimate > 0
            ? t(`Расставить — ${estimate} ${visitsWord(estimate)}`, `Joylashtirish — ${estimate} tashrif`)
            : t("Расставить месяц", "Oyni joylashtirish")}
        </button>
      </div>
    </SectionCard>
  );
}

// ── Сетка месяца ──────────────────────────────────────────────────────────────
type OverviewRow = Overview["rows"][number];

/** Клетка дня: сколько визитов стоит и закрыт ли день. */
function DayCell({ row, day, lang, dayNumber }: { row: OverviewRow; day: string; lang: string; dayNumber?: boolean }) {
  const cell = row.byDay[day];
  const planned = cell?.planned ?? 0;
  const done = (cell?.visited ?? 0) + (cell?.skipped ?? 0);
  const date = day.split("-").reverse().join(".");
  const title = planned > 0
    ? lang === "uz" ? `${date}: ${planned} tashrif, ${done} yopilgan` : `${date}: ${planned} ${visitsWord(planned)}, закрыто ${done}`
    : date;
  return (
    <span className="month-cell" title={title} data-state={planned === 0 ? undefined : done >= planned ? "done" : "planned"}>
      {dayNumber && <small>{Number(day.slice(-2))}</small>}{planned || ""}
    </span>
  );
}

function MonthGrid({ data, lang }: { data: Overview; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();
  const tablet = useIsTablet();

  const pctOf = (row: OverviewRow) => row.planned > 0 ? Math.round((row.visited / row.planned) * 100) : 0;
  const empty = (row: OverviewRow) => row.planned > 0 ? null : row.templateShops > 0
    ? t(`расписание есть (${row.templateShops})`, `jadval bor (${row.templateShops})`)
    : t("месяц не расставлен", "oy joylashtirilmagan");
  const sum = (row: OverviewRow) => <><b>{row.visited}</b> / {row.planned}{row.planned > 0 && <small>{pctOf(row)}%</small>}</>;

  /*
    Тридцать одна клетка в строку помещается только на компьютере. Уже —
    каждому сотруднику свой листок календаря: неделя в строку, как на стене.
  */
  if (phone || tablet) {
    const first = (weekdayOf(data.days[0]) + 6) % 7;
    return (
      <div className="month-cards">
        {data.rows.map(row => (
          <details key={row.agentId} className="month-card" open={!phone || data.rows.length === 1}>
            <summary>
              <span className="min-w-0"><b>{row.agentName}</b>{empty(row) && <small>{empty(row)}</small>}</span>
              <span className="month-sum">{sum(row)}</span>
              <ChevronDown size={18} />
            </summary>
            <div className="month-sheet">
              {WEEKDAYS_RU.map(d => <i key={d.dow}>{lang === "uz" ? d.uz : d.ru}</i>)}
              {Array.from({ length: first }, (_, i) => <span key={`pad${i}`} />)}
              {data.days.map(day => <DayCell key={day} row={row} day={day} lang={lang} dayNumber />)}
            </div>
          </details>
        ))}
      </div>
    );
  }

  return (
    <table className="month-table">
      <thead>
        <tr>
          <th data-col="name">{t("Сотрудник", "Xodim")}</th>
          {data.days.map(day => <th key={day} data-rest={weekdayOf(day) === 0 || undefined}>{Number(day.slice(-2))}</th>)}
          <th data-col="sum">{t("Факт / план", "Fakt / reja")}</th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map(row => (
          <tr key={row.agentId}>
            <td data-col="name"><b>{row.agentName}</b>{empty(row) && <small>{empty(row)}</small>}</td>
            {data.days.map(day => <td key={day}><DayCell row={row} day={day} lang={lang} /></td>)}
            <td data-col="sum"><span className="month-sum">{sum(row)}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ── Вкладка «Месяц» ───────────────────────────────────────────────────────────
export function MonthPlanner({ month, lang }: { month: string; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();

  const { data, isLoading } = trpc.schedule.monthOverview.useQuery({ month });

  const clearMonth = trpc.schedule.clearMonth.useMutation({
    onSuccess: (r) => {
      utils.schedule.monthOverview.invalidate();
      utils.agent.getPlans.invalidate();
      notify.success(t(
        `Убрано ${r.deleted} незакрытых визитов${r.kept ? `, ${r.kept} с отметками сохранены` : ""}`,
        `${r.deleted} yopilmagan tashrif olib tashlandi${r.kept ? `, ${r.kept} belgilangan saqlandi` : ""}`,
      ));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const askClear = async () => {
    const ok = await confirm({
      title: t("Убрать незакрытые визиты?", "Yopilmagan tashriflar olib tashlansinmi?"),
      message: t(
        `Из ${monthLabel(month, lang).toLowerCase()} у всех сотрудников будут убраны визиты со статусом «запланирован». Посещённые и отказы останутся — это уже история работы.`,
        `${monthLabel(month, lang)} oyidan «rejalashtirilgan» tashriflar olib tashlanadi. Tashrif qilinganlar saqlanadi.`,
      ),
      confirmText: t("Убрать", "Olib tashlash"),
      danger: true,
    });
    if (ok) clearMonth.mutate({ month });
  };

  const totals = data?.totals;
  const pct = totals && totals.planned > 0 ? Math.round((totals.visited / totals.planned) * 100) : 0;

  return (
    <>
      {dialog}

      <SetupPanel month={month} lang={lang} onDone={() => utils.schedule.monthOverview.invalidate()} />

      <SectionCard icon={CalendarDays} color="blue" title={monthLabel(month, lang)}
        note={totals && t(
          `${totals.planned} ${visitsWord(totals.planned)}, закрыто ${totals.visited}${totals.planned > 0 ? ` · ${pct}%` : ""}`,
          `${totals.planned} tashrif, ${totals.visited} yopilgan${totals.planned > 0 ? ` · ${pct}%` : ""}`,
        )}
        actions={
          <button type="button" onClick={askClear} disabled={clearMonth.isPending || !totals?.planned} className="tool-btn tool-btn-wide">
            {clearMonth.isPending ? <Loader2 size={16} className="animate-spin" /> : <Eraser size={16} />}
            {t("Убрать незакрытые", "Yopilmaganlarni olib tashlash")}
          </button>
        }>
        {isLoading ? (
          <div className="flex justify-center" style={{ padding: 32 }}><Loader2 size={22} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>
        ) : !data || data.rows.length === 0 ? (
          <p className="quiet-line">
            {t("В организации нет активных агентов — планировать не для кого.",
               "Tashkilotda faol agentlar yo'q — reja tuzish uchun hech kim yo'q.")}
          </p>
        ) : (
          <MonthGrid data={data} lang={lang} />
        )}
      </SectionCard>
    </>
  );
}
