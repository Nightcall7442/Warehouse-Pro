import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslate } from "@/i18n";
import { PremiumSelect } from "@/components/PremiumSelect";

/** Листание списка: сколько всего, где стоим, назад и далее. Всё на одной странице — ничего не рисуется. */
export function Pager({ page, pageSize, total, onPage, sizes, testId }: {
  page: number; pageSize: number; total: number; onPage: (page: number) => void; testId?: string;
  /** Выбор размера страницы — там, где по списку работают пачками. */
  sizes?: { options: readonly number[]; onPick: (size: string) => void };
}) {
  const t = useTranslate();
  // Выбор размера виден, пока список длиннее самой короткой страницы: иначе,
  // выбрав 100 на длинном списке, к 25 было бы уже не вернуться.
  if (total <= (sizes ? Math.min(...sizes.options) : pageSize)) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav className="pager" aria-label={t("Страницы списка", "Ro'yxat sahifalari")} data-testid={testId}>
      <span className="pager-total">{total.toLocaleString("ru-RU")} {t("всего", "jami")}</span>
      {sizes && (
        <PremiumSelect aria-label={t("Строк на странице", "Sahifadagi qatorlar")} value={String(pageSize)} onChange={sizes.onPick} width="112px"
          options={sizes.options.map(n => ({ value: String(n), label: t(`По ${n}`, `${n} tadan`) }))} />
      )}
      {pages > 1 && <>
        <button type="button" className="tool-btn" onClick={() => onPage(Math.max(1, page - 1))} disabled={page <= 1} aria-label={t("Назад", "Orqaga")}><ChevronLeft size={18} /></button>
        <span className="pager-now">{page} / {pages}</span>
        <button type="button" className="tool-btn" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label={t("Далее", "Keyingi")}><ChevronRight size={18} /></button>
      </>}
    </nav>
  );
}
