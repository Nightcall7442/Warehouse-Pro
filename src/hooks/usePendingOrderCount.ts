import { useEffect, useState } from "react";
import { getPendingOrders, onQueueChange } from "@/pages/OfflineOrders.helpers";
import { useAuth } from "@/hooks/useAuth";

/**
 * Сколько заказов ждёт отправки на этом устройстве.
 *
 * О переменах очередь сообщает сама, а раз в пять секунд перечитывается ради
 * соседней вкладки: её отправку отсюда не слышно. Экран «Заказы» читал её один
 * раз при открытии: связь возвращалась, заказ уходил, а плашка «1 заказ не
 * отправлен» оставалась.
 */
export function usePendingOrderCount(): number {
  const { user } = useAuth();
  const [count, setCount] = useState(0);
  const userId = user?.id;

  useEffect(() => {
    // Без пользователя очередь не читается вовсе: записи помечены владельцем.
    if (!userId) return;
    let alive = true;
    const load = () => { getPendingOrders(userId).then(list => { if (alive) setCount(list.length); }).catch(() => {}); };
    load();
    const timer = setInterval(load, 5000);
    const off = onQueueChange(load);
    return () => { alive = false; clearInterval(timer); off(); };
  }, [userId]);

  // Пока пользователь не определён, показывать нечего: чужую очередь мы не читаем, а своя ещё не загружена.
  return userId ? count : 0;
}
