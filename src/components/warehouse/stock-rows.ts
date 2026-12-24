import { useMemo } from "react";
import { barcodeVariants } from "@contracts/barcode";
import { isLowStock } from "@/lib/low-stock";

/**
 * Строка остатков и свод склада.
 *
 * warehouseMulti.getStock — сырой SQL, tRPC видит его ответ как `unknown`:
 * эти два типа повторяют SELECT процедуры. Дробные колонки приходят из mysql2
 * строками, COUNT() — числами.
 */
export type StockRow = {
  /** 0 — строки остатка нет: на этом складе товар не держали. */
  id: number;
  productId: number;
  currentStock: string;
  reserved: string;
  available: string;
  productName: string;
  productCode: string;
  barcode?: string | null;
  category: string | null;
  unit: "kg" | "l" | "pcs" | "box" | "pack" | "m" | "block";
  unitWeight: string;
  unitPrice: string;
  /** Пусто у ролей, которым закупочную цену не показывают. */
  costPrice: string | undefined;
  reorderPoint: string;
};

export type StockSummary = { totalSKUs: number; totalWeight: string; lowStockCount: number };

/** Сколько позиций сервер отдаёт за раз. */
export const STOCK_LIMIT = 10000;

/**
 * Порог — тот же, что у сервера: свободного не больше порога, порог задан, и
 * товар на этом складе держат. Без последнего на втором складе «заканчивался»
 * весь каталог, которого там никогда не было.
 */
export const isLow = (r: StockRow) => Number(r.id) > 0 && isLowStock(r.available, r.reorderPoint);

export type StockFilter = { search: string; category: string; lowOnly: boolean };
export const EVERYTHING: StockFilter = { search: "", category: "", lowOnly: false };

/**
 * Отбор остатков.
 *
 * Список приходит целиком, поэтому и ищет сама страница: каждое слово больше
 * не ходит на сервер, и находит она то же, что каталог, — по названию, коду и
 * штрих-коду. Раньше склад искал только по названию.
 */
export function useStockFilter(all: StockRow[] | undefined, { search, category, lowOnly }: StockFilter, foundByServer: boolean) {
  // Категории — из самих строк: отдельного справочника странице не нужно.
  const categories = useMemo(
    () => [...new Set((all ?? []).map(r => r.category).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, "ru")),
    [all],
  );
  const rows = useMemo(() => {
    const q = foundByServer ? "" : search.trim().toLowerCase();
    if (!all || (!q && !category && !lowOnly)) return all;
    // Сканер-пистолет печатает код прямо в поиск, и нуль впереди он может потерять.
    const codes = new Set(barcodeVariants(q));
    return all.filter(r =>
      (!q || r.productName.toLowerCase().includes(q) || (r.productCode ?? "").toLowerCase().includes(q) || (!!r.barcode && codes.has(r.barcode)))
      && (!category || r.category === category)
      && (!lowOnly || isLow(r)));
  }, [all, search, category, lowOnly, foundByServer]);

  return { categories, rows };
}
