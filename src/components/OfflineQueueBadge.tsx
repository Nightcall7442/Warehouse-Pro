import { useState, useEffect } from "react";
import { useNavigate } from "react-router";
import { useLang } from "@/i18n";
import { WifiOff, RefreshCw } from "lucide-react";
import { getPendingOrders } from "@/pages/OfflineOrders.helpers";
import { useAuth } from "@/hooks/useAuth";

export function OfflineQueueBadge() {
  const [count, setCount] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  const navigate = useNavigate();
  const { lang } = useLang();
  const { user } = useAuth();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  // Load pending count
  useEffect(() => {
    // Без пользователя очередь не читается вовсе: записи помечены владельцем.
    if (!user) return;
    const load = async () => {
      try {
        const orders = await getPendingOrders(user.id);
        setCount(orders.length);
      } catch { /* ignore */ }
    };
    load();
    const interval = setInterval(load, 5000); // Poll every 5s
    return () => clearInterval(interval);
  }, [user]);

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

  // Don't show if no pending orders and online
  // Пока пользователь не определён, показывать нечего: чужую очередь мы не
  // читаем, а своя ещё не загружена.
  const shown = user ? count : 0;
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
