import { trpc } from "@/providers/trpc";
import { forgetBrand } from "@/lib/remembered-brand";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { logoutTarget } from "@/lib/demo-exit";
import { useNavigate } from "react-router";
import { LOGIN_PATH } from "@/const";
import { setSentryUser } from "@/sentry";
import { clearOfflineCopies, setSessionOwner } from "@/lib/offline-copy";
import { forgetPerson, hearServer, isServerSilent, onServerSilence, refusedToLetIn, rememberedPerson, rememberPerson, type Person } from "@/lib/last-person";

declare global {
  interface Window { __LOGGING_OUT?: boolean }
}

/**
 * Признак «в этом браузере кто-то входил».
 *
 * Сессия живёт в httpOnly-куке, поэтому до ответа `auth.me` фронтенд не знает
 * даже, стоит ли ждать пользователя. Корню сайта это важно: посетитель
 * warehouse-pro.uz должен увидеть лендинг сразу, а не спиннер на весь
 * round-trip до API, — и при этом залогиненный не должен ловить вспышку
 * лендинга перед своим разделом.
 *
 * Флаг ничего не удостоверяет и ничего не открывает: он только подсказывает,
 * что рисовать в первые 200 мс. Любая настоящая проверка по-прежнему на
 * сервере.
 */
const SESSION_HINT = "wp.hadSession";

export function hadSession(): boolean {
  try {
    return localStorage.getItem(SESSION_HINT) === "1";
  } catch {
    return false;
  }
}

function setSessionHint(v: boolean) {
  try {
    if (v) localStorage.setItem(SESSION_HINT, "1");
    else localStorage.removeItem(SESSION_HINT);
  } catch {
    /* приватный режим — подсказки просто не будет */
  }
}

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false, redirectPath = LOGIN_PATH } =
    options ?? {};

  const navigate = useNavigate();

  const {
    data,
    isLoading: asking,
    error,
    refetch,
  } = trpc.auth.me.useQuery(undefined, {
    staleTime: 1000 * 60 * 5,
    retry: false,
  });

  /*
    Нет ответа — это не «не вошли». Отказ сервера уводит на форму входа, а
    обрыв, 503 и тишина дольше PATIENCE_MS открывают программу тому, кто
    входил здесь последним (lib/last-person), пока сервер не ответит.
  */
  const refused = refusedToLetIn(error);
  const answered = data !== undefined || refused;
  const quiet = useSyncExternalStore(onServerSilence, isServerSilent, isServerSilent);
  const silent = !answered && (quiet || !asking);
  useEffect(() => { hearServer(answered ? "answered" : asking ? "asking" : "nothing"); }, [answered, asking]);

  const user: Person | null = data ?? (silent ? rememberedPerson() : null);
  const isLoading = asking && !user;

  // Кто наткнулся на ошибку — через setSentryUser, а не тут же руками.
  // Здесь стояла почта пользователя, при том что рядом в sentry.ts объявлено
  // sendDefaultPii: false. Одно противоречило другому, и почта уезжала
  // третьей стороне вопреки заявленному. Идентификатора и организации
  // достаточно: человека по ним находят в своей же базе.
  useEffect(() => {
    if (user) {
      setSentryUser({ id: user.id, tenantId: user.tenantId, role: user.role });
      setSessionHint(true);
      // Кто сейчас за устройством — нужно копиям справочников: они хранятся по
      // владельцу, а сами из useAuth читать его не могут (это утянуло бы
      // роутер и запрос auth.me в обычные компоненты вроде каталога).
      setSessionOwner(user.id);
    } else if (refused) {
      setSentryUser(null);
      setSessionHint(false);
      forgetPerson();
    }
  }, [user, refused]);

  // Запоминаем только сказанное сервером, а не своё же воспоминание.
  useEffect(() => { if (data) rememberPerson(data); }, [data]);

  // Демо ли сессия — читается в выходе уже после ответа сервера, когда
  // пользователь в кэше мог смениться; logout стабилен и замыкать user не может.
  const demoRef = useRef(false);
  useEffect(() => {
    demoRef.current = !!user?.demo;
  }, [user]);

  const logout = useCallback(async () => {
    // Прямой POST на простой эндпоинт (без tRPC, без React state)
    try {
      // Вывеска не должна пережить смену пользователя: на общем
      // устройстве следующий увидел бы чужой логотип и чужое название.
      forgetBrand();
      await fetch("/api/logout", { method: "POST", credentials: "include" });
    } catch {
      // Ошибка сервера — всё равно редиректим на /login
    }
    setSessionHint(false);
    setSessionOwner(null);
    /*
      Справочники, отложенные на устройство, уходят вместе с сессией: на складе
      телефон и компьютер бывают общими.

      Именно в выходе, а не в эффекте выше. В эффекте это стирало бы копии
      всякий раз, когда пользователь оказался пуст, — а пуст он и при обрыве
      связи, то есть ровно тогда, когда копии единственное, что осталось.
    */
    clearOfflineCopies();
    // Жёсткий редирект — полная перезагрузка страницы. Из демо жюри — обратно
    // на /demo к выбору роли, остальных — на /login.
    window.location.replace(logoutTarget(demoRef.current ? { demo: true } : null));
  }, []);

  // Редирект на логин если сессия истекла (НО НЕ при logout и НЕ если уже на /login)
  useEffect(() => {
    if (redirectOnUnauthenticated && !isLoading && !user && !window.__LOGGING_OUT) {
      const currentPath = window.location.pathname;
      if (currentPath !== "/login" && currentPath !== redirectPath) {
        navigate(redirectPath, { replace: true });
      }
    }
  }, [redirectOnUnauthenticated, isLoading, user, navigate, redirectPath]);

  return useMemo(
    () => ({
      user,
      isAuthenticated: !!user,
      isLoading,
      /** Сервер не говорит, кто вошёл: открыты по памяти устройства — или открыться некому. */
      silent,
      error,
      logout,
      refresh:         refetch,
    }),
    [user, isLoading, silent, error, logout, refetch],
  );
}
