import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../api/router";
import { Session } from "@contracts/constants";
import { currentOwnerId, dropOfflineCopy, loadOfflineCopy, saveOfflineCopy } from "./offline-copy";

/**
 * Кто входил на этом устройстве последним — пока сервер не сказал, кто вошёл.
 *
 * Любую неудачу auth.me сайт принимал за «не вошли» и показывал форму входа:
 * агенту в подсобке без сигнала, директору — на секунду, пока база
 * перезапускается (сервер нарочно отвечает 503, а не 401: сессия цела).
 * Пароль без связи не примут, а каталог, магазины и неотправленные заказы
 * лежат тут же, на устройстве. Телефонная программа это различала всегда.
 *
 * Прав запись не даёт и ничего не удостоверяет: каждый запрос проверяет
 * сервер. Стирается отказом сервера, выходом и входом другого человека
 * (offline-copy), а старше срока сессии не читается вовсе.
 */
export type Me = inferRouterOutputs<AppRouter>["auth"]["me"];

/** Поля перечислены руками: ни токена уведомлений, ни снимка, ни чата бота на устройстве нет. */
const KEPT = ["id", "tenantId", "name", "email", "phone", "role", "totpEnabledAt", "can", "demo"] as const satisfies readonly (keyof Me)[];
export type Person = Pick<Me, (typeof KEPT)[number]>;

export function rememberPerson(me: Me): void {
  saveOfflineCopy("person", me.id, Object.fromEntries(KEPT.map(k => [k, me[k]])));
}

// Один и тот же объект на каждое чтение: на нём стоят зависимости эффектов.
let last: { owner: number; savedAt: string; person: Person } | null = null;

export function rememberedPerson(): Person | null {
  const owner = currentOwnerId();
  const copy = owner == null ? null : loadOfflineCopy<Person>("person", owner);
  if (owner == null || !copy || copy.data.id !== owner || !copy.data.role) return null;
  if (Date.now() - Date.parse(copy.savedAt) > Session.maxAgeMs) return null;
  if (last?.owner !== owner || last.savedAt !== copy.savedAt) {
    const { totpEnabledAt } = copy.data;
    last = { owner, savedAt: copy.savedAt, person: { ...copy.data, totpEnabledAt: totpEnabledAt && new Date(totpEnabledAt) } };
  }
  return last.person;
}

export function forgetPerson(): void {
  const owner = currentOwnerId();
  if (owner != null) dropOfflineCopy("person", owner);
}

/**
 * Сервер ответил по существу: «не вошли», «организация закрыта». Обрыв,
 * «база занята», «подождите минуту» и страница прокси вместо ответа — нет.
 */
export function refusedToLetIn(error: unknown): boolean {
  const status = (error as { data?: { httpStatus?: number } | null } | null)?.data?.httpStatus ?? 0;
  return status >= 400 && status < 500 && ![408, 429, 499].includes(status);
}

/*
  Молчит ли сервер — одно на всю вкладку. Каждый экран решал бы по-своему, а
  повторный вопрос (у запроса без данных он сбрасывает ошибку) на каждом круге
  менял бы программу на колёсико и обратно, вместе с недописанным заказом.
*/

/** Сколько ждём ответа, прежде чем открыться по памяти: при слабом сигнале запрос висит минутами. */
export const PATIENCE_MS = 4_000;
/** Как часто спрашиваем снова, открывшись по памяти. */
export const ASK_AGAIN_MS = 15_000;

let silent = false;
let patience: ReturnType<typeof setTimeout> | undefined;
const watchers = new Set<() => void>();

function setSilent(now: boolean): void {
  clearTimeout(patience);
  patience = undefined;
  if (silent === now) return;
  silent = now;
  watchers.forEach(w => w());
}

export const isServerSilent = (): boolean => silent;
export function onServerSilence(watch: () => void): () => void {
  watchers.add(watch);
  return () => { watchers.delete(watch); };
}

/** Что слышно от сервера — рассказывает useAuth. */
export function hearServer(heard: "answered" | "asking" | "nothing"): void {
  if (heard === "answered") setSilent(false);
  else if (heard === "nothing") setSilent(true);
  else if (!silent) patience ??= setTimeout(() => setSilent(true), PATIENCE_MS);
}
