import { useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, FileDown, HandCoins, Loader2, Search, SlidersHorizontal, Wallet } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { exportToExcel } from "@/lib/excel";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { plural } from "@/lib/plural";
import { ActionBar } from "@/components/ActionBar";
import { useConfirm } from "@/components/ConfirmDialog";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PageHead } from "@/components/PageHead";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SectionNotice } from "@/components/SectionNotice";
import { PayoutDetail } from "@/components/salaries/PayoutDetail";
import { PayoutModal } from "@/components/salaries/PayoutModal";
import { PayoutsJournal } from "@/components/salaries/PayoutsJournal";
import { SalaryFund } from "@/components/salaries/SalaryFund";
import { SalaryCards, SalaryTable } from "@/components/salaries/SalaryList";
import { SalaryModal } from "@/components/salaries/SalaryModal";
import { heldOf, payoutNo, periodLabel, PERIODS, type PaidTo, type Payout, type PeriodKind, type SalaryRow } from "@/components/salaries/salary-model";
import { finder } from "@contracts/search-text";

/**
 * Зарплаты — сколько организация начислила за период, сколько отдала и сколько
 * осталась должна.
 *
 * Начисление складывается из частей, и экран показывает их отдельно, потому что
 * вопрос директора обычно не «сколько всего», а «почему столько»:
 *
 *   • оклад — из плановой суммы по сотруднику;
 *   • комиссия — процент от того, что человек продал;
 *   • доставки, обед и дорожные — у тех, кто ездит.
 *
 * Премии (два процента от продаж, умноженные на балл KPI) нет по решению
 * владельца 11.09.2026: их не назначал ни арендатор, ни платформа. Балл KPI
 * остался и показывает работу, но денег больше не двигает.
 *
 * У оператора, супервайзера и курьера комиссия выходит нулём сама собой: она
 * считается от заказов, которые человек ОФОРМИЛ, а они их не оформляют.
 *
 * Начисленное — ещё не отданное: у каждой выдачи есть номер, дата, сумма и тот,
 * кто её сделал; аванс отличается только тем, что выдан до конца периода.
 *
 * Части экрана — в src/components/salaries.
 */
