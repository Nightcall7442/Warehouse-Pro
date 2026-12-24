import { useState, type ComponentProps, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NavBadge } from "@/components/NavBadge";
import { focusPanel } from "@/lib/focus-panel";

export type RailEntry = {
  key: string; label: string; icon?: LucideIcon; active: boolean; badge?: number; testId?: string;
  onClick?: () => void;
  /** Группа меню: её пункты открываются окошком справа от колонки. */
  children?: Array<{ key: string; label: string; active: boolean; onClick: () => void }>;
};

/** Кружок с первой буквой имени внизу колонки: за ним — кто вошёл, язык, тема и выход. */
type RailAccountProps = { name: string; note?: string; badge?: number; label: string; body: (close: () => void) => ReactNode };

/**
 * Меню планшета: узкая колонка, где под каждым значком стоит его название.
 *
 * Полное меню (264 точки) забирало у планшета треть экрана: таблицы уезжали
 * за край, а названия рвались посреди слова. Разделы, порядок и группы — те
 * же, что в полном меню; пункты группы раскрываются сбоку, а не вниз.
 *
 * Подгружается только на планшете: окошки групп весят 100 КБ, и в первом файле
 * сайта за них платили бы телефон и компьютер, где этой колонки нет.
 */
export default function NavRail({ mark, entries, label, bell, account }: { mark: ReactNode; entries: RailEntry[]; label: string; bell?: RailEntry; account: RailAccountProps }) {
  return (
    <div className="nav-rail" data-testid="nav-rail">
      <div className="nav-rail-mark">{mark}</div>
      <nav aria-label={label} className="nav-rail-list">
        {entries.map(e => (e.children ? <RailGroup key={e.key} entry={e} /> : <RailButton key={e.key} entry={e} onClick={e.onClick} />))}
      </nav>
      <div className="nav-rail-foot">
        {bell && <RailButton entry={bell} onClick={bell.onClick} />}
        <RailAccount {...account} />
      </div>
    </div>
  );
}

function RailButton({ entry: e, ...rest }: { entry: RailEntry } & ComponentProps<"button">) {
  const Icon = e.icon;
  return (
    <button type="button" className="nav-rail-item" data-active={e.active || undefined} aria-current={e.active && !e.children ? "page" : undefined} data-testid={e.testId} {...rest}>
      <span className="nav-rail-icon">
        {Icon && <Icon size={21} strokeWidth={e.active ? 2.3 : 1.7} />}
        <NavBadge n={e.badge ?? 0} />
      </span>
      <span className="nav-rail-label">{e.label}</span>
    </button>
  );
}

function RailGroup({ entry: e }: { entry: RailEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><RailButton entry={e} /></PopoverTrigger>
      <PopoverContent side="right" align="start" sideOffset={14} className="menu-pop" onOpenAutoFocus={focusPanel}>
        <p className="menu-pop-title">{e.label}</p>
        {e.children!.map(c => (
          <button key={c.key} type="button" className="menu-pop-item" data-active={c.active || undefined} onClick={() => { setOpen(false); c.onClick(); }}>{c.label}</button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function RailAccount({ name, note, badge = 0, label, body }: RailAccountProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="nav-rail-avatar" aria-label={label} title={label}>
          {(name.trim()[0] ?? "?").toUpperCase()}
          <NavBadge n={badge} />
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={14} className="menu-pop menu-pop-account" onOpenAutoFocus={focusPanel}>
        <p style={{ fontSize: 15, fontWeight: 700, color: "var(--color-text-primary)", margin: 0 }}>{name}</p>
        {note && <p style={{ fontSize: 12.5, color: "var(--color-text-tertiary)", margin: "2px 0 14px", overflowWrap: "anywhere" }}>{note}</p>}
        {body(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}
