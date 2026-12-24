import { useCallback, useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { AlertTriangle, Box, CheckSquare, FileDown, Loader2, Package, PackageSearch, Plus, Square, Tag, Trash2, Upload } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { canOperate } from "@/lib/permissions";
import { deleteProductQuestion } from "@/lib/delete-product";
import { exportToExcel, formatProductsForExport } from "@/lib/excel";
import { useAuth } from "@/hooks/useAuth";
import { useCan } from "@/hooks/useCan";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLastPage } from "@/hooks/useLastPage";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { useUrlState, urlPage, urlString } from "@/hooks/useUrlState";
import { ActionBar } from "@/components/ActionBar";
import { useConfirm } from "@/components/ConfirmDialog";
import { ExcelImport } from "@/components/ExcelImport";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { SectionNotice } from "@/components/SectionNotice";
import { StatTile } from "@/components/StatTile";
import { ProductForm, ProductList, ProductFilters } from "@/components/products";
import { CategoryManager } from "@/components/products/CategoryManager";

const PAGE_SIZE = 25;
/** Сколько товаров сервер удаляет за один раз (product.bulkDelete). */
const DELETE_AT_ONCE = 200;

export default function Products() {
  // Поиск, категория и страница — в адресе. Карточка товара возвращала сюда
  // со всеми тремя, а читалась только страница: «Назад» открывал третью
  // страницу всего каталога вместо найденного.
  const [page, setPage] = useUrlState("page", 1, urlPage);
  const [search, setSearch] = useUrlState("search", "", urlString);
  const [category, setCategory] = useUrlState("category", "", urlString);
  useScrollTopOnChange(page);
  const t = useTranslate();
  const phone = useIsMobile();
  const navigate = useNavigate();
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

  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [managing, setManaging] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const { confirm, dialog } = useConfirm();

  const { data, isLoading, isLoadingError, isPlaceholderData, error, refetch } = trpc.product.list.useQuery({ page, pageSize: PAGE_SIZE, search: search || undefined, category: category || undefined }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого
    // смена запроса обнуляет data, и страница падает в скелетон на каждый
    // ввод — именно это и выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });
  useLastPage(page, PAGE_SIZE, isPlaceholderData ? undefined : data?.total, setPage);
  const { refetch: loadAll, isFetching: exporting } = trpc.product.list.useQuery({ page: 1, pageSize: 10000, includeAll: true }, { enabled: false });
  const categoriesQ = trpc.product.categories.useQuery();
  const categories = useMemo(() => (categoriesQ.data ?? []).map(String), [categoriesQ.data]);

  const utils = trpc.useUtils();
  // Весь раздел, а не один список: новая категория должна появиться и в отборе.
  const refresh = () => { void utils.product.invalidate(); void utils.warehouse.invalidate(); };
  const onError = (e: unknown) => { notify.error(errorText(e)); };
  const goods = (n: number) => t(`${n} ${plural(n, "товар", "товара", "товаров")}`, `${n} ta mahsulot`);

  const create = trpc.product.create.useMutation({
    onSuccess: () => { refresh(); setShowForm(false); notify.success(t("Товар добавлен", "Mahsulot qo'shildi")); },
    onError,
  });
  const remove = trpc.product.delete.useMutation({
    onSuccess: (_r, { id }) => {
      refresh();
      setSelected(was => new Set([...was].filter(x => x !== id)));
      notify.success(t("Товар удалён", "Mahsulot o'chirildi"));
    },
    onError,
  });
  const removeMany = trpc.product.bulkDelete.useMutation({
    onSuccess: r => {
      refresh();
      setSelected(new Set());
      notify.success(t(`Удалено: ${goods(r.deleted + r.softDeleted)}`, `${goods(r.deleted + r.softDeleted)} o'chirildi`));
    },
    onError,
  });

  /**
   * Отбор сменился — с первой страницы и без отметок: под новым отбором
   * отмеченного прежде не видно, а «Удалить» его бы удалило.
   */
  const refine = (change: () => void) => { change(); setPage(1); setSelected(new Set()); };
  const showAll = () => refine(() => { setSearch(""); setCategory(""); });

  const rows = data?.data ?? [];
  const ids = rows.map(p => p.id as number);
  const allSelected = ids.length > 0 && ids.every(id => selected.has(id));
  const elsewhere = [...selected].filter(id => !ids.includes(id)).length;
  const toggle = useCallback((id: number) => setSelected(was => {
    const next = new Set(was);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  // Отмеченного на других страницах «Выбрать все» не трогает.
  const toggleAll = () => setSelected(was => {
    const next = new Set(was);
    for (const id of ids) { if (allSelected) next.delete(id); else next.add(id); }
    return next;
  });

  const askRemove = async (id: number, name: string) => { if (await confirm(deleteProductQuestion(t, name))) remove.mutate({ id }); };
  const askRemoveMany = async () => {
    const n = selected.size;
    if (n > DELETE_AT_ONCE) { notify.error(t(`За один раз удаляется не больше ${DELETE_AT_ONCE} товаров`, `Bir martada ko'pi bilan ${DELETE_AT_ONCE} ta mahsulot o'chiriladi`)); return; }
    if (await confirm({
      title: t(`Удалить ${goods(n)}?`, `${goods(n)} o'chirilsinmi?`),
      message: (elsewhere > 0 ? t(`Из них на других страницах: ${elsewhere}. `, `Shundan boshqa sahifalarda: ${elsewhere}. `) : "")
        + t("Они исчезнут из каталога и остатков. Это нельзя отменить. Прошлые заказы и приходы с ними останутся.", "Ular katalog va qoldiqlardan yo'qoladi. Buni qaytarib bo'lmaydi. Ular bilan o'tgan buyurtmalar va kirimlar qoladi."),
      confirmText: t("Удалить", "O'chirish"), danger: true,
    })) removeMany.mutate({ ids: [...selected] });
  };

  const exportAll = async () => {
    const { data: all, error: failed } = await loadAll();
    // Отказ сервера — не «выгружать нечего»: пустой список называет словами сама выгрузка.
    if (failed) { notify.error(errorText(failed)); return; }
    const list = all?.data ?? [];
    await exportToExcel(formatProductsForExport(list), `products-all`, "Товары", `Все товары (${list.length})`);
  };
  const canImport = canEdit && can("import.run");
  const openImport = () => setShowImport(v => !v), openForm = () => setShowForm(v => !v);
  const back = `fromPage=${page}${search ? `&search=${encodeURIComponent(search)}` : ""}${category ? `&category=${encodeURIComponent(category)}` : ""}`;
  /** Число плитки: пока ничего не пришло — прочерк, а не ноль. */
  const known = (n: number | undefined) => n ?? "—";

  return (
    <div className="page-stack">
      {dialog}
      {/* Кнопки правки — только тем, кому сервер это позволит. Агент открывает
          ту же страницу как каталог: смотрит цены и остатки. На телефоне они
          стоят в строке поиска: добавить — рядом, импорт и выгрузка — в «Фильтрах». */}
      <PageHead quiet title={t("Товары", "Mahsulotlar")}
        subtitle={canEdit
          ? t("Управление каталогом товаров", "Mahsulotlar katalogini boshqarish")
          : t("Каталог товаров: цены и остатки", "Mahsulotlar katalogi: narxlar va qoldiqlar")}
        actions={!phone && canEdit && (
          <ActionBar actions={[
            canImport && { icon: Upload, label: t("Импорт", "Import"), onClick: openImport, pressed: showImport },
            { icon: FileDown, label: "Excel", onClick: () => void exportAll(), busy: exporting },
            { icon: Plus, label: t("Добавить", "Qo'shish"), onClick: openForm, primary: true, testId: "product-new" },
          ]} />
        )} />

      {showImport && canImport && <ExcelImport type="products" onDone={() => { setShowImport(false); refresh(); }} onCancel={() => setShowImport(false)} />}
      {showForm && canEdit && <ProductForm isPending={create.isPending} categories={categories} onSave={d => create.mutate(d)} onCancel={() => setShowForm(false)} />}

      <div className="kpi-strip" data-fit="">
        <StatTile icon={Box} color="amber" label={t("Всего товаров", "Jami mahsulotlar")} value={known(data?.total)} loading={isLoading} />
        <StatTile icon={Tag} color="green" label={t("Категорий", "Kategoriyalar")} value={known(categoriesQ.data?.length)} loading={categoriesQ.isLoading} />
        {/* Считает сервер по всему каталогу под фильтром: по строкам страницы выходило «3» из первых двадцати пяти товаров. */}
        <StatTile icon={AlertTriangle} color={(data?.lowStock ?? 0) > 0 ? "orange" : "green"} label={t("Низкий остаток", "Kam qoldiq")} value={known(data?.lowStock)} loading={isLoading} />
      </div>

      <ProductFilters
        search={search} onSearchChange={v => refine(() => setSearch(v))}
        category={category || undefined} onCategoryChange={v => refine(() => setCategory(v ?? ""))}
        categories={categories}
        // Без права на номенклатуру окно открывалось и говорило «Категорий пока нет»: сервер отвечал отказом.
        onManageCategories={canEdit ? () => setManaging(true) : undefined}
        total={data?.total}
        tools={canEdit && <>
          {canImport && <button type="button" className="tool-btn tool-btn-wide" onClick={openImport}><Upload size={16} />{t("Импорт", "Import")}</button>}
          <button type="button" className="tool-btn tool-btn-wide" onClick={() => void exportAll()} disabled={exporting}>{exporting ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}Excel</button>
        </>}
        cta={canEdit && <button type="button" className="neo-btn-primary tool-btn-cta" onClick={openForm} aria-label={t("Добавить товар", "Mahsulot qo'shish")} data-testid="product-new"><Plus size={21} /></button>}
      />

      {canEdit && selected.size > 0 && (
        <div className="select-bar">
          <b>{selected.size} {t("выбрано", "tanlangan")}</b>
          <div className="flex gap-2">
            <button type="button" onClick={() => setSelected(new Set())} className="neo-btn">{t("Сбросить", "Bekor qilish")}</button>
            <button type="button" onClick={() => void askRemoveMany()} disabled={removeMany.isPending} className="neo-btn-primary" data-tone="danger">
              {removeMany.isPending ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}{t("Удалить", "O'chirish")}
            </button>
          </div>
        </div>
      )}

      {/* Выделение нужно только ради массового удаления. */}
      {canEdit && rows.length > 0 && (
        <div className="list-line" style={{ marginBottom: -8 }}>
          <button type="button" onClick={toggleAll} className="check-all" role="checkbox" aria-checked={allSelected}>
            {allSelected
              ? <CheckSquare size={18} color="var(--color-primary-text)" />
              : <Square size={18} color="var(--color-text-tertiary)" />}
            {t("Выбрать все", "Barchasini tanlash")}
          </button>
        </div>
      )}

      {isLoadingError ? <SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} />
        : !isLoading && rows.length === 0 ? (search || category
          ? <div className="empty-card" data-testid="products-empty">
              <PackageSearch size={28} aria-hidden />
              <p>{t("Таких товаров не нашлось", "Bunday mahsulot topilmadi")}</p>
              <button type="button" className="row-btn" style={{ marginTop: 10 }} onClick={showAll}>{t("Показать все", "Hammasini ko'rsatish")}</button>
            </div>
          : <div className="empty-card" data-testid="products-empty">
              <Package size={28} aria-hidden />
              <p>{t("Товаров пока нет", "Hozircha mahsulot yo'q")}</p>
              {canEdit && <small>{canImport ? t("Добавьте первый или загрузите весь прайс из Excel.", "Birinchisini qo'shing yoki butun praysni Exceldan yuklang.") : t("Добавьте первый.", "Birinchisini qo'shing.")}</small>}
              {canEdit && (
                <span className="flex flex-wrap justify-center gap-2" style={{ marginTop: 10 }}>
                  {canImport && <button type="button" className="row-btn" onClick={() => setShowImport(true)}><Upload size={15} />{t("Загрузить из Excel", "Exceldan yuklash")}</button>}
                  <button type="button" className="row-btn row-btn-main" onClick={() => setShowForm(true)}><Plus size={15} />{t("Добавить товар", "Mahsulot qo'shish")}</button>
                </span>
              )}
            </div>)
        : <ProductList products={rows} isLoading={isLoading} onProductClick={p => navigate(`/products/${p.id}?${back}`)}
            onDelete={canEdit ? (id, name) => void askRemove(id, name) : undefined}
            selected={selected} onToggleSelect={canEdit ? toggle : undefined} />}

      <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />

      {managing && <CategoryManager onClose={() => setManaging(false)} onChanged={(from, to) => { if (category === from) setCategory(to ?? ""); }} />}
    </div>
  );
}
