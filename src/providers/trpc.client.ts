import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { QueryClient } from "@tanstack/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../api/router";
import { SUBSCRIPTION_REQUIRED } from "@contracts/constants";
import { uiLang } from "@/lib/ui-text";

export const trpc = createTRPCReact<AppRouter>();

// ── Client-side ZodError translator (safety net for messages that slip through server errorFormatter)
function translateClientError(msg: string): string {
  const m = msg.toLowerCase();
  if (/too_small.*string.*have >=\s*2/.test(m)) return "Поле должно содержать минимум 2 символа";
  if (/too_small.*string.*have >=\s*1/.test(m)) return "Поле не может быть пустым";
  if (/too_small.*number.*have >=\s*1/.test(m)) return "Значение должно быть не менее 1";
  if (/too_big.*string.*have <=\s*(\d+)/.test(m)) {
    const n = msg.match(/have <=\s*(\d+)/);
    return `Поле слишком длинное (максимум ${n?.[1] ?? ""} символов)`;
  }
  if (/invalid_type.*received.*undefined/.test(m)) return "Обязательное поле не заполнено";
  if (/invalid_type.*received.*number/.test(m)) return "Ожидалось числовое значение";
  if (/invalid_type.*received.*string/.test(m)) return "Ожидался текст";
  if (/too_small/.test(m)) return "Значение слишком маленькое";
  if (/too_big/.test(m)) return "Значение слишком большое";
  if (/invalid_string/.test(m)) return "Некорректное значение";
  return msg;
}

/*
  Нет связи и нет данных — спрашиваем всё равно.

  Без связи react-query запрос не отправляет, а откладывает: не «грузится» и не
  «ошибка». Экран, у которого данных ещё нет, рисовал эту пустоту новостью:
  «Долгов нет, по вашим заказам всё оплачено», «0 магазинов», «Ничего не
  нашлось» — агенту, у которого связь пропала на ходу. Теперь такой запрос
  уходит, браузер отказывает сразу, и экран говорит как есть: «не удалось
  загрузить». Данные уже на экране — обновление откладывается, как прежде:
  сорванное, оно сменило бы их ошибкой.
*/
class SiteQueryClient extends QueryClient {
  override defaultQueryOptions: QueryClient["defaultQueryOptions"] = options => {
    const ready = super.defaultQueryOptions(options);
    const known = this.getQueryCache().get(ready.queryHash)?.state.data !== undefined;
    return { ...ready, networkMode: known ? "online" : "always" };
  };
}

export const queryClient = new SiteQueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,          // Не перезапрашивать в течение 30 с — снимает основную часть повторов
      gcTime: 5 * 60_000,        // Держать кэш 5 минут после размонтирования
      // refetchOnMount оставлен по умолчанию (true) намеренно.
      //
      // Со значением false запрос, помеченный устаревшим через invalidate, при
      // следующем монтировании отдавал старые данные и НЕ обновлялся никогда.
      // Отсюда шло «добавил магазин — в новом заказе его нет, помогает только
      // Ctrl+Shift+R»: жёсткая перезагрузка выкидывала кэш целиком, а ничто
      // другое его не трогало. Касалось это не только магазинов — так вело себя
      // любое окно, открытое после изменения данных.
      //
      // Экономия при этом почти не теряется: true перезапрашивает только то,
      // что уже считается устаревшим, а staleTime в 30 секунд и так гасит
      // повторные обращения.
      // Связь вернулась — перечитываем только то, что без неё не пришло.
      refetchOnReconnect: query => query.state.data === undefined ? "always" : false,
    },
  },
  queryCache: undefined, // will be set below
});

/**
 * Отказ по подписке — увести на экран оплаты, а не показать ошибку.
 *
 * Сервер теперь закрывает работу при истёкшем тарифе, и без этого пользователь
 * видел бы просто набор непонятных ошибок на каждом экране. Проверка в
 * Layout.tsx остаётся, но она спрашивает подписку отдельным запросом и потому
 * узнаёт об истечении с задержкой; здесь же реакция идёт на сам отказ.
 *
 * Сравнение по общей строке из contracts/constants — тот же текст, который
 * сервер кладёт в ошибку, на любом из двух языков интерфейса (сервер
 * переводит отказ по заголовку x-lang).
 *
 * Переход жёсткий, через location: этот модуль живёт вне дерева React и
 * роутера у него нет. Для разовой переброски на экран оплаты полная
 * перезагрузка допустима — она к тому же сбрасывает кэш запросов, набитый
 * отказами.
 */
const BLOCKED_PATH = "/subscription-blocked";

function redirectIfSubscriptionExpired(message: string): boolean {
  if (message !== SUBSCRIPTION_REQUIRED.ru && message !== SUBSCRIPTION_REQUIRED.uz) return false;
  if (window.location.pathname === BLOCKED_PATH) return true; // уже там — не зациклиться
  window.location.assign(BLOCKED_PATH);
  return true;
}

// Глобальный обработчик ошибок API — показывает toast для всех необработанных ошибок запросов
queryClient.getQueryCache().config.onError = (error: Error) => {
  const raw = error?.message || "Ошибка загрузки данных";
  if (redirectIfSubscriptionExpired(raw)) return;
  const msg = translateClientError(raw);
  // Не дублируем если компонент уже показал свой toast через onError callback
  console.error("[Query error]", msg);
};

queryClient.getMutationCache().config.onError = (error: Error) => {
  const raw = error?.message || "Ошибка сервера";
  if (redirectIfSubscriptionExpired(raw)) return;
  const msg = translateClientError(raw);
  console.error("[Mutation error]", msg);
  // Toast показывается в конкретных useMutation({ onError }) — глобальный fallback только логирует
};

// Версия сборки — в каждом запросе: по ней сервер считает, кто на какой
// сборке (client_requests_total), и Sentry получает ту же строку.
// Язык интерфейса — тоже: на нём сервер отвечает отказом (x-lang, см.
// contracts/error-messages.ts). Берётся в момент запроса, а не при загрузке:
// язык переключают без перезагрузки.
const CLIENT_VERSION = `web/${import.meta.env.VITE_APP_VERSION || "dev"}`;
const customFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  headers.set("x-client-version", CLIENT_VERSION);
  headers.set("x-lang", uiLang());
  return globalThis.fetch(input, { ...init, credentials: "include", headers });
};

export const trpcClient = trpc.createClient({
  links: [
    splitLink({
      condition: (op) => op.type === "subscription",
      true: httpLink({ url: "/api/trpc", transformer: superjson, fetch: customFetch }),
      false: splitLink({
        condition: (op) => op.type === "mutation",
        true: httpLink({ url: "/api/trpc", transformer: superjson, fetch: customFetch }),
        false: httpBatchLink({ url: "/api/trpc", transformer: superjson, fetch: customFetch }),
      }),
    }),
  ],
});
