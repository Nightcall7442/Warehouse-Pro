import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslate } from "@/i18n";

/** Листание списка: сколько всего, где стоим, назад и далее. Всё на одной странице — ничего не рисуется. */
export function Pager({ page, pageSize, total, onPage, testId }: {
  page: number; pageSize: number; total: number; onPage: (page: number) => void; testId?: string;
}) {
  const t = useTranslate();
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  return (
    <nav className="pager" aria-label={t("Страницы списка", "Ro'yxat sahifalari")} data-testid={testId}>
      <span className="pager-total">{total.toLocaleString("ru-RU")} {t("всего", "jami")}</span>
      <button type="button" className="tool-btn" onClick={() => onPage(Math.max(1, page - 1))} disabled={page <= 1} aria-label={t("Назад", "Orqaga")}><ChevronLeft size={18} /></button>
      <span className="pager-now">{page} / {pages}</span>
      <button type="button" className="tool-btn" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label={t("Далее", "Keyingi")}><ChevronRight size={18} /></button>
    </nav>
  );
}
