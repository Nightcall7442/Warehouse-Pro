import type { ReactNode } from "react";
import { Loader2, type LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";

/*
  Кирпичи блоков профиля (ProfileSettings, TotpBlock): карточка блока, его
  сообщение об успехе или ошибке и кнопка действия. Одни на все блоки —
  иначе каждый снова нарисовал бы их по-своему.
*/

export type T = (ru: string, uz: string) => string;
export type Msg = { kind: "ok" | "error"; text: string } | null;

/** Карточка блока: значок, заголовок, справа — состояние (если есть). */
export function Block({ id, icon, color, title, aside, children }: {
  id: string; icon: LucideIcon; color: KpiColor; title: string; aside?: ReactNode; children: ReactNode;
}) {
  return (
    <section id={`profile-${id}`} data-testid={`profile-block-${id}`} aria-labelledby={`profile-${id}-title`} className="section-card set-block">
      <header className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={icon} color={color} size={38} iconSize={18} />
          <h3 id={`profile-${id}-title`}>{title}</h3>
        </div>
        {aside}
      </header>
      <div className="section-card-body">{children}</div>
    </section>
  );
}

/** Сообщение блока об успехе или ошибке — под его кнопкой, а не всплывашкой. */
export function Note({ msg, testId }: { msg: Msg; testId?: string }) {
  if (!msg) return null;
  const ok = msg.kind === "ok";
  return <p role={ok ? "status" : "alert"} data-testid={testId} className="notice" data-tone={ok ? "success" : "danger"}>{msg.text}</p>;
}

/** Кнопка действия блока: не ниже 44 точек — в неё попадают пальцем. */
export function ActionButton({ children, onClick, disabled, pending, primary = true, testId, full }: {
  children: ReactNode; onClick: () => void; disabled?: boolean; pending?: boolean; primary?: boolean; testId?: string; full?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || pending} data-testid={testId} data-full={full || undefined}
      className={`${primary ? "neo-btn-primary" : "neo-btn"} set-btn`}>
      {pending && <Loader2 size={16} className="animate-spin" />}
      {children}
    </button>
  );
}
