import { cloneElement, isValidElement, useId, useRef } from "react";
import type { ChangeEvent, ReactElement, ReactNode } from "react";
import { Loader2, Upload, type LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";

/**
 * Общие кирпичи для страницы настроек.
 *
 * Раньше каждый раздел рисовал подписи, поля и кнопку сохранения по-своему:
 * где-то подпись 10px заглавными с разрядкой, где-то обычная; кнопка
 * «Сохранить» — то в конце формы, то посреди неё; отступы 3, 4, 5 и 6 подряд.
 * Семь разделов, семь трактовок одного и того же — именно из этого и
 * складывается ощущение дешёвой страницы.
 *
 * Здесь эти решения приняты один раз. Вид — классы .set-* в index.css.
 */

/* ── Заголовок раздела ─────────────────────────────────────────────────────
   Объясняет, ЧТО настраивается, а не повторяет пункт меню слева. */
export function SectionHeader({ title, description, icon, color }: { title: string; description?: string; icon: LucideIcon; color: KpiColor }) {
  return (
    <header className="set-head">
      <KpiIcon icon={icon} color={color} size={44} iconSize={20} />
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
    </header>
  );
}

/* ── Группа полей ──────────────────────────────────────────────────────────
   Разделитель ставится сверху и только между группами — линия перед первой
   группой отделяет её от заголовка и выглядит случайной. */
export function FieldGroup({ title, note, aside, children, first = false }: {
  title?: string;
  /** Пояснение под заголовком группы. */
  note?: ReactNode;
  /** Справа от заголовка: счётчик, выбор, кнопка. */
  aside?: ReactNode;
  children?: ReactNode;
  first?: boolean;
}) {
  return (
    <section className="set-group" data-first={first || undefined}>
      {(title || aside) && <div className="set-group-head">{title && <h3>{title}</h3>}{aside}</div>}
      {note && <p className="set-note">{note}</p>}
      {children}
    </section>
  );
}

/* ── Поле ──────────────────────────────────────────────────────────────────
   Подпись — обычным регистром. Прежние 10px заглавными с разрядкой на
   тёмном фоне давали контраст ниже нормы и читались как служебный шум. */
export function Field({ label, hint, wide, children }: {
  label: string; hint?: string;
  /** На всю ширину строки. */
  wide?: boolean;
  children: ReactElement<{ id?: string; "aria-describedby"?: string }>;
}) {
  const id = useId();
  const hintId = `${id}-hint`;

  // Подпись связывается с полем через htmlFor, а пояснение — через
  // aria-describedby, и оно намеренно ВНЕ <label>. Иначе доступным именем поля
  // становится «Телефон Для звонков из заказов»: скринридер зачитывает
  // пояснение как часть названия при каждом переходе по форме.
  return (
    <div className="field" data-wide={wide || undefined}>
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(children, { id, "aria-describedby": hint ? hintId : undefined })
        : children}
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

/** Поля в две колонки, где им хватает места, и в одну — где нет. */
export function FieldRow({ children }: { children: ReactNode }) {
  return <div className="set-fields">{children}</div>;
}

/* ── Переключатель из двух-трёх ────────────────────────────────────────────
   Каждая кнопка ставит СВОЁ значение: раньше обе кнопки темы висели на одном
   toggle, и нажатие на уже выбранную включало противоположную. */
export type SegmentOption<T extends string> = { value: T; label: string; Icon?: LucideIcon };

export function Segmented<T extends string>({
  value, options, onChange, ariaLabel,
}: { value: T; options: SegmentOption<T>[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="range-pills set-seg">
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value}
          onClick={() => onChange(o.value)} className={`range-pill${o.value === value ? " active" : ""}`}>
          {o.Icon && <o.Icon size={16} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── Включить или выключить ────────────────────────────────────────────────
   Слова слева, тумблер справа, нажимается вся строка. Раньше это был флажок
   в 18 точек — на телефоне в него надо было целиться. */
export function SwitchRow({ label, hint, note, checked, onChange, disabled, "data-testid": testId }: {
  label: string; hint?: string;
  /** Почему недоступно: видно сразу, а не после отказа. */
  note?: string;
  checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; "data-testid"?: string;
}) {
  return (
    <label className="set-switch" data-off={disabled || undefined}>
      <span>
        <b>{label}</b>
        {hint && <small>{hint}</small>}
        {note && <small data-tone="warning">{note}</small>}
      </span>
      <input type="checkbox" role="switch" className="neo-toggle" aria-label={label} checked={checked} disabled={disabled} data-testid={testId}
        onChange={e => onChange(e.target.checked)} />
    </label>
  );
}

/** Строка списка: значок, имя с меткой, подпись, справа — действия. */
export function SetRow({ lead, title, badge, note, children, dim, wide, testId }: {
  lead?: ReactNode; title: ReactNode; badge?: ReactNode; note?: ReactNode; children?: ReactNode; dim?: boolean;
  /** На телефоне действия — своей строкой под текстом. */
  wide?: boolean;
  testId?: string;
}) {
  return (
    <div className="set-row" data-dim={dim || undefined} data-wide={wide || undefined} data-testid={testId}>
      {lead}
      <div className="set-row-text">
        <p><b>{title}</b>{badge}</p>
        {note && <small>{note}</small>}
      </div>
      {children && <div className="set-row-acts">{children}</div>}
    </div>
  );
}

/** Картинка организации: логотип или значок вкладки. Нажимается и сама картинка, и кнопка рядом. */
export function ImagePick({ src, label, button, hint, accept = "image/*", small, onChange }: {
  src: string; label: string; button: string; hint: string; accept?: string; small?: boolean; onChange: (e: ChangeEvent<HTMLInputElement>) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const open = () => input.current?.click();
  return (
    <div className="set-image" data-small={small || undefined}>
      <button type="button" onClick={open} aria-label={label}>{src ? <img src={src} alt="" /> : <Upload size={small ? 17 : 22} />}</button>
      <div>
        <button type="button" onClick={open} className="neo-btn"><Upload size={16} />{button}</button>
        <small>{hint}</small>
      </div>
      <input ref={input} type="file" accept={accept} className="hidden" onChange={onChange} />
    </div>
  );
}

/** Пока раздел грузится — место под него, а не пустая карточка. */
export function SetWait({ rows = 4 }: { rows?: number }) {
  return <div className="report-wait" aria-busy>{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>;
}

/* ── Строка сохранения ─────────────────────────────────────────────────────
   Одна и та же во всех разделах: кнопка справа, слева — что произойдёт.
   На телефоне кнопка во всю ширину, под большим пальцем. */
export function SaveBar({ onSave, isPending, label, hint, disabled, onCancel, cancelLabel }: {
  onSave: () => void;
  isPending?: boolean;
  label: string;
  hint?: string;
  disabled?: boolean;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  return (
    <div className="set-save">
      {hint && <p>{hint}</p>}
      {onCancel && <button type="button" onClick={onCancel} className="neo-btn">{cancelLabel}</button>}
      <button type="button" onClick={onSave} disabled={isPending || disabled} className="neo-btn-primary">
        {isPending && <Loader2 size={16} className="animate-spin" />}
        {label}
      </button>
    </div>
  );
}
