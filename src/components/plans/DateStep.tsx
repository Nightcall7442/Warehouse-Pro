import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslate } from "@/i18n";

/** Листание дня или месяца: стрелки по краям, дата посередине. */
export function DateStep({ title, note, onStep, unit }: {
  title: string; note?: string; onStep: (by: -1 | 1) => void; unit: "day" | "month";
}) {
  const t = useTranslate();
  const month = unit === "month";
  return (
    <div className="date-step">
      <button type="button" onClick={() => onStep(-1)} className="neo-btn-icon"
        aria-label={month ? t("Прошлый месяц", "O'tgan oy") : t("Предыдущий день", "Oldingi kun")}>
        <ChevronLeft size={18} />
      </button>
      <p><b className="first-upper">{title}</b>{note && <small>{note}</small>}</p>
      <button type="button" onClick={() => onStep(1)} className="neo-btn-icon"
        aria-label={month ? t("Следующий месяц", "Keyingi oy") : t("Следующий день", "Keyingi kun")}>
        <ChevronRight size={18} />
      </button>
    </div>
  );
}
