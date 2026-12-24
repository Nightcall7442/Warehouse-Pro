import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SearchInput } from "@/components/SearchInput";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTranslate } from "@/i18n";

export interface ProductFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  category: string | undefined;
  onCategoryChange: (category: string | undefined) => void;
  categories: string[];
  /** Нет — нет и права: окно открылось бы отказом. */
  onManageCategories?: () => void;
  /** Сколько товаров подходит — на кнопке, закрывающей «Фильтры» на телефоне. */
  total?: number;
  /** Телефон: то, что на большом экране стоит в заголовке, — выгрузка и импорт. */
  tools?: ReactNode;
  /** Телефон: главная кнопка рядом с поиском. */
  cta?: ReactNode;
}

/**
 * Поиск и отбор товаров — та же панель, что у заказов, склада и магазинов.
 *
 * На телефоне поиск, «Фильтры» и «добавить» — одной строкой: раньше поиск,
 * список категорий и кнопка «Категории» стояли друг под другом и вместе с
 * плитками занимали весь первый экран.
 */
export function ProductFilters({ search, onSearchChange, category, onCategoryChange, categories, onManageCategories, total, tools, cta }: ProductFiltersProps) {
  const t = useTranslate();
  const phone = useIsMobile();

  const field = <SearchInput value={search} onSearch={onSearchChange} placeholder={phone ? t("Поиск товаров", "Mahsulot qidirish") : t("Название, код или штрих-код", "Nomi, kodi yoki shtrix-kodi")} label={t("Поиск товаров", "Mahsulot qidirish")} />;

  /*
    Вход в управление категориями — с подписью и всегда.

    Здесь стоял квадрат 36×36 с одной иконкой шестерёнки и подсказкой в
    title. На касании title не показывается вовсе, а рядом лежат поиск и
    выбор категории — значок читался как «настройки фильтра». Владелец
    так и сказал: работать с категориями негде. Оно было, просто без
    вывески.

    Условие categories.length > 0 убрано: именно когда категорий ноль,
    человек и идёт искать, где их завести.
  */
  const manage = onManageCategories && (
    <button type="button" onClick={onManageCategories} className="tool-btn tool-btn-wide">
      <Settings2 size={16} />{phone ? t("Изменить категории", "Kategoriyalarni o'zgartirish") : t("Категории", "Kategoriyalar")}
    </button>
  );

  if (phone) return (
    <div className="flex items-center gap-2">
      {field}
      <FiltersPanel phone count={category ? 1 : 0} label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")}
        done={total === undefined ? t("Готово", "Tayyor") : t(`Показать: ${total}`, `Ko'rsatish: ${total}`)}
        resetLabel={t("Сбросить", "Tozalash")} onReset={() => onCategoryChange(undefined)} testId="product-filters">
        {(categories.length > 0 || manage) && (
          <FilterGroup label={t("Категория", "Kategoriya")}>
            {categories.map(c => (
              <button key={c} type="button" className="pick-chip" aria-pressed={category === c} onClick={() => onCategoryChange(category === c ? undefined : c)}>{c}</button>
            ))}
            {manage}
          </FilterGroup>
        )}
        {tools && <FilterGroup label={t("Загрузка и выгрузка", "Yuklash va eksport")}>{tools}</FilterGroup>}
      </FiltersPanel>
      {cta}
    </div>
  );

  return (
    <div className="tool-row">
      {field}
      {/* Категория из ссылки остаётся в списке, даже если её уже переименовали: иначе отбор стоит, а какой — не видно. */}
      {(categories.length > 0 || category) && (
        <PremiumSelect aria-label={t("Категория", "Kategoriya")} value={category ?? ""} onChange={v => onCategoryChange(v || undefined)} width="200px"
          options={[{ value: "", label: t("Все категории", "Barcha kategoriyalar") }, ...(category && !categories.includes(category) ? [category, ...categories] : categories).map(c => ({ value: c, label: c }))]} />
      )}
      {manage}
    </div>
  );
}
