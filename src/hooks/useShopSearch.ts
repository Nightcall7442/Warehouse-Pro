import { useMemo } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { finder } from "@contracts/search-text";
import type { AppRouter } from "../../api/router";
import { trpc } from "@/providers/trpc";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { currentOwnerId, loadOfflineCopy } from "@/lib/offline-copy";

type ShopRow = inferRouterOutputs<AppRouter>["agent"]["availableShops"][number];
/** Выбранный магазин: его может не быть в текущем ответе, но показать его надо. */
export type PickedShop = Pick<ShopRow, "id" | "name"> & Partial<ShopRow>;

/** Сколько магазинов приходит на один запрос пикера: дальше человек уточняет поиск. */
export const SHOP_PICK_LIMIT = 30;

/**
 * Магазины для выбора — поиском на сервере, а не фильтром по загруженному.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Окно быстрого заказа, первый шаг мастера, фильтр отчётов и расписание
 * визитов грузили N самых НОВЫХ магазинов (200–500) и искали в них у себя. У
 * организации с тремя с половиной тысячами точек старые — то есть основные —
 * клиенты не находились никак, а поиск по телефону не работал вовсе, хотя
 * сервер по телефону ищет.
 *
 * ── Что теперь ──────────────────────────────────────────────────────────────
 *
 * Строка поиска уходит на сервер (agent.availableShops: название, владелец,
 * телефон, район, город), с задержкой набора, окном в SHOP_PICK_LIMIT строк.
 * Этот маршрут открыт всем, кто оформляет заказ (руководитель, оператор,
 * супервайзер, агент, мерчендайзер), и отдаёт ровно то, что раньше видел
 * каждый из них: действующие магазины своей организации.
 *
 * `pinned` — выбранный магазин: если нового ответа на него нет, он всё равно
 * стоит первым, иначе выбор пропадал бы с экрана при следующей букве.
 *
 * ── Без связи ───────────────────────────────────────────────────────────────
 *
 * Сервер не ответил — ищем в копии «Магазинов» на устройстве (lib/offline-copy):
 * она есть у агента, который открывал их при связи. Шаг «Магазин» писал без связи
 * «Магазины не найдены, попробуйте другой поиск», и заказ, ради которого и сделан
 * офлайн-режим, было не начать. Копии нет — `failed`: это сбой, а не пустой список.
 */
export function useShopSearch(search: string, opts: { enabled?: boolean; limit?: number; pinned?: PickedShop | null } = {}) {
  const limit = opts.limit ?? SHOP_PICK_LIMIT;
  const term = useDebouncedValue(search.trim());
  const q = trpc.agent.availableShops.useQuery(
    { search: term || undefined, limit },
    { enabled: opts.enabled ?? true, placeholderData: keepPreviousData },
  );
  const silent = q.isError && q.data === undefined;
  const kept = useMemo(() => {
    const owner = silent ? currentOwnerId() : null;
    return owner == null ? undefined : loadOfflineCopy<PickedShop[]>("shops", owner)?.data;
  }, [silent]);
  const nearby = useMemo(() => {
    if (!kept) return undefined;
    const hit = finder(term);
    return kept
      .filter(s => hit(s.name, s.ownerName, s.district, s.city) || hit.phone(s.phone))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "ru"))
      .slice(0, limit);
  }, [kept, term, limit]);

  const pinned = opts.pinned;
  const answer = q.data ?? nearby;
  const shops = useMemo<PickedShop[]>(() => {
    const found = answer ?? [];
    return pinned && !found.some(s => s.id === pinned.id) ? [pinned, ...found] : found;
  }, [answer, pinned]);
  return {
    shops,
    isLoading: q.isLoading,
    /** Ответ упёрся в окно: есть ещё, надо уточнить поиск. */
    more: (answer?.length ?? 0) >= limit,
    /** Список с устройства: связи нет, долги и сами магазины могли измениться. */
    fromCopy: silent && !!kept,
    /** Не загрузилось, и на устройстве списка нет. */
    failed: silent && !kept,
    retry: q.refetch,
  };
}
