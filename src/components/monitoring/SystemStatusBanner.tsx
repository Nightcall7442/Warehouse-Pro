import { CheckCircle2, AlertTriangle } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { bizTimeText } from "@/lib/business-time";
import { Badge } from "./Badge";

/** Первый ответ страницы — всё ли в порядке, и если нет, то кто молчит: сервер или база. */
export function SystemStatusBanner({ server, database, timestamp }: {
  server: { status?: string }; database: { connected?: boolean }; timestamp?: string | number;
}) {
  const serverOk = server.status === "ok";
  const dbOk = database.connected;
  const ok = serverOk && dbOk;
  return (
    <section className="section-card mon-state">
      <KpiIcon icon={ok ? CheckCircle2 : AlertTriangle} color={ok ? "green" : "orange"} size={44} iconSize={22} />
      <div>
        <p><b>{ok ? "Все системы в норме" : "Обнаружены проблемы"}</b>{timestamp && <time>{bizTimeText(timestamp, "ru")}</time>}</p>
        <p>
          <Badge status={server.status ?? "error"} label={serverOk ? "Сервер работает" : `Сервер: ${server.status ?? "нет ответа"}`} />
          <Badge status={dbOk ? "connected" : "disconnected"} label={dbOk ? "База отвечает" : "База не отвечает"} />
        </p>
      </div>
    </section>
  );
}
