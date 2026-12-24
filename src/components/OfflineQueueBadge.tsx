import { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { useLang } from "@/i18n";
import { WifiOff, RefreshCw } from "lucide-react";
import { usePendingOrderCount } from "@/hooks/usePendingOrderCount";

export function OfflineQueueBadge() {
  const shown = usePendingOrderCount();
  const [online, setOnline] = useState(navigator.onLine);
  const navigate = useNavigate();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  // Listen for online/offline
  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  if (shown === 0 && online) return null;

  /*
    В шапке телефона — значок и число: словами «ожидает»/«офлайн» мельчайшим
    шрифтом они отнимали место у названия раздела. Слова — для диктора и подсказкой.
  */
  const words = [
    !online && t("Нет связи", "Aloqa yo'q"),
    shown > 0 && t(`Ждут отправки: ${shown}`, `Yuborilishini kutmoqda: ${shown}`),
  ].filter(Boolean).join(". ");
  return (
    <button type="button" className="queue-pill" data-tone={online ? "warning" : "danger"} data-testid="offline-badge"
      aria-label={words} title={words} onClick={() => navigate("/offline-orders")}>
      {online ? <RefreshCw size={16} /> : <WifiOff size={16} />}
      {shown > 0 && <b>{shown > 99 ? "99+" : shown}</b>}
    </button>
  );
}
