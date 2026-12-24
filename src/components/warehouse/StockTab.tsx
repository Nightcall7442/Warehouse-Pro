import { useCallback, type ReactNode } from "react";
import { AlertTriangle, Boxes, Loader2, Package, SlidersHorizontal, Trash2 } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { FilterGroup, FiltersPanel } from "@/components/FiltersPanel";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SearchInput } from "@/components/SearchInput";
import { ShowMore } from "@/components/ShowMore";
import { StockPhoneCard } from "./StockPhoneCard";
import { weightKg } from "./warehouse-utils";
import { isLow, type StockFilter, type StockRow } from "./stock-rows";

/**
 * «Остатки»: поиск, отбор и список склада.
 *
 * Данные и отбор держит страница — по ним же она выгружает Excel. Здесь только
 * показ: таблица на большом экране, карточки на телефоне.
 */
export function StockTab({ all, rows, loading, stale, lowCount, filter, onFilter, categories, resetKey, onAdjust, onDelete, deleting, repair, excel }: {
  /** Склад целиком и то, что осталось после отбора. */
  all: StockRow[] | undefined; rows: StockRow[] | undefined; loading: boolean; lowCount: number;
  /** На экране ещё прошлый склад: смотреть можно, править его числа как числа нового — нельзя. */
  stale: boolean;
  filter: StockFilter; onFilter: (patch: Partial<StockFilter>) => void; categories: string[];
  /** Новый склад — список с начала. */
  resetKey: string;
  /** Нет права — нет и кнопки. */
  onAdjust?: (row: StockRow) => void; onDelete?: (row: StockRow) => void; deleting: boolean;
  /** Завести строки остатков у товаров старого каталога, где их нет. */
  repair?: { run: () => void; busy: boolean };
  /** Выгрузки — на телефоне они живут в «Фильтрах». */
  excel: ReactNode;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const phone = useIsMobile();
  const tight = useMedia("(max-width: 1279.98px)");
  const onSearch = useCallback((search: string) => onFilter({ search }), [onFilter]);
  const win = useRenderWindow(rows ?? [], `${resetKey}|${filter.search}|${filter.category}|${filter.lowOnly ? 1 : 0}`, phone ? 100 : 200);
  const count = rows?.length ?? 0;
  const goods = (n: number) => t(`${n.toLocaleString("ru-RU")} ${plural(n, "позиция", "позиции", "позиций")}`, `${n.toLocaleString("ru-RU")} pozitsiya`);

  const repairButton = (main: boolean) => repair && (
    <button type="button" className={main ? "neo-btn tap card-main" : "quiet-link tap"} onClick={repair.run} disabled={repair.busy} data-testid="stock-backfill">
      {repair.busy ? <Loader2 size={14} className="animate-spin" /> : <Package size={14} />}
      {t("Завести строки остатков", "Qoldiq satrlarini yaratish")}
    </button>
  );

  const search = (
    <SearchInput placeholder={t("Название, код или штрих-код", "Nomi, kodi yoki shtrix-kodi")} onSearch={onSearch} initialValue={filter.search}
      style={{ flex: "1 1 200px", minWidth: 0 }} inputClassName="tool-search" inputStyle={{}} iconSize={17} testId="stock-search" />
  );

  return (
    <>
      {phone ? (
        <div className="flex items-center gap-2">
          {search}
          <FiltersPanel phone testId="stock-filters"
            count={(filter.category ? 1 : 0) + (filter.lowOnly ? 1 : 0)}
            label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")}
            done={t(`Показать: ${count}`, `Ko'rsatish: ${count}`)}
            resetLabel={t("Сбросить", "Tozalash")} onReset={() => onFilter({ category: "", lowOnly: false })}>
            <FilterGroup label={t("Показать", "Ko'rsatish")}>
              <button type="button" className="pick-chip" aria-pressed={filter.lowOnly} onClick={() => onFilter({ lowOnly: !filter.lowOnly })} data-testid="stock-low-only">
                <AlertTriangle size={14} /> {t("Ниже порога", "Chegaradan past")} {lowCount > 0 && <b>{lowCount}</b>}
              </button>
            </FilterGroup>
            {categories.length > 1 && (
              <FilterGroup label={t("Категория", "Kategoriya")}>
                {categories.map(c => (
                  <button key={c} type="button" className="pick-chip" aria-pressed={filter.category === c} onClick={() => onFilter({ category: filter.category === c ? "" : c })}>{c}</button>
                ))}
              </FilterGroup>
            )}
            <FilterGroup label={t("Выгрузка", "Yuklab olish")}>{excel}</FilterGroup>
          </FiltersPanel>
        </div>
      ) : (
        <div className="tool-row">
          {search}
          {categories.length > 1 && (
            <PremiumSelect value={filter.category} onChange={category => onFilter({ category })} width="190px" aria-label={t("Категория", "Kategoriya")}
              options={[{ value: "", label: t("Все категории", "Barcha kategoriyalar") }, ...categories.map(c => ({ value: c, label: c }))]} />
          )}
          <button type="button" onClick={() => onFilter({ lowOnly: !filter.lowOnly })} aria-pressed={filter.lowOnly} className="tool-btn tool-btn-wide"
            data-tone={lowCount > 0 ? "danger" : undefined} data-testid="stock-low-only">
            <AlertTriangle size={15} /> {t("Ниже порога", "Chegaradan past")} {lowCount > 0 && <b>{lowCount}</b>}
          </button>
        </div>
      )}

      {loading ? (
        <div className="list-stack animate-pulse" aria-busy>{[0, 1, 2, 3, 4].map(i => <div key={i} className="stock-wait" />)}</div>
      ) : count === 0 ? (
        <div className="empty-card">
          <Boxes size={28} aria-hidden />
          {!all?.length ? (
            <>
              <p>{t("Нет товаров на складе", "Omborda mahsulot yo'q")}</p>
              <small>{t("Товары каталога без строки остатка появятся здесь после одного нажатия.", "Qoldiq satrisiz katalog mahsulotlari bir bosishdan keyin shu yerda paydo bo'ladi.")}</small>
              {repairButton(true)}
            </>
          ) : (
            <>
              <p>{t("Ничего не найдено", "Hech narsa topilmadi")}</p>
              <button type="button" className="quiet-link tap" onClick={() => onFilter({ category: "", lowOnly: false })} hidden={!filter.category && !filter.lowOnly}>
                {t("Искать по всему складу", "Butun ombordan qidirish")}
              </button>
            </>
          )}
        </div>
      ) : phone ? (
        <div inert={stale}>
          <div className="list-stack">
            {win.shown.map(item => (
              <StockPhoneCard key={`${item.id}-${item.productId}`}
                name={item.productName ?? "—"} category={item.category}
                available={item.available} reserved={item.reserved} total={item.currentStock}
                unit={unitShort(item.unit, lang)} low={isLow(item)}
                onAdjust={onAdjust && (() => onAdjust(item))} onDelete={onDelete && (() => onDelete(item))} deleting={deleting} />
            ))}
          </div>
          <ShowMore win={win} testId="stock-show-more" />
        </div>
      ) : (
        <div className="table-card" inert={stale}>
          <table className="orders-table stock-table" data-plain="">
            <thead>
              <tr>
                {/* На планшете код и категория — под названием, вес — под остатком: девять столбцов туда не помещались. */}
                <th>{t("Товар", "Mahsulot")}</th>
                {!tight && <th>{t("Код", "Kod")}</th>}
                {!tight && <th>{t("Категория", "Kategoriya")}</th>}
                <th className="cell-num">{t("Доступно", "Mavjud")}</th>
                {!tight && <th className="cell-num">{t("Вес", "Og'irlik")}</th>}
                <th className="cell-num">{t("Резерв", "Zahira")}</th>
                <th className="cell-num">{t("Всего", "Jami")}</th>
                <th className="cell-num">{t("Порог", "Chegara")}</th>
                {(onAdjust || onDelete) && <th aria-label={t("Действия", "Amallar")} />}
              </tr>
            </thead>
            <tbody>
              {win.shown.map(item => {
                const kg = weightKg(item.available, item.unitWeight, item.unit);
                const weight = kg ? `${formatQty(kg)} ${t("кг", "kg")}` : "—";
                return (
                  <tr key={`${item.id}-${item.productId}`} data-low={isLow(item) || undefined}>
                    <td className="cell-name">
                      {item.productName}
                      {tight && <small className="cell-sub">{[item.productCode, item.category].filter(Boolean).join(" · ")}</small>}
                    </td>
                    {!tight && <td className="cell-day">{item.productCode}</td>}
                    {!tight && <td>{item.category ?? "—"}</td>}
                    <td className="cell-num">
                      <b>{formatQty(item.available)}</b> <span className="cell-unit">{unitShort(item.unit, lang)}</span>
                      {tight && !!kg && item.unit !== "kg" && <small className="cell-sub">{weight}</small>}
                    </td>
                    {!tight && <td className="cell-num">{weight}</td>}
                    <td className="cell-num">{Number(item.reserved) > 0 ? formatQty(item.reserved) : "—"}</td>
                    <td className="cell-num">{formatQty(item.currentStock)}</td>
                    <td className="cell-num">{Number(item.reorderPoint) > 0 ? formatQty(item.reorderPoint, 0) : "—"}</td>
                    {(onAdjust || onDelete) && (
                      <td>
                        <div className="cell-actions">
                          {onAdjust && (
                            <button type="button" className="row-btn row-btn-main" onClick={() => onAdjust(item)} title={t("Скорректировать остаток", "Qoldiqni tuzatish")}
                              aria-label={tight ? `${t("Скорректировать остаток", "Qoldiqni tuzatish")}: ${item.productName}` : undefined}>
                              <SlidersHorizontal size={14} />{!tight && t("Скорректировать", "Tuzatish")}
                            </button>
                          )}
                          {onDelete && (
                            <button type="button" className="row-btn row-btn-danger" onClick={() => onDelete(item)} disabled={deleting}
                              aria-label={t("Удалить товар", "Mahsulotni o'chirish")} title={t("Удалить товар", "Mahsulotni o'chirish")}>
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* Подвал: сколько показано, «ещё» и починка старых каталогов — тихой ссылкой. */}
          <div className="table-foot">
            <span>{win.hidden > 0 ? t(`Показано ${win.shown.length} из ${count}`, `${win.shown.length} / ${count} ko'rsatilgan`) : goods(count)}</span>
            {repairButton(false)}
          </div>
          {win.hidden > 0 && <div className="table-more"><ShowMore win={win} testId="stock-show-more" /></div>}
        </div>
      )}
    </>
  );
}
