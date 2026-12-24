import React from "react";
import type { LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { AppModal } from "@/components/ui/AppModal";

/*
  Секция, поле и кнопки суперадминки — на общих классах продукта (.neo-card,
  .neo-input, .neo-btn, .neo-btn-primary), а не на своих рамках в одну точку:
  обводка вокруг кнопок и полей читалась как чужой продукт («дёшево»).
  Цели касания — 44 точки.
*/
export function Section({ title, icon, color = "amber", children }: {
  title: string; icon: LucideIcon; color?: KpiColor; children: React.ReactNode;
}) {
  return (
    <section className="section-card console-form">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={icon} color={color} size={38} iconSize={18} /><h2>{title}</h2></div>
      </div>
      <div className="section-card-body">{children}</div>
    </section>
  );
}

/**
 * Окно суперадмина — общий шелл приложения, а не свой.
 *
 * Здесь стояла голая подложка с панелью: ни Escape, ни возврата фокуса, ни
 * замка прокрутки, ни поправки на клавиатуру. Заголовок каждое окно рисовало
 * само, и два окна выглядели по-разному. AppModal всё это уже умеет.
 */
export function Modal({ onClose, title, subtitle, footer, maxWidth = 480, children }: {
  onClose: () => void;
  title: string;
  subtitle?: string;
  footer?: React.ReactNode;
  maxWidth?: number;
  children: React.ReactNode;
}) {
  return (
    <AppModal open onClose={onClose} title={title} subtitle={subtitle} footer={footer} maxWidth={maxWidth}>
      {children}
    </AppModal>
  );
}

// ── Input ───────────────────────────────────────────────────────────────────
export function Input({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-text-secondary)", display: "block", marginBottom: "6px" }}>{label}</label>
      <input {...props} className="neo-input w-full" style={{ minHeight: 44, fontSize: 14, ...props.style }} />
    </div>
  );
}

export function BtnPrimary({ children, disabled, onClick, style: s }: {
  children: React.ReactNode; disabled?: boolean; onClick?: () => void; style?: React.CSSProperties;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="neo-btn-primary" style={{ minHeight: 44, ...s }}>
      {children}
    </button>
  );
}

export function BtnSecondary({ children, disabled, onClick, style: s }: {
  children: React.ReactNode; disabled?: boolean; onClick?: () => void; style?: React.CSSProperties;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="neo-btn" style={{ minHeight: 44, ...s }}>
      {children}
    </button>
  );
}
