import type { ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { useTranslate } from "@/i18n";

/**
 * Низ окна: «Отмена» слева, главное действие справа — под большим пальцем.
 *
 * Каждое окно собирало эту пару само, и порядок гулял: в платеже главная кнопка
 * стояла первой, в сбросе пароля — второй. Рука запоминает место, а не надпись,
 * поэтому место теперь одно на все окна.
 */
export function ModalFoot({ onCancel, cancelLabel, icon: Icon, label, onSubmit, disabled, busy, danger, note, testId }: {
  onCancel: () => void;
  cancelLabel?: string;
  icon?: LucideIcon;
  label: ReactNode;
  onSubmit: () => void;
  disabled?: boolean;
  /** Запрос уже ушёл: кнопка крутит кружок и не нажимается второй раз. */
  busy?: boolean;
  danger?: boolean;
  /** Строка над кнопками: недостача, сколько уйдёт в долг. */
  note?: ReactNode;
  testId?: string;
}) {
  const t = useTranslate();
  return (
    <>
      {note && <div className="modal-foot-note">{note}</div>}
      <button type="button" className="neo-btn" onClick={onCancel}>{cancelLabel ?? t("Отмена", "Bekor qilish")}</button>
      <button type="button" className="neo-btn-primary" data-tone={danger ? "danger" : undefined} onClick={onSubmit} disabled={disabled || busy} data-testid={testId}>
        {busy ? <Loader2 size={17} className="animate-spin" /> : Icon && <Icon size={17} />}
        <span>{label}</span>
      </button>
    </>
  );
}
