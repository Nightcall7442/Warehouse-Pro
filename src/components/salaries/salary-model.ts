import { bizDate, bizNow, bizTime, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";

export const PERIODS = [
  { value: "week"    as const, ru: "Неделя",  uz: "Hafta" },
  { value: "month"   as const, ru: "Месяц",   uz: "Oy" },
  { value: "quarter" as const, ru: "Квартал", uz: "Chorak" },
];

export type PeriodKind = "week" | "month" | "quarter";
export type Fmt = (v: number) => string;
export type T = (ru: string, uz: string) => string;

export type SalaryRow = {
  agentId: number;
  agentName: string;
  role: string;
  baseSalary: number;
  commissionRate: number;
  salesAmount: number;
  commissionAmount: number;
  /*
    Курьерские слагаемые. У остальных ролей они нули сами собой — доставок за
    ними не числится.

    В составе начисления их не было, и три показанные части (оклады, комиссия,
    премии) не складывались в итог: у организации с курьерами разница уходила
    в никуда, а «состав» отвечал на вопрос «почему столько» неполной правдой.
  */
  deliveryPay: number;
  allowancePay: number;
  totalSalary: number;
  /** Что формула предлагает вычесть за подозрительные визиты; решает директор. */
  fraudDeductionProposed: number;
  /** Недостача, на которую начисленного не хватило. */
  cashShortageLeft?: number;
  breakdown: { fraudDeduction: number; cashShortage?: number };
};

export type Payout = {
  id: number;
  userId: number;
  userName: string;
  kind: "payout" | "advance";
  amount: string;
  paidAt: string | Date;
  note: string | null;
  /*
    Когда сам получатель подтвердил, что деньги у него.

    Пусто — не «не получил», а «ещё не подтвердил»: деньги могли отдать в руки,
    а телефон человек откроет вечером. Поэтому колонка спокойная, без красного:
    тревожить ею директора не за что.
  */
  confirmedAt: string | Date | null;
  paidByName: string | null;
};

/** Что человеку уже отдали за период. */
export type PaidTo = { total: number; advances: number; entries: Payout[] };

export type SalaryTotals = { base: number; commission: number; delivery: number; allowance: number; held: number; total: number; paid: number; advances: number; due: number };

export const asDate = (v: string | Date) => bizTime(v);

/** «ВЫП-000042» — номер, который можно назвать вслух и найти. */
export const payoutNo = (p: Payout) => `${p.kind === "advance" ? "АВ" : "ВЫП"}-${String(p.id).padStart(6, "0")}`;

/** Инициалы для кружка: две буквы — ровно столько помещается и читается. */
export const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() ?? "").join("");

/**
 * Какой именно период сейчас на экране.
 *
 * Стрелки листают назад, и без подписи «сентябрь 2026» человек через два
 * нажатия перестаёт понимать, что он смотрит.
 */
export function periodLabel(period: PeriodKind, offset: number, lang: string): string {
  const now = bizNow();
  const loc = { locale: dateLocale(lang) };
  if (period === "month") {
    return format(bizDate(now.getFullYear(), now.getMonth() - offset, 1), "LLLL yyyy", loc);
  }
  if (period === "quarter") {
    const start = bizDate(now.getFullYear(), (Math.floor(now.getMonth() / 3) - offset) * 3, 1);
    return `${Math.floor(start.getMonth() / 3) + 1} ${lang === "uz" ? "chorak" : "квартал"} ${start.getFullYear()}`;
  }
  const end = bizDate(now.getFullYear(), now.getMonth(), now.getDate() - 7 * offset);
  const start = bizDate(end.getFullYear(), end.getMonth(), end.getDate() - 6);
  return `${format(start, "d MMM", loc)} — ${format(end, "d MMM", loc)}`;
}

/** Доставки, обед и дорожные: в оклад и комиссию не входят, а в начисленном есть. */
export const extraOf = (r: SalaryRow) => Number(r.deliveryPay ?? 0) + Number(r.allowancePay ?? 0);

/** Удержано: вычет за визиты и недостача. В разбивке они со знаком минус, здесь — положительной суммой. */
export const heldOf = (r: SalaryRow) => Math.max(0, -Number(r.breakdown?.fraudDeduction ?? 0)) + Math.max(0, -Number(r.breakdown?.cashShortage ?? 0));

/** Из чего сложилось начисленное — словами. Ноль не называем: «комиссия 0» ничего не сообщает. */
export function salaryParts(r: SalaryRow, t: T, fmt: Fmt): string[] {
  const parts: Array<[string, number]> = [
    [t("оклад", "maosh"), Number(r.baseSalary ?? 0)],
    [t("комиссия", "komissiya"), Number(r.commissionAmount ?? 0)],
    [t("доставки", "yetkazish"), Number(r.deliveryPay ?? 0)],
    [t("обед и дорожные", "tushlik va yo'l"), Number(r.allowancePay ?? 0)],
  ];
  // Сумма не рвётся между строками: «227 280» и «сум» порознь не читаются.
  return parts.filter(([, v]) => v > 0).map(([label, v]) => `${label} ${fmt(v).replace(/ /g, "\u00a0")}`);
}
