import { AlertTriangle, TrendingDown, Users, Wallet } from "lucide-react";
import { Amount } from "@/components/Amount";
import { StatTile } from "@/components/StatTile";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsCompact } from "@/hooks/use-width";
import { money } from "./constants";

export interface CounterpartyStatsData {
  suppliersTotal: number; debtorsCount: number;
  debtUzs: number; debtUsd: number;
  overdueUzs: number; overdueUsd: number;
  paid30Uzs: number; paid30Usd: number;
}

/**
 * Сводка расчётов. Две валюты умещаются в одну плитку намеренно: долг в сумах
 * и в долларах — не два разных показателя, а один, просто в разных деньгах.
 * Разносить их по отдельным плиткам значило бы удвоить строку и заставить
 * читателя складывать глазами то, что складывать нельзя.
 *
 * Долларовая строка появляется, только если такие долги вообще есть: у
 * большинства организаций их нет, и вечный «0 USD» был бы шумом.
 */
export function CounterpartyStats({ stats, lang }: { stats: CounterpartyStatsData; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const short = [useIsMobile(), useIsCompact()].some(Boolean);
  const usd = (v: number) => v > 0 ? `+ ${money(v, "USD")}` : undefined;
  const late = stats.overdueUzs > 0 || stats.overdueUsd > 0;
  return (
    <div className="kpi-strip">
      <StatTile icon={Users} color="amber" label={t("Контрагентов", "Kontragentlar")} value={stats.suppliersTotal}
        note={stats.debtorsCount > 0 ? t(`с долгом: ${stats.debtorsCount}`, `qarzdor: ${stats.debtorsCount}`) : undefined} />
      <StatTile icon={Wallet} color="orange" label={t("Мы должны", "Biz qarzdormiz")} value={<Amount value={stats.debtUzs} short={short} />} note={usd(stats.debtUsd)} />
      <StatTile icon={AlertTriangle} color={late ? "red" : "gray"} label={t("Просрочено", "Muddati o'tgan")}
        value={<span style={late ? { color: "var(--color-danger-text)" } : undefined}><Amount value={stats.overdueUzs} short={short} /></span>} note={usd(stats.overdueUsd)} noteTone="danger" />
      <StatTile icon={TrendingDown} color="green" label={t("Оплачено за 30 дней", "30 kunda to'langan")} value={<Amount value={stats.paid30Uzs} short={short} />} note={usd(stats.paid30Usd)} />
    </div>
  );
}
