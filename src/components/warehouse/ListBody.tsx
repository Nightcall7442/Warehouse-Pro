import type { ReactNode } from "react";
import { SectionNotice } from "@/components/SectionNotice";

export type ListQuery = { isLoadingError: boolean; isLoading: boolean; refetch: () => unknown };

/**
 * Одно и то же у разделов склада: не загрузилось, грузится, пусто — и сам список.
 *
 * «Дозаказ» и «Мёртвый сток» этого не различали: пока ответ шёл и когда он не
 * пришёл вовсе, на экране стояло «Все товары в наличии».
 */
export function ListBody({ q, empty, fail, none, children }: {
  q: ListQuery; empty: boolean; fail: string; none: string; children: ReactNode;
}) {
  if (q.isLoadingError) return <SectionNotice kind="error" message={fail} onRetry={() => { void q.refetch(); }} />;
  if (q.isLoading) return <div className="rows-wait" aria-busy><i /><i /><i /></div>;
  if (empty) return <SectionNotice kind="empty" message={none} />;
  return <>{children}</>;
}
