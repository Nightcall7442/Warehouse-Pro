import { SectionNotice } from "@/components/SectionNotice";
import { cleanNum } from "@/lib/invoice-templates";

/** Одна строка возврата — как её отдаёт returns.getById. */
interface ReturnLine {
  id: number;
  productName: string | null;
  productCode: string | null;
  quantity: string;
  unitPrice: string;
  subtotal: string;
  /** Цена, которую назвал агент, если разошлась с ценой сервера. */
  requestedPrice?: string | null;
}

/**
 * Состав возврата — что именно вернулось.
 *
 * Строки и примечание приходят готовыми, а не через объект запроса: getById
 * отвечает `null`, когда возврата нет, и тип ответа становится объединением —
 * читать `.items` у него нельзя, не разобрав объединение прямо здесь. Разбор
 * делает вызывающий, у которого для этого есть всё.
 */
export function ReturnItems({ items, notes, loading, failed, onRetry, t, fmt }: {
  items: ReturnLine[];
  notes: string | null;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  t: (ru: string, uz: string) => string;
  fmt: (v: number) => string;
}) {
  if (failed) return <SectionNotice kind="error" message={t("Не удалось загрузить состав", "Tarkibni yuklab bo'lmadi")} onRetry={onRetry} />;
  if (loading) return <div className="animate-pulse" style={{ height: 40, borderRadius: 12, background: "var(--color-surface-light)" }} />;

  return (
    <div className="return-items">
      {/*
        Возврат без позиций — не редкость и не поломка: курьер отмечает «магазин
        вернул всё» одним движением, без разбора по товарам. Сказать об этом
        прямо лучше, чем показать пустоту.
      */}
      {items.length === 0 && <p>{t("Без разбивки по товарам", "Mahsulotlar bo'yicha taqsimlanmagan")}</p>}
      {items.map(i => (
        <div key={i.id}>
          <span>
            <b>{i.productName ?? "—"}</b>
            {i.productCode && <small>{i.productCode}</small>}
          </span>
          <span>
            <b>{fmt(Number(i.subtotal ?? 0))}</b>
            <small>{cleanNum(i.quantity)} × {fmt(Number(i.unitPrice ?? 0))}</small>
            {i.requestedPrice != null && (
              /* Агент назвал другую цену: в сумму не вошла, оператор решает при одобрении. */
              <small data-testid="return-requested-price" data-tone="warning">{t("агент указал", "agent ko'rsatdi")} {fmt(Number(i.requestedPrice))}</small>
            )}
          </span>
        </div>
      ))}
      {notes && <p>{t("Примечание", "Izoh")}: {notes}</p>}
    </div>
  );
}
