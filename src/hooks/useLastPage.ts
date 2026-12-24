import { useEffect } from "react";

/**
 * Страницы, на которой стоим, больше нет: её последние строки удалили или
 * разобрали пачкой. Показываем ту, что стала последней.
 *
 * Стояло «Ничего нет» — и без кнопок листания: они прячутся, когда всё
 * помещается на одной странице, а стоим мы на второй.
 */
export function useLastPage(page: number, pageSize: number, /** undefined — ответа на этот отбор ещё нет. */ total: number | undefined, setPage: (page: number) => void) {
  const last = total === undefined ? undefined : Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => { if (last !== undefined && page > last) setPage(last); }, [last, page, setPage]);
}
