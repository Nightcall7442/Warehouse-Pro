/**
 * Есть ли из чего считать балл.
 *
 * Ни заказов, ни визитов в плане — человеку ничего не назначали, или месяц
 * только начался. Балл в этом случае складывался из «возвратов нет» и «долгов
 * нет» и выходил «25 · F»: красная плашка и приговор работе, которой не было.
 * Экран пишет «нет данных», средний балл команды таких не считает.
 */
export const hasKpiData = (k: { orderCount: number; totalPlans: number }): boolean => k.orderCount > 0 || k.totalPlans > 0;

/** Средний балл — только по тем, у кого он есть; никого нет — null. */
export function averageScore(list: readonly { orderCount: number; totalPlans: number; kpiScore: number }[]): number | null {
  const measured = list.filter(hasKpiData);
  return measured.length > 0 ? Math.round(measured.reduce((sum, k) => sum + k.kpiScore, 0) / measured.length) : null;
}
