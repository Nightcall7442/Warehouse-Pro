import { Banknote, Coins, Package, Wallet } from "lucide-react";
import { KpiCard } from "./KpiCard";

interface Totals {
  revenue?: number;
  cogs?: number;
  grossProfit?: number;
  operatingExpenses?: number;
  netProfit?: number;
}
type Key = "revenue" | "cogs" | "grossProfit" | "operatingExpenses";

interface PnLSummaryCardsProps {
  current: Totals | undefined;
  previous: Totals | null | undefined;
  deltas: Partial<Record<Key, number | null>> | undefined;
  fmt: (value: number, short?: boolean) => string;
  /** Узкие плитки телефона: «1 234 567 890 сум» в них не помещается. */
  short?: boolean;
  t: (ru: string, uz: string) => string;
}

/**
 * Четыре слагаемых периода. Чистая прибыль отсюда ушла наверх, в заголовок:
 * ответ на странице один, и набран он крупно.
 */
export function PnLSummaryCards({ current, previous, deltas, fmt, short, t }: PnLSummaryCardsProps) {
  const figures = (key: Key) => ({
    value: fmt(current?.[key] ?? 0, short),
    delta: deltas?.[key] ?? null,
    prev: previous ? fmt(previous[key] ?? 0, true) : null,
    noBaseLabel: t("нет прошлого периода", "oldingi davr yo'q"),
    prevLabel: t("было", "edi"),
  });
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 md:gap-4">
      <KpiCard {...figures("revenue")} label={t("ВЫРУЧКА", "TUSHUM")} icon={<Coins size={18} />} accent="var(--kpi-blue)" higherIsBetter />
      <KpiCard {...figures("cogs")} label={t("СЕБЕСТОИМОСТЬ", "TANNARX")} icon={<Package size={18} />} accent="var(--kpi-orange)" higherIsBetter={false} />
      {/* Прибыль — состояние, поэтому оттенок смысловой, а не фирменный: на
          салатовом фирменном цвете убыток выглядел бы удачей. */}
      <KpiCard {...figures("grossProfit")} label={t("ВАЛОВАЯ ПРИБЫЛЬ", "YALPI FOYDA")} icon={<Wallet size={18} />}
        accent={(current?.grossProfit ?? 0) >= 0 ? "var(--color-success)" : "var(--color-danger)"} higherIsBetter />
      {/* «Расходы», а не «на доставку»: в число входит и фонд оплаты труда —
          подпись, называющая половину содержимого, хуже отсутствия подписи. */}
      <KpiCard {...figures("operatingExpenses")} label={t("РАСХОДЫ", "XARAJATLAR")} icon={<Banknote size={18} />} accent="var(--kpi-amber)" higherIsBetter={false} />
    </div>
  );
}
