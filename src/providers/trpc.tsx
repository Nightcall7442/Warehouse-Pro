import { QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { trpc, trpcClient, queryClient } from "./trpc.client";
import { useAuth } from "@/hooks/useAuth";
import { connectLiveEvents, onLiveEvent, refreshFor } from "@/lib/live-events";
import { ASK_AGAIN_MS } from "@/lib/last-person";

// eslint-disable-next-line react-refresh/only-export-components
export { trpc, queryClient };

/*
  Единственный поток /api/events на вкладку (см. lib/live-events).

  Слушается "message", а вид события читается из поля type: сервер не пишет
  строку `event:`, и подписка по имени не срабатывала НИ РАЗУ — списки
  заказов и склада не обновлялись сами, и это списывали на «надо обновить
  страницу». Колокольчик (useNotifications) больше свой поток не открывает —
  он подписан на этот.
*/
function SSEListener() {
  const { user } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    if (!userId) return;
    const off = onLiveEvent(e => refreshFor(queryClient, e));
    const close = connectLiveEvents(since => trpcClient.sse.recentEvents.query({ since }));
    return () => { off(); close(); };
  }, [userId]);

  return null;
}

/*
  Открылись без ответа сервера — спрашиваем снова, пока он не ответит. Один раз
  на вкладку: useAuth зовут десятки компонентов, и каждый спрашивал бы сам.

  Ответил — перечитываем и экраны, оставшиеся без данных. Сами они спрашивают
  снова только по сигналу браузера «связь есть», а его не бывает, когда молчал
  сервер или Wi-Fi был без интернета: пришлось бы жать «Повторить» на каждом.
*/
function AskWhoAgain() {
  const { user, silent, refresh } = useAuth();
  const wasSilent = useRef(false);

  useEffect(() => {
    if (!silent) {
      if (wasSilent.current && user) void queryClient.refetchQueries({ type: "active", predicate: q => q.state.data === undefined });
      wasSilent.current = false;
      return;
    }
    wasSilent.current = true;
    const ask = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(ask, ASK_AGAIN_MS);
    document.addEventListener("visibilitychange", ask);
    window.addEventListener("online", ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
      window.removeEventListener("online", ask);
    };
  }, [user, silent, refresh]);

  return null;
}

export function TRPCProvider({ children }: { children: ReactNode }) {
  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <SSEListener />
        <AskWhoAgain />
        {children}
      </QueryClientProvider>
    </trpc.Provider>
  );
}
