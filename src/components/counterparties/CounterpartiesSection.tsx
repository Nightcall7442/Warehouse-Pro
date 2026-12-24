import { useState } from "react";
import { useCan } from "@/hooks/useCan";
import { Plus, Search } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { notify } from "@/lib/toast";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { CounterpartyStats } from "./CounterpartyStats";
import { ReceivablesPanel } from "./ReceivablesPanel";
import { CounterpartyList } from "./CounterpartyList";
import { CounterpartyForm } from "./CounterpartyForm";
import { CounterpartyDetail } from "./CounterpartyDetail";
import { PaymentForm } from "./PaymentForm";
import { SupplierReturnForm } from "./SupplierReturnForm";
import type { CounterpartyRow } from "./CounterpartyList";
import type { PayableSupply } from "./PaymentForm";
import { errorText } from "@/lib/error-text";
import { money } from "./constants";

/**
 * Раздел «Контрагенты и долги» — вкладка страницы «Приходы».
 *
 * Не отдельная страница намеренно: долг перед заводом рождается в момент
 * прихода товара и гасится оттуда же. Разносить их по разным разделам меню
 * значило бы разорвать одно действие на два места, между которыми оператору
 * пришлось бы ходить.
 *
 * Свои запросы компонент делает сам, а не получает готовые данные сверху:
 * пока открыта вкладка приходов, ни один из них не должен уходить на сервер.
 * Страница монтирует этот раздел только когда его выбрали.
 */
