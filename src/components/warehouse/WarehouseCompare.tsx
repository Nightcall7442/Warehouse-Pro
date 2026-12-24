import { useMemo, useState } from "react";
import { Columns3 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { ShowMore } from "@/components/ShowMore";
import { formatQty } from "@/lib/format";
import { qtyByUnit, unitShort } from "@/lib/units";
import { finder } from "@contracts/search-text";

type Warehouse = { id: number; name: string; isDefault?: boolean | null };
type Product = {
  id: number; name: string; code: string | null; unit: string | null;
  perWarehouse: Record<number, { available: number; current: number }>;
};

/**
 * Сравнение складов — товар строкой, склад колонкой.
 *
 * Прежний режим «Все склады» отдавал СУММУ по складам одной цифрой — и врал
 * дважды: продать можно только с основного, а в списке остатков строки
 * удваивались (по строке на склад). Здесь суммы нет: видно, где именно лежит
 * товар, и сколько свободно на каждом складе.
 *
 * На телефоне склады идут строками под товаром: колонками помещался один
 * первый, а сравнивать надо со вторым.
 */
export function WarehouseCompare({ warehouses }: { warehouses: Warehouse[] }) {
  const { lang } = useLang();
  const t = useTranslate();
  const isMobile = useIsMobile();
  const [search, setSearch] = useState("");
  // Без склада — по строке на каждую пару «товар × склад»; сводим здесь.
  const q = trpc.warehouseMulti.getStock.useQuery({ pageSize: 10000 });

  const all = useMemo(() => {
    const byProduct = new Map<number, Product>();
    for (const r of (q.data?.data ?? []) as Array<Record<string, unknown>>) {
      const pid = Number(r.productId);
      const row = byProduct.get(pid) ?? { id: pid, name: String(r.productName ?? ""), code: (r.productCode as string | null) ?? null, unit: (r.unit as string | null) ?? null, perWarehouse: {} };
      const wid = r.warehouseId == null ? null : Number(r.warehouseId);
      if (wid != null) row.perWarehouse[wid] = { available: Number(r.available ?? 0), current: Number(r.currentStock ?? 0) };
      byProduct.set(pid, row);
    }
    return Array.from(byProduct.values()).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }, [q.data]);
  const s = search.trim().toLowerCase();
  const rows = useMemo(() => { const hit = finder(s); return all.filter(p => hit(p.name, p.code)); }, [all, s]);
  // Рисуется окно; итоги — по всем найденным, а не по показанным.
  const win = useRenderWindow(rows, s);

  /* Итог — по единицам: «500» из штук, ящиков и килограммов вместе не значит ничего. */
  const totals = useMemo(() => new Map(warehouses.map(w => [
    w.id, qtyByUnit(rows.map(p => ({ unit: p.unit, totalQty: p.perWarehouse[w.id]?.available ?? 0 })), lang).split(" · "),
  ])), [rows, warehouses, lang]);
  const total = (w: Warehouse) => totals.get(w.id)?.map(part => <span key={part}>{part}</span>);

  const nameOf = (w: Warehouse) => `${w.name}${w.isDefault ? " ★" : ""}`;
  const cell = (p: Product, w: Warehouse) => {
    const c = p.perWarehouse[w.id];
    if (!c) return "—";
    return <>{formatQty(c.available)} {unitShort(p.unit, lang)}{c.current !== c.available && <small>{t("всего", "jami")} {formatQty(c.current)}</small>}</>;
  };
  const empty = (p: Product, w: Warehouse) => (p.perWarehouse[w.id]?.available ?? 0) > 0 ? undefined : "";

  return (
    <SectionCard icon={Columns3} color="teal"
      title={t("Сравнение складов", "Omborlarni taqqoslash")}
      note={t("Сколько свободно на каждом складе", "Har bir omborda qancha bo'sh")}>
      <PickSearch value={search} onChange={setSearch} testId="compare-search" hotkey placeholder={t("Название или код товара", "Mahsulot nomi yoki kodi")} />
      {q.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось загрузить остатки", "Qoldiqlarni yuklab bo'lmadi")} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <div className="rows-wait" aria-busy><i /><i /><i /></div>
      ) : rows.length === 0 ? (
        <SectionNotice kind="empty" message={s ? t("Ничего не найдено", "Hech narsa topilmadi") : t("На складах пока нет товара", "Omborlarda hali mahsulot yo'q")} />
      ) : isMobile ? (
        <div className="compare-list" data-testid="compare-list">
          <dl className="compare-one" data-sum="">
            <dt>{t("Свободно всего", "Jami bo'sh")}</dt>
            {warehouses.map(w => <dd key={w.id}><span>{nameOf(w)}</span><b>{total(w)}</b></dd>)}
          </dl>
          {win.shown.map(p => (
            <dl key={p.id} className="compare-one">
              <dt>{p.name}{p.code && <small>{p.code}</small>}</dt>
              {warehouses.map(w => <dd key={w.id} data-none={empty(p, w)}><span>{nameOf(w)}</span><b>{cell(p, w)}</b></dd>)}
            </dl>
          ))}
        </div>
      ) : (
        <div className="compare-scroll">
          <table className="report-table" data-testid="compare-table" style={{ minWidth: 220 + warehouses.length * 120 }}>
            <thead>
              <tr>
                <th>{t("Товар", "Mahsulot")}</th>
                {warehouses.map(w => <th key={w.id} className="num">{nameOf(w)}</th>)}
              </tr>
            </thead>
            <tbody>
              {win.shown.map(p => (
                <tr key={p.id}>
                  <td><b>{p.name}</b>{p.code && <small>{p.code}</small>}</td>
                  {warehouses.map(w => <td key={w.id} className="num" data-quiet={empty(p, w)}>{cell(p, w)}</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t("Свободно всего", "Jami bo'sh")}</td>
                {warehouses.map(w => <td key={w.id} className="num">{total(w)}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <ShowMore win={win} testId="compare-show-more" />
    </SectionCard>
  );
}
