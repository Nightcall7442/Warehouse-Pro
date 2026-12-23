import type { Level } from "./theme";

const LEVEL: Record<string, Level> = {
  ok: "success", connected: "success", degraded: "warning", error: "danger", disconnected: "danger",
};

/** Состояние службы словом. Незнакомое состояние — тревога, а не «всё хорошо». */
export function Badge({ status, label }: { status: string; label: string }) {
  const level = LEVEL[status] ?? "danger";
  return <span className="state-pill" data-ok={level === "success" || undefined} data-tone={level === "success" ? undefined : level}>{label}</span>;
}
