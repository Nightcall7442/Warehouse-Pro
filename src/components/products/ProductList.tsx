import { Package } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { ProductCard } from "./ProductCard";
import { ProductPhoneCard } from "./ProductPhoneCard";

export interface ProductListProps {
  products: Record<string, unknown>[];
  isLoading: boolean;
  lang: string;
  fmt: (v: string | number, opts?: Record<string, unknown>) => string;
  onProductClick: (product: Record<string, unknown>) => void;
  onDelete: (id: number, name: string) => void;
  selected: Set<number>;
  onToggleSelect: (id: number) => void;
  /** Может ли смотрящий менять каталог. Без права строки рисуются без кнопки
   *  удаления и без флажка выбора — выбирать становится не для чего. По
   *  умолчанию true, чтобы существующие вызовы не меняли поведения. */
  canEdit?: boolean;
}

export function ProductList({ products, isLoading, lang, fmt, onProductClick, onDelete, selected, onToggleSelect, canEdit = true }: ProductListProps) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();
  const Card = phone ? ProductPhoneCard : ProductCard;

  return (
    <div className="list-stack">
      {isLoading ? (
        Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="animate-pulse" style={{ height: phone ? 100 : 120, borderRadius: 18, background: "var(--color-surface-light)" }} />
        ))
      ) : products.length === 0 ? (
        <div className="table-card" style={{ padding: "48px 24px", textAlign: "center" }}>
          <Package size={44} style={{ color: "var(--color-text-tertiary)", margin: "0 auto 14px" }} />
          <p style={{ color: "var(--color-text-secondary)", fontSize: 14, margin: 0 }}>{t("Нет товаров", "Mahsulot yo'q")}</p>
        </div>
      ) : (
        products.map((p) => (
          <Card key={p.id as number} p={p} lang={lang} fmt={fmt}
            onClick={() => onProductClick(p)}
            onDelete={canEdit ? (id) => onDelete(id, String(p.name)) : undefined}
            selected={selected.has(p.id as number)}
            onToggleSelect={canEdit ? () => onToggleSelect(p.id as number) : undefined}
          />
        ))
      )}
    </div>
  );
}