export default function Salaries() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);
  const phone = useIsMobile();
  // И на ноутбуке 1280–1366 восемь колонок не помещались: край с кнопками уходил под обрез карточки.
  const tight = useMedia("(min-width: 768px) and (max-width: 1439.98px)");
  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();

  const [period, setPeriod] = useState<PeriodKind>("month");
  const [offset, setOffset] = useState(0);
  const [tab, setTab] = useState<"accruals" | "payouts">("accruals");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search);
  const [role, setRole] = useState("");
  const [onlyDue, setOnlyDue] = useState(false);
  const [paying, setPaying] = useState<{ row: SalaryRow; due: number } | null>(null);
  const [editing, setEditing] = useState<SalaryRow | null>(null);
  const [viewing, setViewing] = useState<Payout | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  /*
    keepPreviousData: без него каждое нажатие стрелки обнуляет data, и экран
    падает в скелетон — листать месяцы становится похоже на перезагрузку.
  */
  const { data, isLoading, isLoadingError, isPlaceholderData, refetch } = trpc.kpi.salaryReport.useQuery(
    { period, offset },
    { placeholderData: keepPreviousData },
  );
  const paidQuery = trpc.kpi.payouts.useQuery(
    { period, offset },
    { placeholderData: keepPreviousData },
  );

  const recordPayout = trpc.kpi.recordPayout.useMutation();

  /*
    Выдавать можно, только когда начисленное и выданное — свежие и за один
    период. Пока выплаты не загрузились, остаток равен всему начисленному, а
    при листании на экране ещё цифры прошлого месяца: нажатие в этот момент
    выдавало деньги второй раз или не за тот месяц.

    Квартал — только посмотреть: выдача относится к одному месяцу.
  */
  const canPay = period !== "quarter" && !!data && !isPlaceholderData
    && paidQuery.isSuccess && !paidQuery.isPlaceholderData && !paidQuery.isFetching;
  const payHint = period === "quarter" ? t("Выдают по месяцам — выберите «Месяц»", "Oylar bo'yicha beriladi — «Oy»ni tanlang") : undefined;

  const allRows = useMemo(() => {
    const list = (data ?? []) as SalaryRow[];
    // Самые дорогие сверху: директор смотрит этот экран, чтобы понять, куда
    // уходит фонд, а не чтобы читать список по алфавиту.
    return [...list].sort((a, b) => b.totalSalary - a.totalSalary);
  }, [data]);

  const paidByUser = useMemo(() => {
    const map = new Map<number, PaidTo>();
    for (const p of (paidQuery.data ?? []) as Payout[]) {
      const cur = map.get(p.userId) ?? { total: 0, advances: 0, entries: [] };
      const sum = Number(p.amount ?? 0);
      cur.total += sum;
      if (p.kind === "advance") cur.advances += sum;
      cur.entries.push(p);
      map.set(p.userId, cur);
    }
    return map;
  }, [paidQuery.data]);

  const dueOf = (r: SalaryRow) => Number(r.totalSalary ?? 0) - (paidByUser.get(r.agentId)?.total ?? 0);

  const rows = useMemo(() => {
    const hit = finder(debouncedSearch);
    return allRows.filter(r => {
      if (role && r.role !== role) return false;
      if (onlyDue && dueOf(r) <= 0) return false;
      return hit(r.agentName);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRows, role, onlyDue, debouncedSearch, paidByUser]);

  const totals = useMemo(() => {
    const accrued = allRows.reduce(
      (acc, r) => ({
        base:       acc.base + Number(r.baseSalary ?? 0),
        commission: acc.commission + Number(r.commissionAmount ?? 0),
        delivery:   acc.delivery + Number(r.deliveryPay ?? 0),
        allowance:  acc.allowance + Number(r.allowancePay ?? 0),
        held:       acc.held + heldOf(r),
        total:      acc.total + Number(r.totalSalary ?? 0),
      }),
      { base: 0, commission: 0, delivery: 0, allowance: 0, held: 0, total: 0 },
    );
    // Выплачено — по всем записям периода, включая тех, кого уже нет в
    // списке: деньги из кассы ушли, и прятать их нельзя.
    const paid = [...paidByUser.values()].reduce((s, v) => s + v.total, 0);
    const advances = [...paidByUser.values()].reduce((s, v) => s + v.advances, 0);
    /*
      Остаток — по каждому отдельно и не ниже нуля. Переплата одному не
      закрывает долг перед другим, а вычесть её из общего числа значило бы
      показать директору меньше, чем он на самом деле должен раздать.
    */
    const due = allRows.reduce(
      (s, r) => s + Math.max(0, Number(r.totalSalary ?? 0) - (paidByUser.get(r.agentId)?.total ?? 0)),
      0,
    );
    return { ...accrued, paid, advances, due };
  }, [allRows, paidByUser]);

  const payouts = useMemo(() => {
    const hit = finder(debouncedSearch);
    return ((paidQuery.data ?? []) as Payout[]).filter(p => hit(p.userName, payoutNo(p)));
  }, [paidQuery.data, debouncedSearch]);

  const roleOptions = useMemo(() => {
    const seen = [...new Set(allRows.map(r => r.role))];
    return [
      { value: "", label: t("Все роли", "Barcha lavozimlar") },
      ...seen.map(r => ({ value: r, label: labelled(ROLE_LABEL, r, lang) })),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allRows, lang]);

  const when = periodLabel(period, offset, lang);

  const exportSheet = () => {
    // «ИТОГО» ведомости складывало один «Остаток»; на узбекском — ничего.
    const MONEY = [
      t("Оклад", "Maosh"), t("Комиссия", "Komissiya"), t("За доставки", "Yetkazish uchun"), t("Обед и дорожные", "Tushlik va yo'l"),
      t("Вычет за визиты", "Tashriflar uchun ushlab qolish"), t("Недостача, удержано", "Kamomad, ushlab qolindi"),
      t("Начислено", "Hisoblangan"), t("Выплачено", "To'langan"), t("Остаток", "Qoldiq"),
    ];
    void exportToExcel(
      rows.map(r => ({
        [t("Сотрудник", "Xodim")]: r.agentName,
        [t("Роль", "Lavozim")]: labelled(ROLE_LABEL, r.role, lang),
        [t("Оклад", "Maosh")]: Number(r.baseSalary ?? 0),
        [t("Комиссия", "Komissiya")]: Number(r.commissionAmount ?? 0),
        [t("За доставки", "Yetkazish uchun")]: Number(r.deliveryPay ?? 0),
        [t("Обед и дорожные", "Tushlik va yo'l")]: Number(r.allowancePay ?? 0),
        [t("Вычет за визиты", "Tashriflar uchun ushlab qolish")]: Number(r.breakdown?.fraudDeduction ?? 0),
        [t("Недостача, удержано", "Kamomad, ushlab qolindi")]: Number(r.breakdown?.cashShortage ?? 0),
        [t("Начислено", "Hisoblangan")]: Number(r.totalSalary ?? 0),
        [t("Выплачено", "To'langan")]: paidByUser.get(r.agentId)?.total ?? 0,
        [t("Остаток", "Qoldiq")]: dueOf(r),
      })),
      `salaries-${period}-${offset}`,
      t("Зарплаты", "Ish haqi"),
      `${t("Ведомость", "Vedomost")} — ${when}`,
      { sum: MONEY },
    );
  };

  /*
    Выдать всем остаток разом.

    Зарплату раздают в один день всей команде, и по одному человеку это
    двадцать открытых окон. Подтверждение обязательно: деньги, и отменить
    записи нельзя.
  */
  const payEveryone = async () => {
    if (period === "quarter") return;
    const targets = rows.map(r => ({ r, due: dueOf(r) })).filter(x => x.due > 0);
    if (!targets.length) { notify.info(t("Некому выплачивать — остатков нет", "To'lanadigan qoldiq yo'q")); return; }
    const sum = targets.reduce((s, x) => s + x.due, 0);
    const ok = await confirm({
      title: t(`Выплатить ${targets.length} ${plural(targets.length, "сотруднику", "сотрудникам", "сотрудникам")}?`, `${targets.length} xodimga to'lansinmi?`),
      message: t(
        `Будет записано ${fmt(sum)} — каждому его остаток за ${when}. Записи выплат нельзя изменить или удалить.`,
        `${fmt(sum)} yoziladi — har biriga o'z qoldig'i. Yozuvlarni o'zgartirib yoki o'chirib bo'lmaydi.`,
      ),
      confirmText: t("Выплатить", "To'lash"),
    });
    if (!ok) return;

    setBulkBusy(true);
    let done = 0;
    try {
      for (const { r, due } of targets) {
        await recordPayout.mutateAsync({ userId: r.agentId, amount: due.toFixed(2), kind: "payout", period, offset });
        done++;
      }
      notify.success(t(`Выплачено ${done}`, `${done} ta to'landi`));
    } catch (e) {
      // Часть уже записана — сказать об этом важнее, чем показать текст ошибки:
      // повторное нажатие выдаст ровно оставшихся, потому что остаток пересчитан.
      const why = errorText(e as { message: string });
      notify.error(t(`Записано ${done} из ${targets.length}: ${why}`, `${targets.length} dan ${done} yozildi: ${why}`));
    } finally {
      // Сначала свежие остатки, потом кнопка: иначе второе нажатие выдаёт всё заново.
      await utils.kpi.payouts.invalidate();
      setBulkBusy(false);
    }
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  const choosePeriod = (next: PeriodKind) => { setPeriod(next); setOffset(0); };
  const accruals = tab === "accruals";
  const sheet = { icon: FileDown, label: t("Ведомость", "Vedomost"), onClick: exportSheet, testId: "salaries-export" };

  const tabs = (
    <div role="tablist" aria-label={t("Раздел", "Bo'lim")} className={`seg${phone ? " seg-wide" : ""}`}>
      {([["accruals", t("Начисления", "Hisoblangan")], ["payouts", `${t("Выплаты", "To'lovlar")} · ${(paidQuery.data ?? []).length}`]] as const).map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} data-testid={`salaries-tab-${key}`}>{label}</button>
      ))}
    </div>
  );
  const find = (
    <div className="tool-find">
      <Search size={17} />
      <input className="tool-search" placeholder={accruals ? t("Имя сотрудника", "Xodim ismi") : t("Имя или номер выплаты", "Ism yoki to'lov raqami")} data-hotkey-search=""
        aria-label={t("Поиск по имени", "Ism bo'yicha qidirish")} value={search} onChange={e => setSearch(e.target.value)} data-testid="salaries-search" />
    </div>
  );
  const list = { rows, allCount: allRows.length, paidByUser, dueOf, canPay: canPay && !bulkBusy, payHint, period, offset, fmt, lang, t,
    onPay: (row: SalaryRow) => setPaying({ row, due: dueOf(row) }), onEdit: setEditing };

  return (
    <div className="page-stack">
      <div className="report-top" data-plain="">
        <PageHead quiet title={t("Зарплаты", "Ish haqi")}
          subtitle={isLoading ? t("Считаем…", "Hisoblanmoqda…") : t(`${allRows.length} ${plural(allRows.length, "сотрудник", "сотрудника", "сотрудников")} · ${when}`, `${allRows.length} xodim · ${when}`)} />
        <div className="report-period">
          {/* Листалка периодов. Вперёд дальше текущего — некуда. */}
          <div className="range-pills wage-when" role="group" aria-label={t("Период", "Davr")}>
            <button type="button" onClick={() => setOffset(o => o + 1)} className="range-pill tap" aria-label={t("Предыдущий период", "Oldingi davr")} data-testid="period-prev"><ChevronLeft size={18} /></button>
            <span>{when}</span>
            <button type="button" onClick={() => setOffset(o => Math.max(0, o - 1))} disabled={offset === 0} className="range-pill tap" aria-label={t("Следующий период", "Keyingi davr")} data-testid="period-next"><ChevronRight size={18} /></button>
          </div>
          {phone
            ? <PremiumSelect value={period} onChange={v => choosePeriod(v as PeriodKind)} options={PERIODS.map(p => ({ value: p.value, label: lang === "uz" ? p.uz : p.ru }))} width="118px" aria-label={t("Длина периода", "Davr uzunligi")} />
            : (
              <div role="group" aria-label={t("Длина периода", "Davr uzunligi")} className="range-pills">
                {PERIODS.map(p => (
                  <button type="button" key={p.value} onClick={() => choosePeriod(p.value)} aria-pressed={period === p.value} className={"range-pill tap" + (period === p.value ? " active" : "")}>
                    {lang === "uz" ? p.uz : p.ru}
                  </button>
                ))}
              </div>
            )}
        </div>
        {!phone && <ActionBar actions={[sheet]} />}
      </div>

      <SalaryFund totals={totals} fmt={fmt} t={t} />

      {phone ? (
        <>
          {tabs}
          <div className="tool-line">
            {find}
            {accruals && (
              <FiltersPanel phone count={(role ? 1 : 0) + (onlyDue ? 1 : 0)} label={t("Фильтры", "Filtrlar")} title={t("Кого показать", "Kimni ko'rsatish")} done={t("Показать", "Ko'rsatish")}
                onReset={() => { setRole(""); setOnlyDue(false); }} resetLabel={t("Сбросить", "Tozalash")} testId="salaries-filters">
                <FilterGroup label={t("Роль", "Lavozim")}>
                  {roleOptions.map(o => <button type="button" key={o.value} className="pick-chip" aria-pressed={role === o.value} onClick={() => setRole(o.value)}>{o.label}</button>)}
                </FilterGroup>
                <FilterGroup label={t("Остаток", "Qoldiq")}>
                  <button type="button" className="pick-chip" aria-pressed={onlyDue} onClick={() => setOnlyDue(v => !v)} data-testid="salaries-only-due">{t("Только с остатком", "Faqat qoldiqli")}</button>
                </FilterGroup>
              </FiltersPanel>
            )}
          </div>
          <ActionBar actions={[sheet, accruals && { icon: HandCoins, label: t("Выдать всем", "Hammaga berish"), onClick: payEveryone, primary: true, busy: bulkBusy, disabled: !canPay, hint: payHint, testId: "salaries-pay-all" }]} />
        </>
      ) : (
        <div className="tool-row">
          {tabs}
          {find}
          {accruals && (
            <>
              <PremiumSelect value={role} onChange={setRole} options={roleOptions} width="160px" aria-label={t("Роль", "Lavozim")} />
              <button type="button" onClick={() => setOnlyDue(v => !v)} aria-pressed={onlyDue} className="tool-btn tool-btn-wide" data-testid="salaries-only-due">
                <SlidersHorizontal size={16} />{t("Только с остатком", "Faqat qoldiqli")}
              </button>
              <button type="button" onClick={payEveryone} disabled={bulkBusy || !canPay} title={payHint} className="neo-btn-primary tap" data-testid="salaries-pay-all">
                {bulkBusy ? <Loader2 size={16} className="animate-spin" /> : <HandCoins size={16} />}{t("Выдать всем", "Hammaga berish")}
              </button>
            </>
          )}
        </div>
      )}

      {isLoading && <div className="list-stack">{[0, 1, 2, 3].map(i => <div key={i} className="animate-pulse" style={{ height: 72, borderRadius: 18, background: "var(--color-surface-light)" }} />)}</div>}

      {!isLoading && accruals && (rows.length === 0
        ? (
          <div className="report-panel wage-empty">
            <Wallet size={30} />
            <p>{allRows.length ? t("Никого не нашлось — измените поиск или фильтры", "Hech kim topilmadi — qidiruv yoki filtrlarni o'zgartiring") : t("Сотрудников нет", "Xodimlar yo'q")}</p>
          </div>
        )
        : phone ? <SalaryCards {...list} onView={setViewing} /> : <SalaryTable {...list} tight={tight} />)}

      {/* Выплаты не загрузились — это не «выплат не было». */}
      {!isLoading && !accruals && (paidQuery.isLoadingError
        ? <div className="report-panel"><SectionNotice kind="error" message={t("Не удалось загрузить выплаты.", "To'lovlarni yuklab bo'lmadi.")} onRetry={() => paidQuery.refetch()} /></div>
        : <PayoutsJournal payouts={payouts} phone={phone} tight={tight} onView={setViewing} fmt={fmt} lang={lang} t={t} />)}

      {paying && period !== "quarter" && (
        <PayoutModal row={paying.row} due={paying.due} period={period} offset={offset} periodName={when}
          onClose={() => setPaying(null)} onDone={() => { setPaying(null); utils.kpi.payouts.invalidate(); }} />
      )}
      {editing && <SalaryModal row={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); utils.kpi.salaryReport.invalidate(); }} />}
      {viewing && <PayoutDetail payout={viewing} onClose={() => setViewing(null)} />}
      {dialog}
    </div>
  );
}
