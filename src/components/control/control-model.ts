import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { RISK_LABEL, riskDetail, type RiskFactor } from "@/lib/risk-labels";

type Out = inferRouterOutputs<AppRouter>["control"];
export type OnHand = Out["money"]["onHands"][number];
export type Shortage = Out["shortages"][number];
export type Dispute = Out["disputes"][number];
export type RiskPerson = Out["overview"]["employees"][number];

/** Что нужно каждой таблице: ширина экрана, переход, деньги и язык. */
export interface ControlView {
  phone: boolean; tight: boolean; go: (to: string) => void;
  fmt: (n: number) => string; lang: "ru" | "uz"; t: (ru: string, uz: string) => string;
}

export type SectionState = "loading" | "error" | "empty" | "ready";

/** Отказ сервера — не «ничего нет»: раньше раздел в обоих случаях говорил «недостач нет». */
export const sectionState = (q: { data?: unknown[]; isLoading: boolean; isLoadingError?: boolean }): SectionState =>
  q.isLoading ? "loading" : q.isLoadingError ? "error" : (q.data?.length ?? 0) === 0 ? "empty" : "ready";

/** Факторы одной строкой — для листа Excel. */
export const factorsText = (factors: RiskFactor[], fmt: (n: number) => string) =>
  factors.map(f => `${RISK_LABEL[f.code].ru}${riskDetail(f, "ru", fmt) ? ` — ${riskDetail(f, "ru", fmt)}` : ""}`).join("; ");
