import { useCallback, useMemo, useState } from "react";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { useCan } from "@/hooks/useCan";
import { keepPreviousData } from "@tanstack/react-query";
import { useCurrency } from "@/hooks/useCurrency";
import { useAuth } from "@/hooks/useAuth";
import { canOperate } from "@/lib/permissions";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { useNavigate, useSearchParams } from "react-router";
import { Plus, Upload, FileDown, Box, Tag, AlertTriangle, Trash2, CheckSquare, Square } from "lucide-react";
import { ActionBar } from "@/components/ActionBar";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { StatTile } from "@/components/StatTile";
import { useIsMobile } from "@/hooks/use-mobile";
import { ExcelImport } from "@/components/ExcelImport";
import { useConfirm } from "@/components/ConfirmDialog";
import { exportToExcel, formatProductsForExport } from "@/lib/excel";
import { ProductForm, ProductList, ProductFilters } from "@/components/products";
import { CategoryManager } from "@/components/products/CategoryManager";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";

import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { errorText } from "@/lib/error-text";
export default function Products() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [page, setPage] = useState(() => Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1));
  useScrollTopOnChange(page);

  const updatePage = useCallback((p: number | ((prev: number) => number)) => {
    setPage(prev => {
      const next = typeof p === "function" ? p(prev) : p;
      setSearchParams(sp => { sp.set("page", String(next)); return sp; });
      return next;
    });
  }, [setSearchParams]);
  const { fmt } = useCurrency();
  const { lang } = useLang();
  const { user } = useAuth();

  /**
   * Право менять каталог, а не только смотреть его.
   *
   * Читать список позволяет product.list (fieldSalesQuery — туда входит и
   * агент), а вот create, delete, bulkDelete и clearAll заведены на
   * operatorQuery: только ceo и operator. Проверок роли на странице не было
   * вовсе, и все кнопки правки рисовались всем подряд. Пока агент сюда не
   * заходил, это не всплывало; теперь у него в нижней панели появился
   * «Каталог», и без этой проверки он получил бы «Добавить», «Очистить всё» и
   * «Удалить», которые отвечают отказом по правам.
   *
   * Список ролей повторяет operatorQuery в api/middleware.ts. Дублирование
   * намеренное и безопасное: сервер остаётся источником правды и отклонит
   * запрос в любом случае, здесь лишь прячется то, что всё равно не сработает.
   */
  // Плюс настройка организации: у оператора ведение номенклатуры могли закрыть.
  const can = useCan();
  const canEdit = canOperate(user?.role) && can("products.manage");

  const [search, setSearch] = useState("");
  // Поле ввода остаётся мгновенным, а в запрос уходит придержанное
  // значение: иначе каждая буква — это новый ключ запроса, у которого
  // ещё нет данных, и страница успевает смениться скелетоном.
  const debouncedSearch = useDebouncedValue(search);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const navigate = useNavigate();
  const { data, isLoading, isLoadingError, refetch } = trpc.product.list.useQuery({ page, pageSize: 25, search: debouncedSearch || undefined, category }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого
    // смена запроса обнуляет data, и страница падает в скелетон на каждый
    // ввод — именно это и выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });
  const { refetch: refetchAllProducts } = trpc.product.list.useQuery({ page: 1, pageSize: 10000, includeAll: true }, { enabled: false });
  const { data: categories } = trpc.product.categories.useQuery();
  const utils = trpc.useUtils();
  const createMutation = trpc.product.create.useMutation({
    onSuccess: () => { utils.product.list.invalidate(); setShowForm(false); notify.success(lang === "uz" ? "Mahsulot qo'shildi" : "Товар добавлен"); },
    onError: (e) => notify.error(errorText(e)),
  });
  const deleteMutation = trpc.product.delete.useMutation({
    onSuccess: () => { utils.product.list.invalidate(); notify.success(lang === "uz" ? "Mahsulot o'chirildi" : "Товар удалён"); },
    onError: (e) => notify.error(errorText(e)),
  });
  const bulkDeleteMutation = trpc.product.bulkDelete.useMutation({
    onSuccess: (res) => {
      utils.product.list.invalidate();
      setSelected(new Set());
      const msg = res.softDeleted > 0
        ? t(`Удалено: ${res.deleted}, скрыто: ${res.softDeleted}`, `${res.deleted} o'chirildi, ${res.softDeleted} yashirildi`)
        : t(`Удалено: ${res.deleted}`, `${res.deleted} o'chirildi`);
      notify.success(msg);
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const { confirm, dialog } = useConfirm();
  const t = useCallback((ru: string, uz: string) => lang === "uz" ? uz : ru, [lang]);

  const totalCount = data?.total ?? 0;
  // Считает сервер по всему каталогу под фильтром: по строкам страницы выходило «3» из первых двадцати пяти товаров.
  const lowStockCount = data?.lowStock ?? 0;
  const categoryCount = categories?.length ?? 0;

  const handleDelete = async (id: number, name: string) => {
    const ok = await confirm({
      title: t("Удалить товар?", "Mahsulot o'chirilsinmi?"),
      message: t(`«${name}» будет удалён навсегда.`, `«${name}» doimiy o'chiriladi.`),
      confirmText: t("Удалить", "O'chirish"),
      danger: true,
    });
    if (ok) deleteMutation.mutate({ id });
  };

  const allVisibleIds = useMemo(() => (data?.data ?? []).map((p) => p.id as number), [data]);
  const allSelected = allVisibleIds.length > 0 && allVisibleIds.every(id => selected.has(id));

  const toggleSelect = useCallback((id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(async () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(allVisibleIds));
    }
  }, [allSelected, allVisibleIds]);

  const handleBulkDelete = async () => {
    const count = selected.size;
    if (count === 0) return;
    const ok = await confirm({
      title: t(`Удалить ${count} товаров?`, `${count} ta mahsulot o'chirilsinmi?`),
      message: t("Данные будут удалены безвозвратно.", "Ma'lumotlar qaytarib bo'lmaydigan tarzda o'chiriladi."),
      confirmText: t("Удалить", "O'chirish"),
      danger: true,
    });
    if (ok) {
      bulkDeleteMutation.mutate({ ids: Array.from(selected) });
    }
  };

  const phone = useIsMobile();
  const exportAll = async () => {
    const { data: exported } = await refetchAllProducts();
    // Пустой список не отсекается здесь: выгрузка называет это
    // отказом словами, а тихий выход неотличим от сломанной кнопки.
    const allProds = exported?.data ?? [];
    await exportToExcel(formatProductsForExport(allProds), `products-all`, "Товары", `Все товары (${allProds.length})`);
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  return (
    <div className="page-stack">
      <div key="confirm-dialog">{dialog}</div>
      {/* Кнопки правки — только тем, кому сервер это позволит. Агент открывает
          ту же страницу как каталог: смотрит цены и остатки. На телефоне они
          стоят в строке поиска: добавить — рядом, импорт и выгрузка — в «Фильтрах». */}
      <PageHead quiet title={t("Товары", "Mahsulotlar")}
        subtitle={canEdit
          ? t("Управление каталогом товаров", "Mahsulotlar katalogini boshqarish")
          : t("Каталог товаров: цены и остатки", "Mahsulotlar katalogi: narxlar va qoldiqlar")}
        actions={!phone && canEdit && (
          <ActionBar actions={[
            can("import.run") && { icon: Upload, label: t("Импорт", "Import"), onClick: () => setShowImport(v => !v), pressed: showImport },
            { icon: FileDown, label: "Excel", onClick: exportAll },
            { icon: Plus, label: t("Добавить", "Qo'shish"), onClick: () => setShowForm(v => !v), primary: true, testId: "product-new" },
          ]} />
        )} />

      <div key="import-section">
        {showImport && can("import.run") && <ExcelImport type="products" onDone={() => { setShowImport(false); utils.product.list.invalidate(); }} onCancel={() => setShowImport(false)} />}
      </div>

      <div key="form-section">
        {showForm && <ProductForm isPending={createMutation.isPending} lang={lang} categories={(categories ?? []).map(c => String(c))} onSave={d => createMutation.mutate(d)} onCancel={() => setShowForm(false)} />}
      </div>

      <div className="kpi-strip" data-fit="">
        <StatTile icon={Box} color="amber" label={t("Всего товаров", "Jami mahsulotlar")} value={totalCount} loading={isLoading} />
        <StatTile icon={Tag} color="green" label={t("Категорий", "Kategoriyalar")} value={categoryCount} />
        <StatTile icon={AlertTriangle} color={lowStockCount > 0 ? "orange" : "green"} label={t("Низкий остаток", "Kam qoldiq")} value={lowStockCount} loading={isLoading} />
      </div>

      <ProductFilters
        search={search}
        onSearchChange={v => { setSearch(v); updatePage(1); }}
        category={category}
        onCategoryChange={v => { setCategory(v); updatePage(1); }}
        categories={(categories ?? []).map(c => String(c))}
        lang={lang}
        onManageCategories={() => setShowCategoryManager(true)}
        total={totalCount}
        tools={canEdit && <>
          {can("import.run") && <button type="button" className="tool-btn tool-btn-wide" onClick={() => setShowImport(v => !v)}><Upload size={16} />{t("Импорт", "Import")}</button>}
          <button type="button" className="tool-btn tool-btn-wide" onClick={exportAll}><FileDown size={16} />Excel</button>
        </>}
        cta={canEdit && <button type="button" className="neo-btn-primary tool-btn-cta" onClick={() => setShowForm(v => !v)} aria-label={t("Добавить товар", "Mahsulot qo'shish")} data-testid="product-new"><Plus size={21} /></button>}
      />

      <div key="selection-bar">
        {canEdit && selected.size > 0 && (
          <div className="select-bar">
            <b>{selected.size} {t("выбрано", "tanlangan")}</b>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelected(new Set())} className="neo-btn">{t("Сбросить", "Bekor qilish")}</button>
              <button type="button" onClick={handleBulkDelete} disabled={bulkDeleteMutation.isPending} className="neo-btn" style={{ background: "var(--color-danger-strong, var(--color-danger))", color: "#fff" }}>
                <Trash2 size={15} />{t("Удалить", "O'chirish")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Выбрать все — выделение нужно только ради массового удаления. */}
      {canEdit && data && data.data.length > 0 && (
        <div className="list-line" style={{ marginBottom: -8 }}>
          <button type="button" onClick={toggleSelectAll} className="check-all" role="checkbox" aria-checked={allSelected}>
            {allSelected
              ? <CheckSquare size={18} color="var(--color-primary-text)" />
              : <Square size={18} color="var(--color-text-tertiary)" />}
            {t("Выбрать все", "Barchasini tanlash")}
          </button>
        </div>
      )}

      <ProductList
        products={data?.data ?? []}
        isLoading={isLoading}
        lang={lang}
        fmt={fmt}
        onProductClick={(p) => navigate(`/products/${p.id}?fromPage=${page}${search ? `&search=${encodeURIComponent(search)}` : ""}${category ? `&category=${encodeURIComponent(category)}` : ""}`)}
        onDelete={(id, name) => handleDelete(id, name)}
        selected={selected}
        onToggleSelect={toggleSelect}
        canEdit={canEdit}
      />

      <Pager page={page} pageSize={25} total={data?.total ?? 0} onPage={updatePage} />

      <div key="category-manager">
        {showCategoryManager && <CategoryManager lang={lang} onClose={() => setShowCategoryManager(false)} />}
      </div>
    </div>
  );
}
