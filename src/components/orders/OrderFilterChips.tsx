import { useState, type ReactNode } from "react";
import { Bookmark, Save, X } from "lucide-react";
import { useTranslate } from "@/i18n";
import { STATUS } from "./theme-tokens";
import { FilterGroup } from "@/components/FiltersPanel";

export interface ActiveFilters {
  datePreset?: string;
  status?: string;
  paymentMethod?: string;
  paymentStatus?: string;
}

interface Props {
  /** Свой отрезок дат — последним в группе «Период» (на телефоне календарь живёт здесь). */
  dates?: ReactNode;
  filters: ActiveFilters;
  onChange: (filters: ActiveFilters) => void;
  savedFilters?: Array<{ id: number; name: string; filterConfig: unknown }>;
  onSave?: (name: string, config: ActiveFilters) => void;
  onDelete?: (id: number) => void;
  onLoad?: (config: ActiveFilters) => void;
}

const DATE_PRESETS = [
  { value: "today", labelRu: "Сегодня", labelUz: "Bugun" },
  { value: "yesterday", labelRu: "Вчера", labelUz: "Kecha" },
  { value: "week", labelRu: "Эта неделя", labelUz: "Bu hafta" },
  { value: "month", labelRu: "Этот месяц", labelUz: "Bu oy" },
];

/* Цвет — из общего словаря статусов, см. OrderKanbanBoard о трёх копиях. */
const STATUS_CHIPS = [
  { value: "pending", labelRu: "Ожидает", labelUz: "Kutishda" },
  { value: "new", labelRu: "Новые", labelUz: "Yangi" },
  { value: "processing", labelRu: "В обработке", labelUz: "Jarayonda" },
  { value: "shipped", labelRu: "Отгружены", labelUz: "Yuklangan" },
  { value: "delivered", labelRu: "Доставлены", labelUz: "Yetkazildi" },
  { value: "cancelled", labelRu: "Отменённые", labelUz: "Bekor qilingan" },
  { value: "returned", labelRu: "Возвращённые", labelUz: "Qaytarilgan" },
].map(c => ({ ...c, color: STATUS[c.value]?.dot ?? "var(--color-text-tertiary)" }));

const PAYMENT_CHIPS = [
  { value: "cash", labelRu: "Наличные", labelUz: "Naqd" },
  { value: "card", labelRu: "Карта", labelUz: "Karta" },
  { value: "transfer", labelRu: "Перечисление", labelUz: "O'tkazma" },
  { value: "debt", labelRu: "В долг", labelUz: "Qarzga" },
];

/** Группы внутри «Фильтров»: период, статус, оплата и сохранённые наборы. */
export function OrderFilterChips({ dates, filters, onChange, savedFilters, onSave, onDelete, onLoad }: Props) {
  const t = useTranslate();
  const [saveName, setSaveName] = useState("");
  const activeCount = Object.values(filters).filter(Boolean).length;
  const toggle = (key: keyof ActiveFilters, value: string) => onChange({ ...filters, [key]: filters[key] === value ? undefined : value });
  const save = () => {
    if (!saveName.trim() || !onSave) return;
    onSave(saveName.trim(), filters);
    setSaveName("");
  };

  return (
    <>
      <FilterGroup label={t("Период", "Davr")}>
        {DATE_PRESETS.map(p => (
          <button key={p.value} type="button" className="pick-chip" aria-pressed={filters.datePreset === p.value} onClick={() => toggle("datePreset", p.value)}>
            {t(p.labelRu, p.labelUz)}
          </button>
        ))}
        {dates}
      </FilterGroup>
      <FilterGroup label={t("Статус", "Holat")}>
        {STATUS_CHIPS.map(s => (
          <button key={s.value} type="button" className="pick-chip" aria-pressed={filters.status === s.value} onClick={() => toggle("status", s.value)}>
            <span style={{ width: 8, height: 8, borderRadius: 3, background: s.color }} />
            {t(s.labelRu, s.labelUz)}
          </button>
        ))}
      </FilterGroup>
      <FilterGroup label={t("Оплата", "To'lov")}>
        {PAYMENT_CHIPS.map(p => (
          <button key={p.value} type="button" className="pick-chip" aria-pressed={filters.paymentMethod === p.value} onClick={() => toggle("paymentMethod", p.value)}>
            {t(p.labelRu, p.labelUz)}
          </button>
        ))}
      </FilterGroup>
      {((savedFilters?.length ?? 0) > 0 || (activeCount > 0 && onSave)) && (
        <FilterGroup label={t("Сохранённые", "Saqlangan")}>
          {savedFilters?.map(f => (
            <span key={f.id} className="pick-chip" style={{ paddingRight: onDelete ? 4 : undefined }}>
              <button type="button" className="inline-flex items-center gap-1.5" onClick={() => onLoad?.(f.filterConfig as ActiveFilters)}><Bookmark size={13} />{f.name}</button>
              {onDelete && (
                <button type="button" className="pick-chip-x" onClick={() => onDelete(f.id)} aria-label={`${t("Удалить фильтр", "Filtrni o'chirish")}: ${f.name}`}><X size={13} /></button>
              )}
            </span>
          ))}
          {activeCount > 0 && onSave && (
            <span className="flex items-center gap-2 w-full">
              <input className="neo-input" style={{ flex: 1, minWidth: 0, padding: "9px 14px" }} placeholder={t("Назвать и сохранить этот набор", "Shu to'plamni nomlab saqlash")}
                value={saveName} onChange={e => setSaveName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") save(); }} />
              <button type="button" className="neo-btn-icon flex-shrink-0" onClick={save} disabled={!saveName.trim()} aria-label={t("Сохранить", "Saqlash")}><Save size={17} /></button>
            </span>
          )}
        </FilterGroup>
      )}
    </>
  );
}
