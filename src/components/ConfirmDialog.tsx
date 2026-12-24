import { memo, useEffect, useId, useRef, useState } from "react";
import { useOverlay } from "@/lib/overlay";
import { createPortal } from "react-dom";
import { AlertTriangle, CircleHelp } from "lucide-react";
import { useTranslate } from "@/i18n";
import { KpiIcon } from "@/components/KpiIcon";

interface Props {
  title:       string;
  message:     string;
  confirmText?: string;
  danger?:     boolean;
  onConfirm:   () => void;
  onCancel:    () => void;
}

/**
 * Вопрос перед действием. На большом экране — карточка посередине, на телефоне —
 * лист снизу, как у остальных окон: кнопки там, где палец.
 */
export const ConfirmDialog = memo(function ConfirmDialog({ title, message, confirmText, danger = false, onConfirm, onCancel }: Props) {
  const t = useTranslate();
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // Замок прокрутки, Escape → отмена, снятие залипшего pointer-events с body —
  // общее поведение окон (src/lib/overlay.ts).
  useOverlay({ open: true, onClose: onCancel });
  // Фокус — на саму карточку, а не на кнопку: зажатый Enter, которым открыли
  // вопрос, не должен тут же на него ответить.
  useEffect(() => { panelRef.current?.focus(); }, []);

  const content = (
    // Явный pointer-events: auto перекрывает none, унаследованный от body: диалог
    // остаётся кликабельным, что бы ни оставил после себя Radix.
    <div className="ask" style={{ zIndex: 99999, pointerEvents: "auto" }}>
      <div className="ask-shade" onClick={onCancel} />
      <div ref={panelRef} className="ask-card" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-m`} tabIndex={-1}>
        <div className="ask-text">
          <KpiIcon icon={danger ? AlertTriangle : CircleHelp} color={danger ? "red" : "amber"} size={44} iconSize={21} />
          <div>
            <h2 id={`${id}-t`}>{title}</h2>
            <p id={`${id}-m`}>{message}</p>
          </div>
        </div>
        <div className="ask-foot">
          <button type="button" className="neo-btn" onClick={onCancel}>{t("Отмена", "Bekor qilish")}</button>
          <button onClick={onConfirm} type="button" className="neo-btn-primary"
            style={{
              // Цвет текста берётся из палитры, а не зашивается белым: в тёмной
              // теме заливка золотая, и белым по ней 2.42:1 при норме 4.5. Для
              // опасного действия — притемнённый красный: на нём белый читается.
              background: danger ? "var(--color-danger-strong)" : "var(--color-primary)",
              color: danger ? "#fff" : "var(--color-on-primary)",
            }}>
            {confirmText ?? t("Подтвердить", "Tasdiqlash")}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
});

// Hook for easy use
// eslint-disable-next-line react-refresh/only-export-components
export function useConfirm() {
  const [state, setState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmText?: string;
    danger?: boolean;
    resolve?: (confirmed: boolean) => void;
  }>({ open: false, title: "", message: "" });

  const confirm = (opts: { title: string; message: string; confirmText?: string; danger?: boolean }) =>
    new Promise<boolean>(resolve => {
      setState({ open: true, ...opts, resolve });
    });

  const dialog = state.open ? (
    <ConfirmDialog
      title={state.title}
      message={state.message}
      confirmText={state.confirmText}
      danger={state.danger}
      onConfirm={() => { state.resolve?.(true);  setState(s => ({ ...s, open: false })); }}
      onCancel={() =>  { state.resolve?.(false); setState(s => ({ ...s, open: false })); }}
    />
  ) : null;

  return { confirm, dialog };
}
