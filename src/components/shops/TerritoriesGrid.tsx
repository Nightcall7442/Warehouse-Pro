import { ChevronRight, Store } from "lucide-react";
import { plural } from "@/lib/plural";

interface Territory { id: number; name: string; color: string | null; shopCount: number; totalDebt: string | null; }

/**
 * Территории: сколько в каждой магазинов и долга.
 *
 * Клетки, а не строки во всю ширину: на большом экране между именем территории
 * и её числами было около тысячи точек пустоты, и глаз терял строку. Каждая
 * клетка — кнопка: до неё можно дойти клавишей Tab, раньше это были просто
 * блоки, нажимаемые только мышью.
 */
export function TerritoriesGrid({ territories, totalShops, lang, fmt, onSelectAll, onSelectTerritory }: {
  territories: Territory[]; totalShops: number; lang: string;
  fmt: (v: number | string | null | undefined, opts?: { decimals?: number }) => string;
  onSelectAll: () => void; onSelectTerritory: (territoryId: number) => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const shops = (n: number) => t(`${n} ${plural(n, "магазин", "магазина", "магазинов")}`, `${n} do'kon`);

  return (
    <div className="territory-grid">
      <button type="button" className="territory" onClick={onSelectAll}>
        <span className="territory-mark" data-all=""><Store size={18} /></span>
        <span className="territory-name"><b>{t("Все магазины", "Barcha do'konlar")}</b><small>{shops(totalShops)}</small></span>
        <ChevronRight size={16} className="territory-go" />
      </button>
      {territories.map(x => {
        const debt = Number(x.totalDebt ?? 0);
        return (
          <button key={x.id} type="button" className="territory" onClick={() => onSelectTerritory(x.id)}>
            <span className="territory-mark" style={{ "--dot": x.color || "var(--color-text-tertiary)" } as React.CSSProperties} />
            <span className="territory-name"><b>{x.name}</b><small>{shops(x.shopCount)}</small></span>
            {debt > 0 && <span className="territory-debt"><small>{t("долг", "qarz")}</small>{fmt(debt, { decimals: 0 })}</span>}
            <ChevronRight size={16} className="territory-go" />
          </button>
        );
      })}
      {territories.length === 0 && <p className="territory-empty">{t("Нет территорий", "Territoriyalar yo'q")}</p>}
    </div>
  );
}
