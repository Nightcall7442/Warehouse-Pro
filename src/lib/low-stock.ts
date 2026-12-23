/**
 * «Заканчивается» — то же правило, что у сервера (api/services/reorder.ts,
 * lowStockCondition): порог задан, и свободного осталось не больше порога.
 *
 * Экраны считали по-своему: склад — «не больше порога», товары и карточка —
 * «меньше», поэтому товар ровно на пороге был красным на складе и обычным в
 * каталоге, а плитка «Низкий остаток» расходилась со списком под ней.
 */
export function isLowStock(available: unknown, reorderPoint: unknown): boolean {
  const point = Number(reorderPoint ?? 0);
  return point > 0 && Number(available ?? 0) <= point;
}
