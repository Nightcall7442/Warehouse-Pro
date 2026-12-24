import { AlertCircle, Banknote, Store, UserCheck } from "lucide-react";
import { Amount } from "@/components/Amount";
import { StatTile } from "@/components/StatTile";
import { useIsCompact } from "@/hooks/use-width";

export interface ShopKpiStats { total: number; activeCount: number; debtCount: number; totalDebt: number; }

export function ShopStats({ stats, lang }: { stats: ShopKpiStats; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  // Четыре плитки в ряд узкие и на планшете, и на ноутбуке: полная сумма — в подсказке.
  const short = useIsCompact();
  return (
    <div className="kpi-strip">
      <StatTile icon={Store} color="amber" label={t("Всего магазинов", "Jami do'konlar")} value={stats.total} />
      <StatTile icon={UserCheck} color="green" label={t("Активные", "Faollar")} value={stats.activeCount} />
      <StatTile icon={AlertCircle} color="orange" label={t("С долгом", "Qarzdor")} value={stats.debtCount} />
      <StatTile icon={Banknote} color="red" label={t("Общий долг", "Umumiy qarz")} value={<Amount value={stats.totalDebt} short={short} />} />
    </div>
  );
}
