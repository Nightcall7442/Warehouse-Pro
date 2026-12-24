import { marginTone } from "./styles";
import { formatPct } from "@/lib/format";

/** Маржа на подложке своего цвета: пороги — в marginTone, одни на всю страницу. */
export function MarginPill({ pct }: { pct: number }) {
  return <span className="pnl-margin" style={marginTone(pct)}>{formatPct(pct, { digits: 0 })}</span>;
}
