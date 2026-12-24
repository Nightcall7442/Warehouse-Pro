import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { ActionBar } from "@/components/ActionBar";
import { DisputesTable, OnHandsTable, RiskTable, ShortagesTable } from "@/components/control/ControlTables";
import { factorsText, sectionState, type ControlView } from "@/components/control/control-model";
import { PageHead } from "@/components/PageHead";
import { SectionNotice } from "@/components/SectionNotice";
import { StatTile } from "@/components/StatTile";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { exportToExcel } from "@/lib/export";
import { ROLE_LABEL } from "@/lib/entity-labels";
import { LEVEL_LABEL } from "@/lib/risk-labels";
import { subDays, addDays } from "date-fns";
import { format } from "@/lib/business-time";
import { ShieldCheck, ShieldAlert, MessageSquareWarning, HandCoins, FileSpreadsheet, UserRoundSearch, MessageCircleQuestion, Wallet } from "lucide-react";
import { errorText } from "@/lib/error-text";

/*
  Контроль — рабочее место директора.

  Сверху — деньги в поле: кто ждёт расчёта, у кого наличные на руках,
  недостачи. Ниже — четыре числа за срок: спорные доставки, доставки без
  слова магазина, подтверждённые, люди в зоне риска; сотрудники по индексу
  риска со всеми причинами; недостачи и спорные доставки со ссылкой на заказ.
  Excel — по-русски.
*/
export default function Control() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const navigate = useNavigate();
  const phone = useIsMobile();
  const tight = useIsTablet();
  const [days, setDays] = useState("30");
  const [now] = useState(() => new Date());
  const range = useMemo(() => ({ from: subDays(now, Number(days)).toISOString(), to: addDays(now, 1).toISOString() }), [now, days]);
  const status = trpc.control.status.useQuery();
  const on = status.data?.enabled === true;
  const overview = trpc.control.overview.useQuery(range, { enabled: on, refetchInterval: 120_000 });
  const disputes = trpc.control.disputes.useQuery(range, { enabled: on });
  // Деньги в поле — то, что раньше показывала касса: на руках и ждут расчёта. Живое, без периода.
  const money = trpc.control.money.useQuery(undefined, { enabled: on, refetchInterval: 120_000 });
  const shortages = trpc.control.shortages.useQuery(range, { enabled: on });
  const d = overview.data;

  // Кнопка ждёт все четыре ответа: лист, который не приехал, лёг бы в файл словами «Записей нет».
  const excel = () => exportToExcel([{
    name: "Индекс риска",
    data: (d?.employees ?? []).map(e => ({
      name: e.name, role: (ROLE_LABEL as Record<string, { ru: string }>)[e.role]?.ru ?? e.role, score: e.score, level: LEVEL_LABEL[e.level].ru,
      factors: factorsText(e.factors, fmt),
      delivered: e.delivered, confirmed: e.confirmed, disputed: e.disputed, onHand: e.onHand, shortage: e.shortage,
    })),
    columns: [
      { key: "name", header: "Сотрудник", width: 26 }, { key: "role", header: "Роль", width: 14 }, { key: "score", header: "Баллы", width: 8 }, { key: "level", header: "Уровень", width: 14 },
      { key: "factors", header: "Факторы", width: 70 }, { key: "delivered", header: "Доставлено", width: 11 }, { key: "confirmed", header: "Подтверждено", width: 13 }, { key: "disputed", header: "Спорных", width: 9 },
      { key: "onHand", header: "На руках", width: 14 }, { key: "shortage", header: "Недостача", width: 14 },
    ],
    sum: ["Доставлено", "Подтверждено", "Спорных", "На руках", "Недостача"],
  }, {
    name: "На руках",
    data: (money.data?.onHands ?? []).map(h => ({ name: h.name, amount: h.amount, orders: h.orders, since: format(new Date(h.since), "dd.MM.yyyy HH:mm"), hours: h.hours })),
    columns: [{ key: "name", header: "Сотрудник", width: 26 }, { key: "amount", header: "На руках", width: 14 }, { key: "orders", header: "Заказов", width: 9 }, { key: "since", header: "С какого часа", width: 18 }, { key: "hours", header: "Часов", width: 8 }],
    sum: ["На руках", "Заказов"],
  }, {
    name: "Недостачи",
    data: (shortages.data ?? []).map(x => ({ number: x.number, shop: x.shopName, who: x.userName ?? "", at: x.closedAt ? format(new Date(x.closedAt), "dd.MM.yyyy HH:mm") : "", amount: x.amount, note: x.note ?? "", by: x.closedByName ?? "" })),
    columns: [{ key: "number", header: "Заказ", width: 10 }, { key: "shop", header: "Магазин", width: 26 }, { key: "who", header: "На ком", width: 20 }, { key: "at", header: "Когда", width: 16 }, { key: "amount", header: "Недостача", width: 14 }, { key: "note", header: "Заметка", width: 40 }, { key: "by", header: "Принял", width: 18 }],
    sum: ["Недостача"],
  }, {
    name: "Спорные доставки",
    data: (disputes.data ?? []).map(x => ({ number: x.number, shop: x.shopName, courier: x.courierName ?? "", at: x.disputedAt ? format(new Date(x.disputedAt), "dd.MM.yyyy HH:mm") : "", note: x.note ?? "", total: x.total })),
    columns: [{ key: "number", header: "Заказ", width: 10 }, { key: "shop", header: "Магазин", width: 26 }, { key: "courier", header: "Кто вёз", width: 20 }, { key: "at", header: "Когда", width: 16 }, { key: "note", header: "Что не сходится", width: 50 }, { key: "total", header: "Сумма", width: 14 }],
  }], `control-${days}d`);

  const view: ControlView = { phone, tight, go: to => navigate(to), fmt, lang: lang === "uz" ? "uz" : "ru", t };
  const DAYS = [{ value: "7", label: t("7 дней", "7 kun") }, { value: "30", label: t("30 дней", "30 kun") }, { value: "90", label: t("90 дней", "90 kun") }];
  /** Число, из-за которого пора смотреть, — красным; ноль — тихо. */
  const num = (n: number, danger?: boolean) => <span style={{ color: danger && n > 0 ? "var(--color-danger-text)" : n === 0 ? "var(--color-text-tertiary)" : undefined }}>{n}</span>;
  const onHands = money.data?.onHands ?? [];
  const awaiting = money.data?.awaiting;

  return (
    <div className="page-stack">
      <div className="report-top" data-plain="">
        <PageHead quiet title={t("Контроль", "Nazorat")} subtitle={t("Деньги в поле, слово магазина и индекс риска: куда смотреть сначала", "Daladagi pul, do'kon so'zi va xavf indeksi: avval qayerga qarash")} />
        <div className="report-period">
          <div role="group" aria-label={t("Период", "Davr")} className="range-pills">
            {DAYS.map(o => <button type="button" key={o.value} onClick={() => setDays(o.value)} aria-pressed={days === o.value} className={"range-pill tap" + (days === o.value ? " active" : "")}>{o.label}</button>)}
          </div>
        </div>
        <ActionBar actions={[{ icon: FileSpreadsheet, label: "Excel", onClick: excel, disabled: !d || !money.data || !shortages.data || !disputes.data, testId: "control-excel" }]} />
      </div>

      {status.isLoadingError ? <QueryErrorFallback onRetry={() => status.refetch()} />
      : status.isLoading ? <div className="list-stack">{[96, 220, 220].map((h, i) => <div key={i} className="animate-pulse" style={{ height: h, borderRadius: 20, background: "var(--color-surface-light)" }} />)}</div>
      : status.data && !on ? (
        <div className="report-panel"><SectionNotice kind="empty" message={status.data.planAllows ? t("Контроль выключен — включите его в Настройки → Контроль", "Nazorat o'chiq — Sozlamalar → Nazorat da yoqing") : t("Контроль доступен на тарифах Стандарт, Pro и Exclusive", "Nazorat Standart, Pro va Exclusive tariflarida")} /></div>
      ) : overview.isLoadingError ? <QueryErrorFallback message={errorText(overview.error)} onRetry={() => overview.refetch()} /> : (
        <>
          {/* Деньги в поле — первой строкой: это и есть то, за чем директор приходит вечером. */}
          {money.isLoadingError ? (
            <div className="report-panel" data-testid="control-money"><SectionNotice kind="error" message={t("Не удалось загрузить деньги в поле.", "Daladagi pulni yuklab bo'lmadi.")} onRetry={() => money.refetch()} /></div>
          ) : (
            <div className="control-tiles" data-testid="control-money">
              <StatTile wide icon={Wallet} color="amber" label={t("Ждут расчёта", "Hisob-kitob kutmoqda")} loading={money.isLoading} value={num(awaiting?.count ?? 0, true)}
                note={awaiting && `${fmt(awaiting.total)}${awaiting.oldestAt ? ` · ${t("самый старый", "eng eskisi")} ${format(new Date(awaiting.oldestAt), "dd.MM")}` : ""}`} onClick={() => navigate("/orders?status=money")} />
              <StatTile icon={HandCoins} color="teal" label={t("На руках", "Qo'lda")} loading={money.isLoading} value={num(onHands.length, onHands.some(h => h.hours >= 24))}
                note={money.data && `${fmt(onHands.reduce((s, h) => s + h.amount, 0))} · ${t("человек с наличными", "naqd pulli xodim")}`} />
              <StatTile icon={ShieldAlert} color="red" label={t("Недостач за период", "Davr kamomadlari")} loading={shortages.isLoading} value={shortages.isLoadingError ? "—" : num(shortages.data?.length ?? 0, true)}
                note={shortages.data && fmt(shortages.data.reduce((s, x) => s + x.amount, 0))} />
            </div>
          )}

          {onHands.length > 0 && <OnHandsTable rows={onHands} view={view} />}

          <div className="control-tiles" data-four="">
            <StatTile icon={MessageSquareWarning} color="red" label={t("Спорных доставок", "Nizoli yetkazishlar")} loading={overview.isLoading} value={num(d?.totals.disputed ?? 0, true)} note={t("магазин сказал «не сходится»", "do'kon «to'g'ri kelmaydi» dedi")} />
            <StatTile icon={MessageCircleQuestion} color="orange" label={t("Без слова магазина", "Do'kon so'zisiz")} loading={overview.isLoading} value={num(d?.totals.unconfirmed ?? 0)} note={t("доставлено больше 48 ч назад", "48 soatdan oldin yetkazilgan")} />
            <StatTile icon={ShieldCheck} color="green" label={t("Подтверждено", "Tasdiqlangan")} loading={overview.isLoading} value={num(d?.totals.confirmed ?? 0)} note={`${t("из", "jami")} ${d?.totals.delivered ?? 0} ${t("доставленных", "yetkazilgan")}`} />
            <StatTile icon={UserRoundSearch} color="purple" label={t("В зоне риска", "Xavf zonasida")} loading={overview.isLoading} value={num(d?.totals.atRisk ?? 0, true)} note={t("сотрудников — присмотреться или разобраться", "xodim — kuzatish yoki aniqlash kerak")} />
          </div>

          <RiskTable people={d?.employees ?? []} state={sectionState({ data: d?.employees, isLoading: overview.isLoading })} onRetry={() => overview.refetch()} view={view} />
          <ShortagesTable rows={shortages.data ?? []} state={sectionState(shortages)} onRetry={() => shortages.refetch()} view={view} />
          <DisputesTable rows={disputes.data ?? []} state={sectionState(disputes)} onRetry={() => disputes.refetch()} view={view} />
        </>
      )}
    </div>
  );
}
