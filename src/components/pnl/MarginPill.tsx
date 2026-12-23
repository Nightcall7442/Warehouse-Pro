import { marginTone } from "./styles";

/** Маржа на подложке своего цвета: пороги — в marginTone, одни на всю страницу. */
export function MarginPill({ pct }: { pct: number }) {
  return <span className="pnl-margin" style={marginTone(pct)}>{pct.toFixed(0)}%</span>;
}
