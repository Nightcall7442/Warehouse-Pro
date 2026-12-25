import { useEffect, useState, type CSSProperties } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { useIsMobile } from "@/hooks/use-mobile";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { bizDay, bizDayStart, bizToday, format } from "@/lib/business-time";
import { rangeText, shiftDay } from "@/lib/date-range";
import { dateLocale } from "@/lib/date-locale";
import {
  Shield, Filter, Search, BookOpen,
  User, Package, Settings, AlertTriangle, Key,
  RefreshCw, Download,
  ShoppingCart, CreditCard, Store, Building2, Truck, ClipboardList,
  Undo2, Printer, Tag, Database, Wallet, Boxes, Trash2, ClipboardCheck, Link2, ShieldCheck, Users, FileUp,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { notify } from "@/lib/toast";
import { ActionBar } from "@/components/ActionBar";
import { DateRangePicker } from "@/components/DateRangePicker";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { type Label, type Lang } from "@/lib/entity-labels";
import { describeMeta, labelText, AUDIT_ACTION_LABEL } from "@/lib/audit-text";
import { errorText } from "@/lib/error-text";

/*
  Журнал действий директора.

  ── Что было ────────────────────────────────────────────────────────────────

  Запись читалась как «Принята оплата · order #1234 · amount: 150000 ·
  method: cash» — номер строки базы и ключи из кода. Отбор — только по виду
  действия; ни по человеку, ни по периоду, ни по слову, хотя сервер всё это
  умел. Директор посмотрел и сказал, что журналом пользоваться нельзя.

  ── Что теперь ──────────────────────────────────────────────────────────────

  Каждая запись — «кто · что сделал — с чем · подробности словами»: имя
  объекта приходит с сервера (targetLabel), подробности переведены здесь
  (describeMeta). Сверху: поиск по слову, сотрудник, период (сегодня / 7 /
  30 дней / всё / свой), ниже — вид действия. Техническое — по клику.
*/

/*
  Словарь знал шесть действий из сорока с лишним, которые пишет сервер:
  директор видел в журнале «order.payment_recorded» и «stock_count.apply» —
  кодом из базы. Здесь каждое действие, которое пишет api; страж
  audit-actions-are-named проверяет, что новое действие сюда попало.

  Цвет — токенами: числа темы не знают.
*/
const PRIMARY = "var(--color-primary)";
const DANGER  = "var(--color-danger)";
const WARNING = "var(--color-warning)";
const SUCCESS = "var(--color-success)";
const INFO    = "var(--color-info)";

/* Подписи действий живут в contracts/audit-text.ts (AUDIT_ACTION_LABEL): те же
   слова идут в CSV с сервера. Здесь — только значок и цвет. */
const ACTION_CONFIG: Record<string, { icon: LucideIcon; gradient: string }> = {
  // Люди и доступ
  "user.updated":                    { icon: User, gradient: PRIMARY },
  "user.deactivated":                { icon: User, gradient: DANGER },
  "user.password_reset_by_admin":    { icon: Key, gradient: WARNING },
  "user.credentials_transferred":    { icon: Key, gradient: WARNING },
  "user.login_changed":              { icon: Key, gradient: WARNING },
  "user.totp_enable":                { icon: Shield, gradient: SUCCESS },
  "user.totp_disable":               { icon: Shield, gradient: WARNING },
  "access.operator":                 { icon: Shield, gradient: PRIMARY },
  "api_key.created":                 { icon: Link2, gradient: PRIMARY },
  "api_key.revoked":                 { icon: Link2, gradient: DANGER },
  "api_key.status":                  { icon: Link2, gradient: WARNING },
  // Заказы и оплаты
  "order.create":                    { icon: ShoppingCart, gradient: PRIMARY },
  "order.cancelled":                 { icon: ShoppingCart, gradient: DANGER },
  "order.bulk_status_change":        { icon: ClipboardList, gradient: WARNING },
  "order.invoices_printed":          { icon: Printer, gradient: PRIMARY },
  "order.payment_recorded":          { icon: CreditCard, gradient: SUCCESS },
  "order.reopened":                  { icon: Undo2, gradient: WARNING },
  "order.agent_changed":             { icon: Users, gradient: WARNING },
  // Четыре действия писались в журнал (traceOrderChange), но подписи не имели
  // и показывались кодом — «order.update_items».
  "order.update":                    { icon: ShoppingCart, gradient: PRIMARY },
  "order.update_items":              { icon: ShoppingCart, gradient: PRIMARY },
  "order.delete":                    { icon: ShoppingCart, gradient: DANGER },
  "order.restore":                   { icon: Undo2, gradient: SUCCESS },
  "order.revenue_reversed":          { icon: Undo2, gradient: DANGER },
  "payment.reverse":                 { icon: Undo2, gradient: DANGER },
  // Расчёт по заказу и безнал
  "order.closed":                    { icon: Wallet, gradient: SUCCESS },
  "order.excess_received":           { icon: Wallet, gradient: SUCCESS },
  "price_list.shop_set":             { icon: Tag, gradient: PRIMARY },
  "commission.rate_set":             { icon: Wallet, gradient: WARNING },
  "commission.product_rate_set":     { icon: Wallet, gradient: WARNING },
  "commission.product_rate_delete":  { icon: Wallet, gradient: WARNING },
  "commission.status":               { icon: Wallet, gradient: SUCCESS },
  "price_list.shops_set":            { icon: Tag, gradient: PRIMARY },
  "price_list.items_set":            { icon: Tag, gradient: PRIMARY },
  "payment.bank_confirm":            { icon: Wallet, gradient: SUCCESS },
  "return.status":                   { icon: Undo2, gradient: WARNING },
  // Визиты
  "plans.moved":                     { icon: ClipboardList, gradient: PRIMARY },
  "plans.removed":                   { icon: Trash2, gradient: WARNING },
  "plans.month_cleared":             { icon: Trash2, gradient: DANGER },
  // Магазины и цены
  "shop.credit_limit_changed":       { icon: Store, gradient: WARNING },
  "shop.payment_grace_changed":      { icon: Store, gradient: WARNING },
  "product.updated":                 { icon: Tag, gradient: PRIMARY },
  "product.deleted":                 { icon: Trash2, gradient: DANGER },
  "product.imported":                { icon: FileUp, gradient: PRIMARY },
  "shop.imported":                   { icon: FileUp, gradient: PRIMARY },
  "product.category_renamed":        { icon: Tag, gradient: PRIMARY },
  "product.category_deleted":        { icon: Trash2, gradient: WARNING },
  "price_list.item_set":             { icon: Tag, gradient: PRIMARY },
  "price.markdown_set":              { icon: Tag, gradient: PRIMARY },
  "price.markdown_cleared":          { icon: Tag, gradient: PRIMARY },
  "price_list.deleted":              { icon: Trash2, gradient: DANGER },
  // Склад
  "stock.adjusted":                  { icon: Package, gradient: WARNING },
  "stock.transfer_completed":        { icon: Boxes, gradient: PRIMARY },
  // Ван-селлинг
  "van.enabled":                     { icon: Truck, gradient: SUCCESS },
  "van.disabled":                    { icon: Truck, gradient: WARNING },
  "van.created":                     { icon: Truck, gradient: PRIMARY },
  "van.updated":                     { icon: Truck, gradient: PRIMARY },
  "van.loaded":                      { icon: Truck, gradient: SUCCESS },
  "van.unloaded":                    { icon: Truck, gradient: PRIMARY },
  "van.sale":                        { icon: Truck, gradient: SUCCESS },
  "van.settled":                     { icon: Truck, gradient: SUCCESS },
  "van.debt_repaid":                 { icon: Truck, gradient: SUCCESS },
  "control.enabled":                 { icon: ShieldCheck, gradient: SUCCESS },
  "control.disabled":                { icon: ShieldCheck, gradient: WARNING },
  "control.shop_confirmed":          { icon: ShieldCheck, gradient: SUCCESS },
  "control.shop_disputed":           { icon: ShieldCheck, gradient: DANGER },
  "stock_count.create":              { icon: ClipboardCheck, gradient: PRIMARY },
  "stock_count.apply":               { icon: ClipboardCheck, gradient: SUCCESS },
  "stock_count.cancel":              { icon: ClipboardCheck, gradient: DANGER },
  "arrival.completed":               { icon: Truck, gradient: SUCCESS },
  "product.cost_averaged":           { icon: Package, gradient: PRIMARY },
  "supplier.return_goods":           { icon: Truck, gradient: WARNING },
  "loading_list.created":            { icon: ClipboardList, gradient: PRIMARY },
  "loading_list.picked":             { icon: ClipboardList, gradient: SUCCESS },
  // Зарплата
  "salary.rate_set":                 { icon: Wallet, gradient: PRIMARY },
  "salary.fraud_deduction":          { icon: Wallet, gradient: DANGER },
  // Организация и система
  "settings.updated":                { icon: Settings, gradient: PRIMARY },
  "onec.config_saved":               { icon: Settings, gradient: INFO },
  "integration.onec_secret_rotated": { icon: Settings, gradient: INFO },
  "tenant.updated":                  { icon: Building2, gradient: DANGER },
  "tenant.extra_limits":             { icon: Building2, gradient: WARNING },
  "tenant.sandbox.create":           { icon: Building2, gradient: INFO },
  "tenant.manual_granted":           { icon: BookOpen, gradient: SUCCESS },
  "tenant.manual_revoked":           { icon: BookOpen, gradient: WARNING },
  "system.backup_downloaded":        { icon: Database, gradient: DANGER },
  "audit.purged":                    { icon: AlertTriangle, gradient: DANGER },
};

/*
  Ключ отбора без точки сервер понимает как «действие содержит слово»:
  «payment» ловит и order.payment_recorded, и payment.reverse; «stock» —
  и stock.adjusted, и stock_count.apply. Раньше сервер сравнивал точно, и
  все три кнопки отбора отдавали пустой журнал.
*/
const ACTION_FILTERS = [
  { key: "all",      label: { ru: "Все",           uz: "Hammasi" } },
  { key: "user",     label: { ru: "Пользователи",  uz: "Foydalanuvchilar" } },
  { key: "order",    label: { ru: "Заказы",        uz: "Buyurtmalar" } },
  { key: "payment",  label: { ru: "Оплаты",        uz: "To'lovlar" } },
  { key: "shop",     label: { ru: "Магазины",      uz: "Do'konlar" } },
  { key: "stock",    label: { ru: "Склад",          uz: "Ombor" } },
  { key: "tenant",   label: { ru: "Организация",   uz: "Tashkilot" } },
];

type Period = "all" | "today" | "week" | "month" | "custom";
const PERIODS: Array<{ key: Exclude<Period, "custom">; label: Label }> = [
  { key: "today", label: { ru: "Сегодня", uz: "Bugun" } },
  { key: "week", label: { ru: "7 дней", uz: "7 kun" } },
  { key: "month", label: { ru: "30 дней", uz: "30 kun" } },
  { key: "all", label: { ru: "Всё время", uz: "Hamma vaqt" } },
];

/** Начало периода по кнопке: сегодня / 7 дней / 30 дней — от полуночи по Ташкенту. */
function periodFrom(preset: Period): string | undefined {
  const back = preset === "today" ? 0 : preset === "week" ? 6 : preset === "month" ? 29 : null;
  return back === null ? undefined : bizDayStart(shiftDay(bizToday(), -back)).toISOString();
}

/** Число с разрядами и его единица не рвутся на переносе строки: «5 000 / 000» читалось как два числа. */
const unbroken = (s: string) => s.replace(/(\d) (?=\d{3}(?!\d)|сум|кг|kg|%)/g, "$1\u00a0");

/** «Сегодня, 23 декабря» — заголовок дня: дата в каждой строке не читалась, а разбирают журнал по дням. */
function dayTitle(day: string, lang: Lang): string {
  const at = bizDayStart(day);
  const name = format(at, day.slice(0, 4) === bizToday().slice(0, 4) ? "d MMMM" : "d MMMM yyyy", { locale: dateLocale(lang) });
  if (day === bizToday()) return `${lang === "uz" ? "Bugun" : "Сегодня"}, ${name}`;
  if (day === shiftDay(bizToday(), -1)) return `${lang === "uz" ? "Kecha" : "Вчера"}, ${name}`;
  return name;
}

export default function AuditLog() {
  const { lang } = useLang();
  const L: Lang = lang === "uz" ? "uz" : "ru";
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();
  const [actionFilter, setActionFilter] = useState("");
  const [actorId, setActorId] = useState("");
  const [period, setPeriod] = useState<Period>("month");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  useScrollTopOnChange(page);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const limit = 50;

  /*
    Поиск уходит на сервер с задержкой: журнал ищет по подписям, людям и
    подробностям, и запрос на каждую букву — лишние обращения к базе.
  */
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const h = setTimeout(() => { setDebounced(search.trim()); setPage(0); }, 300); return () => clearTimeout(h); }, [search]);

  const filters = {
    action: actionFilter || undefined,
    actorId: actorId ? Number(actorId) : undefined,
    search: debounced || undefined,
    // Начало — местная полночь, как и конец ниже: new Date("ГГГГ-ММ-ДД")
    // давала полночь UTC, и в Ташкенте первые пять часов дня выпадали.
    dateFrom: period === "custom" ? (dateFrom ? bizDayStart(dateFrom).toISOString() : undefined) : periodFrom(period),
    // Конец дня — последняя миллисекунда перед полуночью следующего, по Ташкенту.
    dateTo: period === "custom" && dateTo ? new Date(bizDayStart(shiftDay(dateTo, 1)).getTime() - 1).toISOString() : undefined,
  };
  // Прежние строки остаются, пока идёт новый отбор: иначе каждая кнопка мигала пустыми полосами.
  const { data, isLoading, isLoadingError, isPlaceholderData, refetch, isRefetching } = trpc.audit.list.useQuery(
    { ...filters, limit, offset: page * limit },
    { placeholderData: keepPreviousData },
  );
  const { data: actors } = trpc.audit.actors.useQuery();
  const reset = () => setPage(0);

  /*
    Выгрузка аудита — с теми же отборами, что на экране: разбирают спор по
    бумаге и целиком, но за нужный период и по нужному человеку. CSV собирает
    СЕРВЕР, здесь его только сохраняют.
  */
  const [exporting, setExporting] = useState(false);
  const utils = trpc.useUtils();
  const handleExport = async () => {
    setExporting(true);
    try {
      const res = await utils.audit.exportCsv.fetch(filters);
      if (!res.rows) { notify.info(t("Нечего выгружать", "Yuklab olish uchun hech narsa yo'q")); return; }
      // BOM — иначе Excel читает кириллицу в UTF-8 как знаки вопроса.
      const blob = new Blob(["\uFEFF" + res.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `audit-${bizToday()}.csv`; a.click();
      URL.revokeObjectURL(url);
      notify.success(t(`Выгружено записей: ${res.rows}`, `Yozuvlar yuklandi: ${res.rows}`));
    } catch (e) {
      notify.error(errorText(e));
    } finally {
      setExporting(false);
    }
  };

  const choosePeriod = (next: Period) => { setPeriod(next); reset(); };
  const entries = data?.data ?? [];
  const days = entries.reduce<Array<{ day: string; items: typeof entries }>>((acc, entry) => {
    const day = entry.createdAt ? bizDay(entry.createdAt) : "";
    const last = acc[acc.length - 1];
    if (last?.day === day) last.items.push(entry); else acc.push({ day, items: [entry] });
    return acc;
  }, []);

  const find = (
    <div className="tool-find">
      <Search size={17} />
      <input className="tool-search" value={search} onChange={e => setSearch(e.target.value)}
        placeholder={phone ? t("Магазин, заказ, сотрудник", "Do'kon, buyurtma, xodim") : t("Магазин, номер заказа, товар, сотрудник…", "Do'kon, buyurtma raqami, tovar, xodim…")}
        aria-label={t("Поиск по журналу", "Jurnal bo'yicha qidiruv")} />
    </div>
  );
  const who = (
    <PremiumSelect aria-label={t("Сотрудник", "Xodim")} value={actorId} onChange={v => { setActorId(v); reset(); }} width={phone ? "100%" : "200px"}
      options={[{ value: "", label: t("Все сотрудники", "Barcha xodimlar") }, ...(actors ?? []).map(a => ({ value: String(a.id), label: a.name }))]} />
  );
  const range = (
    <DateRangePicker from={period === "custom" ? dateFrom : ""} to={period === "custom" ? dateTo : ""} max={bizToday()}
      onChange={(f, tt) => { setDateFrom(f); setDateTo(tt); choosePeriod("custom"); }}
      placeholder={t("Период…", "Davr…")} active={period === "custom"} align="start" aria-label={t("Период", "Davr")} testId="audit-range" />
  );

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Журнал действий", "Harakatlar jurnali")}
        subtitle={<>{t("Кто, что и когда сделал в вашей организации", "Tashkilotingizda kim, nima va qachon qildi")}{data ? ` · ${t("записей", "yozuvlar")}: ${data.total}` : ""}</>}
        actions={<ActionBar actions={[
          { icon: RefreshCw, label: t("Обновить", "Yangilash"), onClick: () => refetch(), busy: isRefetching && !isPlaceholderData },
          { icon: Download, label: t("Выгрузить CSV", "CSV yuklab olish"), onClick: handleExport, busy: exporting },
        ]} />} />

      {/* Отбор: слово, человек, период */}
      {phone ? (
        <div className="tool-line">
          {find}
          <FiltersPanel phone count={(actorId ? 1 : 0) + (period !== "month" ? 1 : 0)} label={t("Фильтры", "Filtrlar")} title={t("Что показать", "Nimani ko'rsatish")} done={t("Показать", "Ko'rsatish")}
            onReset={() => { setActorId(""); choosePeriod("month"); }} resetLabel={t("Сбросить", "Tozalash")} testId="audit-filters">
            <FilterGroup label={t("Период", "Davr")}>
              {PERIODS.map(p => <button type="button" key={p.key} className="pick-chip" aria-pressed={period === p.key} onClick={() => choosePeriod(p.key)}>{p.label[L]}</button>)}
              {range}
            </FilterGroup>
            <FilterGroup label={t("Сотрудник", "Xodim")}>{who}</FilterGroup>
          </FiltersPanel>
        </div>
      ) : (
        <div className="tool-row">
          {find}
          {who}
          <div role="group" aria-label={t("Период", "Davr")} className="range-pills">
            {PERIODS.map(p => <button type="button" key={p.key} onClick={() => choosePeriod(p.key)} aria-pressed={period === p.key} className={"range-pill tap" + (period === p.key ? " active" : "")}>{p.label[L]}</button>)}
          </div>
          {range}
        </div>
      )}

      {/* Отбор по виду действия */}
      <div className="tabs-strip">
        <div role="group" aria-label={t("Вид действия", "Harakat turi")} className="range-pills log-kinds">
          {ACTION_FILTERS.map(f => {
            const active = (f.key === "all" && !actionFilter) || actionFilter === f.key;
            return (
              <button type="button" key={f.key} aria-pressed={active} onClick={() => { setActionFilter(f.key === "all" ? "" : f.key); reset(); }} className={"range-pill tap" + (active ? " active" : "")}>
                {f.key === "all" && <Filter size={14} />}{f.label[L]}
              </button>
            );
          })}
        </div>
      </div>

      {phone && data && <div className="list-line"><span>{t("Записей", "Yozuvlar")}: {data.total}</span><span>{period === "custom" ? rangeText(dateFrom, dateTo) : PERIODS.find(p => p.key === period)?.label[L]}</span></div>}

      {isLoadingError ? (
        <QueryErrorFallback onRetry={refetch} />
      ) : isLoading ? (
        <div className="list-stack">{Array.from({ length: 8 }, (_, i) => <div key={i} className="animate-pulse" style={{ height: 68, borderRadius: 18, background: "var(--color-surface-light)" }} />)}</div>
      ) : entries.length === 0 ? (
        <div className="report-panel report-empty">
          <Shield size={30} />
          <p>
            {debounced || actorId || actionFilter || period !== "all"
              ? t("По этому отбору записей нет — расширьте период или уберите слово", "Bu tanlov bo'yicha yozuvlar yo'q — davrni kengaytiring yoki so'zni olib tashlang")
              : t("Записей пока нет", "Yozuvlar hali yo'q")}
          </p>
        </div>
      ) : (
        <div className="table-card log-list" data-busy={isPlaceholderData || undefined}>
          {days.map(({ day, items }) => (
            <section key={day}>
              <h2 className="log-day">{day ? dayTitle(day, L) : "—"}</h2>
              {items.map(entry => {
                const config = ACTION_CONFIG[entry.action] ?? { icon: Shield, gradient: "var(--color-text-tertiary)" };
                const Icon = config.icon;
                const open = expandedId === entry.id;
                const toggle = () => setExpandedId(open ? null : entry.id);
                const details = unbroken(describeMeta(entry.meta as Record<string, unknown> | null, L, entry.targetLabel));
                return (
                  <div key={entry.id} className="log-item">
                    <div role="button" tabIndex={0} aria-expanded={open} className="log-row" onClick={toggle}
                      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}>
                      <span className="icon-tile" style={{ "--tile": config.gradient } as CSSProperties} aria-hidden><Icon size={18} /></span>
                      <div className="log-text">
                        <p><b>{AUDIT_ACTION_LABEL[entry.action]?.[L] ?? entry.action}</b>{entry.targetLabel && <span> — {labelText(entry.targetLabel, L)}</span>}</p>
                        {/* Кто и что именно: без ключей из кода */}
                        <p><b>{entry.actorName ?? t("Система", "Tizim")}</b>{details ? ` · ${details}` : ""}</p>
                      </div>
                      {entry.createdAt && <time dateTime={new Date(entry.createdAt).toISOString()}>{format(new Date(entry.createdAt), "HH:mm")}</time>}
                    </div>
                    {open && (
                      <div className="log-tech">
                        <div>{t("Запись", "Yozuv")} #{entry.id} · {entry.action}{entry.targetType ? ` · ${entry.targetType}${entry.targetId ? ` #${entry.targetId}` : ""}` : ""}{entry.ip ? ` · IP ${entry.ip}` : ""}</div>
                        {entry.meta !== null && Object.keys(entry.meta as object).length > 0 ? <div>{JSON.stringify(entry.meta)}</div> : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}

      <Pager page={page + 1} pageSize={limit} total={data?.total ?? 0} onPage={p => setPage(p - 1)} testId="audit-pager" />
    </div>
  );
}
