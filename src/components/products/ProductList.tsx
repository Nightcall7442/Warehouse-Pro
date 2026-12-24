import { useIsMobile } from "@/hooks/use-mobile";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { ProductCard } from "./ProductCard";
import { ProductPhoneCard } from "./ProductPhoneCard";

export interface ProductListProps {
  products: Record<string, unknown>[];
  isLoading: boolean;
  onProductClick: (product: Record<string, unknown>) => void;
  /** Нет права менять каталог — нет ни корзинки, ни галочки: выбирать не для чего. */
  onDelete?: (id: number, name: string) => void;
  selected: ReadonlySet<number>;
  onToggleSelect?: (id: number) => void;
}

export function ProductList({ products, isLoading, onProductClick, onDelete, selected, onToggleSelect }: ProductListProps) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const Card = phone ? ProductPhoneCard : ProductCard;
  return (
    <div className="list-stack" aria-busy={isLoading || undefined}>
      {isLoading
        ? Array.from({ length: 5 }, (_, i) => <div key={i} className="row-card animate-pulse" style={{ height: phone ? 100 : 132 }} />)
        : products.map(p => (
          <Card key={p.id as number} p={p} lang={lang} fmt={fmt} onClick={() => onProductClick(p)}
            onDelete={onDelete && (id => onDelete(id, String(p.name)))}
            selected={selected.has(p.id as number)} onToggleSelect={onToggleSelect && (() => onToggleSelect(p.id as number))} />
        ))}
    </div>
  );
}
