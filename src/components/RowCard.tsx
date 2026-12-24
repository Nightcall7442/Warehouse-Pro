import type { CSSProperties, ReactNode } from "react";

/**
 * Строка списка на телефоне: что и сколько — первой строкой, подробности —
 * второй, состояние и действия — третьей.
 *
 * Таблицы на узком экране раскладывались в столбик «подпись · значение»: один
 * приход занимал семь строк, и на экране их помещалось два. Здесь то же
 * сведение в три строки, а подписи не нужны — их заменяет место.
 */
export function RowCard({ title, value, tone, note, children, lead, strip, dim, selected, onClick, testId }: {
  title: ReactNode; value?: ReactNode;
  /** Цвет числа: долг — красным, поступление — зелёным. */
  tone?: "danger" | "warning" | "success" | "primary";
  note?: ReactNode; children?: ReactNode;
  /** Слева от текста: фото, буква, галочка. */
  lead?: ReactNode;
  /** Полоска состояния по левому краю. */
  strip?: string;
  dim?: boolean; selected?: boolean; onClick?: () => void; testId?: string;
}) {
  return (
    <div className="row-card" data-testid={testId} data-dim={dim || undefined} data-selected={selected || undefined} data-strip={strip ? "" : undefined}
      style={strip ? { "--strip": strip } as CSSProperties : undefined}
      role={onClick ? "link" : undefined} tabIndex={onClick ? 0 : undefined}
      onClick={onClick} onKeyDown={onClick ? e => { if (e.key === "Enter" && e.target === e.currentTarget) onClick(); } : undefined}>
      {lead}
      <div className="row-card-body">
        <div className="row-card-top">
          <b className="row-card-title">{title}</b>
          {value !== undefined && value !== null && <span className="row-card-value" style={tone && { color: `var(--color-${tone}-text)` }}>{value}</span>}
        </div>
        {note && <div className="row-card-note">{note}</div>}
        {children && <div className="row-card-foot">{children}</div>}
      </div>
    </div>
  );
}
