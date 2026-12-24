import { AlertTriangle, ChevronDown, Copy, ListChecks } from "lucide-react";
import { useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { formatQty } from "@/lib/format";
import { notify } from "@/lib/toast";
import { ShowMore } from "@/components/ShowMore";

/**
 * Строки проверки файла: ошибки, замечания, повторы.
 *
 * Показываются все, а не пять первых: чинить файл по пяти строкам за раз —
 * это десять загрузок. Список копируется — его шлют тому, кто файл составлял.
 */
export function ImportLines({ lines, count, title, hint, tone, folded }: {
  lines: string[]; count: number; title: string; hint?: string; tone?: "danger" | "warning"; folded?: boolean;
}) {
  const t = useTranslate();
  const win = useRenderWindow(lines, title, 20);
  if (count === 0) return null;
  const copy = () => navigator.clipboard.writeText(lines.join("\n")).then(
    () => notify.success(t("Список скопирован", "Ro'yxat nusxalandi")),
    () => notify.error(t("Не скопировалось", "Nusxalanmadi")),
  );
  const list = (
    <>
      {hint && <p>{hint}</p>}
      <ul>{win.shown.map((line, i) => <li key={i}>{line}</li>)}</ul>
      <ShowMore win={win} testId="import-more" />
      {win.hidden === 0 && count > lines.length && <p>{t(`И ещё ${count - lines.length}: сначала поправьте эти.`, `Yana ${count - lines.length} ta: avval shularni tuzating.`)}</p>}
    </>
  );
  if (folded) return <details className="import-lines"><summary>{title}: {count} <ChevronDown size={15} aria-hidden /></summary>{list}</details>;
  return (
    <section className="import-lines" data-tone={tone} data-testid={`import-${tone}`}>
      <header>
        <AlertTriangle size={17} aria-hidden />
        <b>{title}{tone === "danger" && `: ${count}`}</b>
        {tone === "danger" && count > 1 && <button type="button" className="row-btn" onClick={() => void copy()} aria-label={t("Скопировать", "Nusxalash")}><Copy size={14} /> <span>{t("Скопировать", "Nusxalash")}</span></button>}
      </header>
      {list}
    </section>
  );
}

interface Column { field: string; title: string; label: string; kind: string }

/** Число — как его поняла программа: «150.000» в цене видно стало 150 000, а не 150. */
const shown = ({ kind }: Column, value = "") => kind !== "text" && value !== "" && Number.isFinite(Number(value)) ? formatQty(Number(value), 3) : value;

/** Какие столбцы узнаны и какие останутся в файле. */
export function ImportColumns({ columns, ignored }: { columns: Column[]; ignored: string[] }) {
  const t = useTranslate();
  return (
    <section className="import-cols" data-testid="import-columns">
      <h3 className="modal-section"><ListChecks size={17} aria-hidden /> {t("Как поняты столбцы", "Ustunlar qanday tushunildi")}</h3>
      <ul>
        {columns.map(c => (
          <li key={c.field}>{c.label}{c.title !== c.label && <small>{t("в файле", "faylda")} «{c.title}»</small>}</li>
        ))}
      </ul>
      {ignored.length > 0 && <p><b>{t("Не загрузятся:", "Yuklanmaydi:")}</b> {ignored.join(", ")}</p>}
    </section>
  );
}

/** Первые строки файла — так, как их прочла программа. */
export function ImportRows({ columns, rows, total }: { columns: Column[]; rows: Record<string, string>[]; total: number }) {
  const t = useTranslate();
  const phone = useIsMobile();
  if (rows.length === 0) return null;
  const title = <h3 className="modal-section">{total > rows.length ? t(`Первые ${rows.length} из ${total}`, `${total} tadan birinchi ${rows.length} tasi`) : t("Строки файла", "Fayl qatorlari")}</h3>;
  if (phone) {
    return (
      <section>
        {title}
        <div className="count-list import-cards">
          {rows.map((row, i) => (
            <div key={i}>
              <b>{row.name || "—"}</b>
              <p>{columns.filter(c => c.field !== "name" && row[c.field]).map(c => <span key={c.field}>{c.label}: <em>{shown(c, row[c.field])}</em></span>)}</p>
            </div>
          ))}
        </div>
      </section>
    );
  }
  return (
    <section>
      {title}
      <div className="import-table">
        <table className="report-table">
          <thead><tr>{columns.map(c => <th key={c.field} data-num={c.kind !== "text" || undefined}>{c.label}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i}>{columns.map(c => <td key={c.field} data-num={c.kind !== "text" || undefined}>{shown(c, row[c.field])}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </section>
  );
}
