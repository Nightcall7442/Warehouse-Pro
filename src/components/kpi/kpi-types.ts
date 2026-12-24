/** Общее для страницы показателей: формы ответов, периоды, оценки. */

export type KpiPeriod = "week" | "month" | "quarter";
export type Tr = (ru: string, uz: string) => string;
export type Fmt = (v: number, compact?: boolean) => string;

export interface KpiData {
  agentId: number; agentName: string; period: string;
  totalPlans: number; visitedPlans: number; skippedPlans: number; visitCompletionRate: number;
  orderCount: number; revenue: number; avgOrderValue: number;
  returnCount: number; returnRate: number;
  deliveryCount: number; deliveredCount: number; failedCount: number; deliverySuccessRate: number; cashCollected: number;
  assignedShops: number; totalDebt: number; debtCollectionRate: number;
  kpiScore: number; kpiGrade: string;
  gpsPings: number; lastGpsTime: Date | null; isOnline: boolean;
  visitReportCount: number; lastReportTime: string | null;
  suspiciousVisits: number; fraudRate: number; avgVisitDuration: number;
  targetRevenue: number; targetProgress: number;
  /** Не продаёт (мерчандайзер): балл — только по визитам. */
  visitsOnly?: boolean;
}

export interface AgentListEntry {
  agentId: number; agentName: string;
  orderCount: number; revenue: number;
  totalPlans: number; visitedPlans: number;
  kpiScore: number; kpiGrade: string;
  suspiciousVisits: number; fraudRate: number;
  gpsPings: number;
}

export interface SalaryData {
  agentId: number; agentName: string; period: string;
  baseSalary: number; commissionRate: number; salesAmount: number;
  commissionAmount: number; kpiScore: number;
  /* По скольким проданным товарам стоит свой процент — этим объясняется
     расхождение суммы с простым «продажи × процент». */
  productRateCount: number;
  deliveryRate: number; deliveredCount: number; deliveryPay: number;
  totalSalary: number;
  /** Недостача, не поместившаяся в заработанное: перейдёт на следующие месяцы. */
  cashShortageLeft?: number;
  breakdown: { base: number; commission: number; fraudDeduction: number; cashShortage?: number; delivery: number };
}

/**
 * Отметил визиты, а следов GPS за период нет.
 *
 * Список агентов визиты не разбирает — это делает карточка (расстояние до
 * точки, время в зоне, дубли фото). В списке есть только счёт точек, и
 * называть его отсутствие «фродом» нельзя: телефон мог лежать без GPS, а
 * человек — честно объехать маршрут. Показываем ровно то, что знаем.
 */
export const noGps = (a: { gpsPings: number; visitedPlans: number }) => a.gpsPings === 0 && a.visitedPlans > 0;

export const PERIODS = [
  { value: "week" as const, ru: "Неделя", uz: "Hafta" },
  { value: "month" as const, ru: "Месяц", uz: "Oy" },
  { value: "quarter" as const, ru: "Квартал", uz: "Chorak" },
];

export const GRADES: Record<string, { color: string; ru: string; uz: string }> = {
  A: { color: "var(--color-success-text)", ru: "Отлично", uz: "Ajoyib" },
  B: { color: "var(--color-primary-text)", ru: "Хорошо", uz: "Yaxshi" },
  C: { color: "var(--color-warning-text)", ru: "Удовл.", uz: "Qoniqarli" },
  D: { color: "var(--color-danger-text)", ru: "Плохо", uz: "Yomon" },
  F: { color: "var(--color-danger-text)", ru: "Критично", uz: "Juda yomon" },
};

/** Период с сервера «2026-12-01 — 2026-12-31» — привычными датами: «01.12 — 31.12.2026». */
export const periodText = (period: string) =>
  period.replace(/^(\d{4})-(\d{2})-(\d{2}) — (\d{4})-(\d{2})-(\d{2})$/, (_all, y1, m1, d1, y2, m2, d2) =>
    `${d1}.${m1}${y1 === y2 ? "" : `.${y1}`} — ${d2}.${m2}.${y2}`);

/** «85,7%» — с запятой, как пишут по-русски и по-узбекски. */
export const pct = (v: number) => `${v.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%`;
