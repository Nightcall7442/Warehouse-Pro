import { CheckCircle2, AlertTriangle } from "lucide-react";
import { COLORS, F } from "./theme";
import { Badge } from "./Badge";
import { bizTimeText } from "@/lib/business-time";

interface ServerData {
  status?: string;
}

interface DatabaseData {
  connected?: boolean;
}

interface SystemStatusBannerProps {
  server: ServerData;
  database: DatabaseData;
  timestamp?: string | number;
}

export function SystemStatusBanner({ server, database, timestamp }: SystemStatusBannerProps) {
  const serverOk = server.status === "ok";
  const dbOk = database.connected;

  const ok = serverOk && dbOk;
  return (
    <div className="stat" style={{ flexDirection: "row", alignItems: "center", gap: 14, "--tile": ok ? "var(--color-success)" : "var(--color-warning)" } as React.CSSProperties}>
      <span className="icon-tile" style={{ "--tile": ok ? "var(--color-success-text)" : "var(--color-warning-text)", width: 44, height: 44 } as React.CSSProperties}>
        {ok ? <CheckCircle2 size={22} /> : <AlertTriangle size={22} />}
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="flex items-baseline justify-between gap-3">
          <span style={{ fontFamily: F.display, fontSize: "15px", fontWeight: 700, color: COLORS.textPrimary }}>{ok ? "Все системы в норме" : "Обнаружены проблемы"}</span>
          <span style={{ fontSize: "12px", color: COLORS.textTertiary, fontFamily: F.body, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{timestamp && bizTimeText(timestamp, "ru")}</span>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "8px" }}>
          <Badge status={server.status ?? "ok"} label={serverOk ? "Сервер работает" : `Сервер: ${server.status ?? "нет ответа"}`} />
          <Badge status={dbOk ? "connected" : "disconnected"} label={dbOk ? "База отвечает" : "База не отвечает"} />
        </div>
      </div>
    </div>
  );
}
