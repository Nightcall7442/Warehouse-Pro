import { useEffect, useState } from "react";
import { getPendingOrders } from "@/pages/OfflineOrders.helpers";
import { useAuth } from "@/hooks/useAuth";

/**
 * Сколько заказов ждёт отправки на этом устройстве.
 *
 * Очередь лежит в браузере и о переменах не сообщает — перечитывается раз в
 * пять секунд. Экран «Заказы» читал её один раз при открытии: связь
 * возвращалась, заказ уходил, а плашка «1 заказ не отправлен» оставалась.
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
    return () => { alive = false; clearInterval(timer); };
  }, [userId]);

  // Пока пользователь не определён, показывать нечего: чужую очередь мы не читаем, а своя ещё не загружена.
  return userId ? count : 0;
}
