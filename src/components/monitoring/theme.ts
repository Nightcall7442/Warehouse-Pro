/** Цвета графиков и приборов — из темы: свои оттенки числом в светлой теме теряли контраст. */
export const COLORS = {
  primary: "var(--color-primary)", success: "var(--color-success)", warning: "var(--color-warning)",
  danger: "var(--color-danger)", info: "var(--kpi-blue)",
  axis: "var(--color-text-tertiary)", grid: "var(--color-border)",
};

/** Насколько это плохо: цвет метки и числа. */
export type Level = "success" | "warning" | "danger";

export function timeAgo(ts: number): string {
  const sec = Math.floor((Date.now() - ts) / 1000);
  if (sec < 60) return `${sec} с назад`;
  if (sec < 3600) return `${Math.floor(sec / 60)} мин назад`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} ч назад`;
  return `${Math.floor(sec / 86400)} дн. назад`;
}

/** Код ответа: пятисотые — наша беда, четырёхсотые — отказ по делу. */
export function statusLevel(code: number): Level {
  if (code >= 500) return "danger";
  if (code >= 400) return "warning";
  return "success";
}
