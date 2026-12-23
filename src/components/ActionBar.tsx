import type { ReactNode } from "react";
import { Link } from "react-router";
import { Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";

export interface PageAction {
  icon: LucideIcon; label: string;
  /** Короткое слово для телефона и планшета, где полное не помещается: «Возврат» вместо «Оформить возврат». */
  short?: string;
  onClick?: () => void; to?: string;
  /** Главное действие экрана — оно одно, с заливкой. */
  primary?: boolean;
  danger?: boolean; disabled?: boolean; busy?: boolean; pressed?: boolean; testId?: string;
  /** На большом экране — один значок: «Удалить» не должно спорить с «Сохранить». */
  iconOnly?: boolean;
  /** Почему кнопка выключена. */
  hint?: string;
}

/** Одна клетка ряда. Кнопки со своим окном («Оформить возврат», «Повторить») рисуют себя ею же и встают в тот же ряд. */
export function ActionButton({ icon, label, short, onClick, to, primary, danger, disabled, busy, pressed, testId, iconOnly, hint }: PageAction) {
  const phone = useIsMobile();
  const tight = useMedia("(max-width: 1279.98px)") || phone;
  const Icon = busy ? Loader2 : icon;
  const cls = `${primary ? "neo-btn-primary" : "neo-btn"} page-action tap`;
  const body = <><Icon size={phone ? 19 : 15} className={busy ? "animate-spin" : undefined} />{(phone || !iconOnly) && <span>{tight ? short ?? label : label}</span>}</>;
  return to
    ? <Link to={to} className={cls} aria-label={label} data-testid={testId}>{body}</Link>
    : <button type="button" className={cls} data-tone={danger ? "danger" : undefined} aria-label={label} title={hint ?? (iconOnly && !phone ? label : undefined)} aria-pressed={pressed}
        onClick={onClick} disabled={disabled || busy} data-testid={testId}>{body}</button>;
}

/**
 * Действия страницы: на большом экране — ряд кнопок, на телефоне — равные
 * клетки со словом под значком.
 *
 * Прежний ряд на телефоне переносился как придётся: у карточки магазина пять
 * кнопок занимали три строки разной ширины, у прихода — четыре, и до самого
 * документа надо было листать.
 */
export function ActionBar({ actions, children }: {
  actions: Array<PageAction | false | null | undefined>;
  /** Кнопки со своим окном — стоят перед остальными. */
  children?: ReactNode;
}) {
  const list = actions.filter((a): a is PageAction => !!a);
  if (list.length === 0 && !children) return null;
  return <div className="page-actions">{children}{list.map(a => <ActionButton key={a.label} {...a} />)}</div>;
}
