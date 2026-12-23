import { Link } from "react-router";
import { Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";

export interface PageAction {
  icon: LucideIcon; label: string;
  /** Слово под значком на телефоне, когда полное не помещается: «Возврат» вместо «Оформить возврат». */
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

/**
 * Действия страницы: на большом экране — ряд кнопок, на телефоне — равные
 * клетки со словом под значком.
 *
 * Прежний ряд на телефоне переносился как придётся: у карточки магазина пять
 * кнопок занимали три строки разной ширины, у прихода — четыре, и до самого
 * документа надо было листать.
 */
export function ActionBar({ actions }: { actions: Array<PageAction | false | null | undefined> }) {
  const phone = useIsMobile();
  const list = actions.filter((a): a is PageAction => !!a);
  if (list.length === 0) return null;
  return (
    <div className="page-actions" data-many={list.length > 5 || undefined}>
      {list.map(a => {
        const Icon = a.busy ? Loader2 : a.icon;
        const cls = `${a.primary ? "neo-btn-primary" : "neo-btn"} page-action tap`;
        const body = <><Icon size={phone ? 19 : 15} className={a.busy ? "animate-spin" : undefined} />{(phone || !a.iconOnly) && <span>{phone ? a.short ?? a.label : a.label}</span>}</>;
        return a.to
          ? <Link key={a.label} to={a.to} className={cls} aria-label={a.label} data-testid={a.testId}>{body}</Link>
          : <button key={a.label} type="button" className={cls} data-tone={a.danger ? "danger" : undefined} aria-label={a.label} title={a.hint ?? (a.iconOnly && !phone ? a.label : undefined)} aria-pressed={a.pressed}
              onClick={a.onClick} disabled={a.disabled || a.busy} data-testid={a.testId}>{body}</button>;
      })}
    </div>
  );
}
