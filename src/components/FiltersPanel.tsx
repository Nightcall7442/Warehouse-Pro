import { useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useOverlay } from "@/lib/overlay";
import { focusPanel } from "@/lib/focus-panel";

/**
 * «Фильтры» страниц-списков: одна кнопка со счётчиком вместо рядов чипов.
 *
 * Раньше период, оплата и статусы стояли чипами над таблицей, те же статусы —
 * ещё счётчиками и ещё списком, и на ноутбуке таблица начиналась с середины
 * экрана, а на телефоне первого заказа не было видно вовсе. Здесь они в
 * одном месте: на компьютере — окошком под кнопкой, на телефоне — шторкой
 * снизу. Ничего не убрано, счётчик на кнопке говорит, сколько включено.
 */
export function FiltersPanel({ phone, count, label, title, done, onReset, resetLabel, testId, children }: {
  phone: boolean; count: number; label: string; title: string; done: string;
  onReset?: () => void; resetLabel: string; testId?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useOverlay({ open: open && phone, onClose: () => setOpen(false) });

  const badge = count > 0 && <span className="filter-badge">{count}</span>;
  const head = (
    <div className="flex items-center justify-between gap-3" style={{ marginBottom: 14 }}>
      <p style={{ fontSize: phone ? 18 : 15, fontWeight: 800, letterSpacing: "-0.01em", color: "var(--color-text-primary)", margin: 0 }}>{title}</p>
      <div className="flex items-center gap-1">
        {count > 0 && onReset && (
          <button type="button" onClick={onReset} style={{ minHeight: 40, padding: "0 12px", fontSize: 13, fontWeight: 600, color: "var(--color-primary-text)" }}>{resetLabel}</button>
        )}
        {phone && <button type="button" className="neo-btn-icon" style={{ width: 40, height: 40 }} onClick={() => setOpen(false)} aria-label={done}><X size={18} /></button>}
      </div>
    </div>
  );

  if (phone) return (
    <>
      <button type="button" className="tool-btn" onClick={() => setOpen(true)} aria-label={label} aria-expanded={open} data-testid={testId}>
        <SlidersHorizontal size={19} />{badge}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end" role="dialog" aria-modal="true" aria-label={title}>
          <div className="absolute inset-0 glass-overlay" onClick={() => setOpen(false)} />
          <div className="bottom-sheet">
            <span className="bottom-sheet-grip" aria-hidden />
            {head}
            <div className="filter-groups bottom-sheet-scroll">{children}</div>
            <button type="button" className="neo-btn-primary w-full" style={{ minHeight: 50, marginTop: 14, flexShrink: 0, justifyContent: "center" }} onClick={() => setOpen(false)}>{done}</button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="tool-btn tool-btn-wide" aria-label={label} data-testid={testId}>
          <SlidersHorizontal size={16} />{label}{badge}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="filter-popover" onOpenAutoFocus={focusPanel}>
        {head}
        <div className="filter-groups">{children}</div>
      </PopoverContent>
    </Popover>
  );
}

/** Группа внутри «Фильтров»: подпись и её варианты. */
export function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-tertiary)", margin: "0 0 8px" }}>{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