export function CounterpartiesSection() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();
  const phone = useIsMobile();
  const tablet = useIsTablet();

  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 300);
  const [filter, setFilter] = useState<"all" | "debtors" | "overdue">("all");
  const [sortBy, setSortBy] = useState<"name" | "debtDesc">("name");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CounterpartyRow | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [paying, setPaying] = useState<PayableSupply | null>(null);
  const [returning, setReturning] = useState<PayableSupply | null>(null);
  /*
    Заведение поставщика и оплата ему — деньги, уходящие из организации.
    Арендатор может закрыть это оператору (Настройки → Права оператора).
  */
  const can = useCan();
  const canManageSuppliers = can("suppliers.manage");

  const statsQuery = trpc.supplier.stats.useQuery();
  const listQuery = trpc.supplier.list.useQuery({
    search: debouncedSearch || undefined,
    onlyDebtors: filter === "debtors" || undefined,
    onlyOverdue: filter === "overdue" || undefined,
    sortBy,
  });

  /** После любой денежной правки сводка и списки устаревают разом. */
  const refreshAll = () => {
    utils.supplier.stats.invalidate();
    utils.supplier.list.invalidate();
    utils.supplier.supplies.invalidate();
    utils.supplier.payments.invalidate();
    utils.supplier.reconciliation.invalidate();
    utils.supplier.getSupplyByArrival.invalidate();
    // Список приходов показывает те же деньги колонками — он тоже устарел.
    utils.arrival.list.invalidate();
  };

  const createMutation = trpc.supplier.create.useMutation({
    onSuccess: () => {
      refreshAll();
      setFormOpen(false);
      notify.success(t("Контрагент добавлен", "Kontragent qo'shildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const updateMutation = trpc.supplier.update.useMutation({
    onSuccess: () => {
      refreshAll();
      setFormOpen(false);
      setEditing(null);
      notify.success(t("Сохранено", "Saqlandi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const returnMutation = trpc.supplier.returnGoods.useMutation({
    onSuccess: (res) => {
      refreshAll();
      setReturning(null);
      notify.success(res.duplicate
        ? t("Этот возврат уже был записан", "Bu qaytarish allaqachon yozilgan")
        : res.credited > 0
          ? t(`Возврат записан: долг меньше на ${money(res.credited, returning?.currency ?? "UZS")}`, `Qaytarish yozildi: qarz ${money(res.credited, returning?.currency ?? "UZS")} ga kamaydi`)
          : t("Возврат записан, товар списан со склада. Долга по поставке уже не было", "Qaytarish yozildi, mahsulot ombordan chiqarildi. Yetkazish bo'yicha qarz yo'q edi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const payMutation = trpc.supplier.pay.useMutation({
    onSuccess: (res) => {
      refreshAll();
      setPaying(null);
      notify.success(res.duplicate
        ? t("Этот платёж уже был записан", "Bu to'lov allaqachon yozilgan")
        : t("Платёж записан", "To'lov yozildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  if (listQuery.isError) return <QueryErrorFallback onRetry={listQuery.refetch} />;

  const rows = (listQuery.data ?? []) as CounterpartyRow[];
  const openNew = () => { setEditing(null); setFormOpen(true); };
  const filters: { value: typeof filter; label: string }[] = [
    { value: "all",      label: t("Все", "Barchasi") },
    { value: "debtors",  label: t("С долгом", "Qarzdor") },
    { value: "overdue",  label: t("Просроченные", "Muddati o'tgan") },
  ];
  const sorts: { value: typeof sortBy; label: string }[] = [
    { value: "name",     label: t("По названию", "Nomi bo'yicha") },
    { value: "debtDesc", label: t("Сначала долг", "Avval qarz") },
  ];
  const searchField = (
    <div style={{ position: "relative", flex: "1 1 180px", minWidth: 0 }}>
      <Search size={17} style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
      <input className="tool-search" data-testid="counterparty-search" data-hotkey-search="" placeholder={t("Поиск контрагента…", "Kontragent qidirish…")} value={search} onChange={e => setSearch(e.target.value)} />
    </div>
  );

  return (
    <div className="page-stack">
      {statsQuery.data && <CounterpartyStats stats={statsQuery.data} lang={lang} />}

      {/*
        Вторая сторона расчётов.

        Раздел называется «Контрагенты и долги», а показывал одну сторону —
        наш долг перед заводом. Сколько должны НАМ, лежало в другом разделе
        одним числом без возраста, и свести обе стороны человек мог только в
        уме. Между тем это один вопрос: сколько денег зависло и с какой
        стороны.
      */}
      <ReceivablesPanel />

      {phone || tablet ? (
        <div className={phone ? "flex items-center gap-2" : "tool-row"}>
          {searchField}
          <FiltersPanel phone={phone} count={(filter !== "all" ? 1 : 0) + (sortBy !== "name" ? 1 : 0)} label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")}
            done={t(`Показать: ${rows.length}`, `Ko'rsatish: ${rows.length}`)} resetLabel={t("Сбросить", "Tozalash")} onReset={() => { setFilter("all"); setSortBy("name"); }}>
            <FilterGroup label={t("Показать", "Ko'rsatish")}>
              {filters.map(f => <button key={f.value} type="button" className="pick-chip" aria-pressed={filter === f.value} onClick={() => setFilter(f.value)}>{f.label}</button>)}
            </FilterGroup>
            <FilterGroup label={t("Порядок", "Tartib")}>
              {sorts.map(x => <button key={x.value} type="button" className="pick-chip" aria-pressed={sortBy === x.value} onClick={() => setSortBy(x.value)}>{x.label}</button>)}
            </FilterGroup>
          </FiltersPanel>
          {canManageSuppliers && <button type="button" data-testid="counterparty-new" className="neo-btn-primary tool-btn-cta" onClick={openNew} aria-label={t("Новый контрагент", "Yangi kontragent")} style={tablet ? { width: "auto", height: 44, padding: "0 16px" } : undefined}><Plus size={phone ? 21 : 16} />{tablet && t("Контрагент", "Kontragent")}</button>}
        </div>
      ) : (
        <div className="tool-row">
          {searchField}
          <PremiumSelect value={filter} onChange={v => setFilter(v as typeof filter)} options={filters} width="165px" />
          <PremiumSelect value={sortBy} onChange={v => setSortBy(v as typeof sortBy)} options={sorts} width="165px" />
          {canManageSuppliers && <button type="button" data-testid="counterparty-new" className="neo-btn-primary" style={{ minHeight: 44, padding: "0 18px" }} onClick={openNew}><Plus size={16} />{t("Контрагент", "Kontragent")}</button>}
        </div>
      )}

      <CounterpartyList rows={rows} lang={lang} onOpen={setDetailId} />

      {/* Заведение и правка — одно окно. key сбрасывает его состояние при
          переходе с «нового» на правку и обратно: без него в форме остались
          бы поля от прошлого открытия. */}
      {formOpen && (
        <CounterpartyForm
          key={editing?.id ?? "new"}
          open={formOpen}
          initial={editing}
          isPending={createMutation.isPending || updateMutation.isPending}
          onClose={() => { setFormOpen(false); setEditing(null); }}
          onSave={(values) => {
            const [name, contactName, phone, inn, address, notes] = [values.name, values.contactName, values.phone, values.inn, values.address, values.notes].map(v => v.trim());
            // Стёртое поле уходит пустым (null), а не пропускается: иначе старый
            // телефон или ИНН из карточки было не убрать — «Сохранено», а он на месте.
            if (editing) updateMutation.mutate({ id: editing.id, name, contactName: contactName || null, phone: phone || null, inn: inn || null, address: address || null, notes: notes || null });
            else createMutation.mutate({ name, contactName: contactName || undefined, phone: phone || undefined, inn: inn || undefined, address: address || undefined, notes: notes || undefined });
          }}
        />
      )}

      {detailId !== null && (
        <CounterpartyDetail
          supplierId={detailId}
          known={rows.find(r => r.id === detailId)}
          lang={lang}
          onClose={() => setDetailId(null)}
          onEdit={canManageSuppliers ? () => {
            const row = rows.find(r => r.id === detailId) ?? null;
            setEditing(row);
            setFormOpen(true);
          } : undefined}
          onPay={canManageSuppliers ? setPaying : undefined}
          onReturn={canManageSuppliers ? setReturning : undefined}
        />
      )}

      {returning && (
        <SupplierReturnForm
          key={`r-${returning.id}`}
          open
          supply={returning}
          lang={lang}
          isPending={returnMutation.isPending}
          onClose={() => setReturning(null)}
          onSubmit={(values) => returnMutation.mutate(values)}
        />
      )}

      {paying && (
        <PaymentForm
          key={paying.id}
          open
          supply={paying}
          lang={lang}
          isPending={payMutation.isPending}
          onClose={() => setPaying(null)}
          onPay={(values) => payMutation.mutate(values)}
        />
      )}
    </div>
  );
}
