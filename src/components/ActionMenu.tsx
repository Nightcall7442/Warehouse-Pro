import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { focusPanel } from "@/lib/focus-panel";

/**
 * Кнопка ряда действий (ActionBar), за которой стоит список: «Печать» — какой документ.
 *
 * Список был своим слоем под кнопкой: на телефоне он уезжал за левый край
 * экрана, а нажатие мимо его не закрывало. Место и закрытие — у Popover.
 */
export function ActionMenu({ icon: Icon, label, title, items, testId }: {
  icon: LucideIcon; label: string; title: string; testId?: string;
  items: { label: string; onClick: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  const phone = useIsMobile();
  const tight = useMedia("(max-width: 1279.98px)");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="neo-btn page-action tap" aria-label={label} data-testid={testId}>
          <Icon size={phone ? 19 : 15} /><span>{label}</span>{!phone && !tight && <ChevronDown size={14} />}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} collisionPadding={12} className="menu-pop menu-pop-wide" onOpenAutoFocus={focusPanel}>
        <p className="menu-pop-title">{title}</p>
        {items.map(i => (
          <button key={i.label} type="button" className="menu-pop-item" onClick={() => { setOpen(false); i.onClick(); }}>{i.label}</button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
