import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Columns3, Eye, EyeOff, GripVertical, Lock, RotateCcw } from "lucide-react";
import {
  DndContext, PointerSensor, KeyboardSensor, closestCenter,
  useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, sortableKeyboardCoordinates, useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ColumnId, OrderColumnDef } from "./order-columns";

const WIDTH = 312;

/**
 * Which columns the orders table shows, and in what order.
 *
 * Reordering is drag-and-drop because that is what people mean when they say
 * they want to move a column left or right. Keyboard reordering comes with it —
 * dnd-kit's keyboard sensor moves the focused row with the arrow keys — so the
 * feature isn't mouse-only.
 */
export function ColumnSettings({ all, hidden, onToggle, onMove, onReset, isCustomised, t, lang }: {
  all: OrderColumnDef[];
  hidden: ColumnId[];
  onToggle: (id: ColumnId) => void;
  onMove: (from: ColumnId, to: ColumnId) => void;
  onReset: () => void;
  isCustomised: boolean;
  t: (ru: string, uz: string) => string;
  lang: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const sensors = useSensors(
    // A few pixels of travel before a drag starts, so a click on the eye icon
    // inside the row is still a click and not an accidental one-pixel drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const place = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    // Right-aligned to the trigger and clamped, so it can't hang off-screen on
    // a narrow window.
    setPos({ top: r.bottom + 8, left: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)) });
  };

  useEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handleDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
    if (over && active.id !== over.id) onMove(active.id as ColumnId, over.id as ColumnId);
  };

  const visibleCount = all.length - hidden.length;

  return (
    <div style={{ position: "relative" }}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-label={t("Настроить столбцы", "Ustunlarni sozlash")}
        title={t("Столбцы таблицы", "Jadval ustunlari")}
        className="tool-btn"
      >
        <Columns3 size={17} />
        {isCustomised && <span className="filter-badge">{visibleCount}</span>}
      </button>

      {open && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t("Настройка столбцов", "Ustunlarni sozlash")}
          className="cols-pop"
          style={{ top: pos.top, left: pos.left, width: WIDTH }}
        >
          <header>
            <b>{t("Столбцы таблицы", "Jadval ustunlari")}</b>
            <button type="button" className="row-btn" onClick={onReset} disabled={!isCustomised}>
              <RotateCcw size={14} />{t("Сбросить", "Tiklash")}
            </button>
          </header>

          <div className="cols-list">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={all.map(c => c.id)} strategy={verticalListSortingStrategy}>
                {all.map(col => (
                  <SortableRow
                    key={col.id}
                    col={col}
                    hidden={hidden.includes(col.id)}
                    onToggle={onToggle}
                    t={t}
                    lang={lang}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function SortableRow({ col, hidden, onToggle, t, lang }: {
  col: OrderColumnDef;
  hidden: boolean;
  onToggle: (id: ColumnId) => void;
  t: (ru: string, uz: string) => string;
  lang: string;
}) {
  // A locked column is not sortable at all, so dnd-kit won't let anything be
  // dropped onto it either.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: col.id, disabled: col.locked });
  // «ПОЗИЦИЙ» — шапка таблицы; в перечне столбцов имя обычными буквами.
  const label = lang === "uz" ? col.label.uz : col.label.ru;
  const name = label.charAt(0) + label.slice(1).toLowerCase();

  return (
    <div ref={setNodeRef} className="cols-row" data-off={hidden || undefined} data-dragging={isDragging || undefined} style={{ transform: CSS.Transform.toString(transform), transition }}>
      {col.locked ? (
        <span className="cols-grip" title={t("Столбец нельзя скрыть или переместить", "Ustunni yashirib yoki ko'chirib bo'lmaydi")}><Lock size={14} /></span>
      ) : (
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cols-grip"
          aria-label={`${t("Переместить столбец", "Ustunni ko'chirish")}: ${name}`}
        >
          <GripVertical size={16} />
        </button>
      )}

      <b>{name}</b>

      <button
        type="button"
        className="cols-eye"
        onClick={() => onToggle(col.id)}
        disabled={col.locked}
        aria-pressed={!hidden}
        aria-label={`${hidden ? t("Показать столбец", "Ustunni ko'rsatish") : t("Скрыть столбец", "Ustunni yashirish")}: ${name}`}
      >
        {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}
