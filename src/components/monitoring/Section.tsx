import { COLORS, F } from "./theme";

interface SectionProps {
  title: string;
  icon: React.ComponentType<{ size: number }>;
  children: React.ReactNode;
  actions?: React.ReactNode;
  delay?: number;
}

export function Section({ title, icon: Icon, children, actions, delay = 0 }: SectionProps) {
  return (
    <div className="section-card" style={{ animation: `slideUp ${0.5 + delay}s ease` }}>
      <div className="section-card-head">
        <div className="card-title">
          <span className="icon-tile" style={{ width: 36, height: 36, borderRadius: 11 }}><Icon size={17} /></span>
          <h3 style={{ fontFamily: F.display, fontSize: "15px", fontWeight: 700, letterSpacing: "-0.01em", color: COLORS.textPrimary }}>{title}</h3>
        </div>
        {actions}
      </div>
      <div className="section-card-body">{children}</div>
    </div>
  );
}
