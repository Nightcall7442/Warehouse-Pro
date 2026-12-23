import type { ReactNode } from "react";
import { Search, Settings2 } from "lucide-react";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { useIsMobile } from "@/hooks/use-mobile";
import { CategorySelector } from "./CategorySelector";

export interface ProductFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  category: string | undefined;
  onCategoryChange: (category: string | undefined) => void;
  categories: string[];
  lang: string;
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
export function ProductFilters({ search, onSearchChange, category, onCategoryChange, categories, lang, onManageCategories, total, tools, cta }: ProductFiltersProps) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();

  const field = (
    <div style={{ position: "relative", flex: phone ? "1 1 0" : "1 1 200px", minWidth: 0 }}>
      <Search size={17} style={{ position: "absolute", left: "14px", top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
      <input
        className="tool-search"
        placeholder={phone ? t("Поиск товаров", "Mahsulot qidirish") : t("Поиск товаров…", "Mahsulot qidirish…")} data-hotkey-search=""
        value={search}
        onChange={e => onSearchChange(e.target.value)}
      />
    </div>
  );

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
      <CategorySelector value={category} onChange={onCategoryChange} categories={categories} lang={lang} />
      {manage}
    </div>
  );
}
