import { MapPin, CheckSquare, Square, Archive, RotateCcw } from "lucide-react";
import { Pager } from "@/components/Pager";
import { plural } from "@/lib/plural";
import { ShopCard } from "./ShopCard";
import type { ShopCardData } from "./ShopCard";
import type { ShopLight } from "@contracts/shop-light";

export function ShopList({ data, isLoading, lang, fmt, selectable = true, selected, allSelected, onSelectAll, onToggleSelect, onNavigate, page, setPage, total, t, lights, aside }: {
  data: ShopCardData[] | undefined; isLoading: boolean; lang: string;
  fmt: (v: number | string | null | undefined, opts?: { decimals?: number }) => string;
  /** Выделение нужно только для удаления пачкой — у кого его нет, тому и галочки ни к чему. */
  selectable?: boolean;
  selected: Set<number>; allSelected: boolean; onSelectAll: () => void; onToggleSelect: (id: number) => void;
  onNavigate: (id: number) => void;
  page: number; setPage: (v: number | ((p: number) => number)) => void;
  total: number; city?: string; district?: string; t: (ru: string, uz: string) => string;
  /** Светофоры строк страницы — одним запросом shop.lights (components/shops/ShopLight). */
  lights?: Map<number, ShopLight>;
  /** Справа над списком: «Активные / Архив / Все». */
  aside?: React.ReactNode;
}) {
  if (isLoading) return (
    <div className="list-stack">
      {Array.from({ length: 4 }).map((_, i) => <div key={i} className="animate-pulse" style={{ height: 120, borderRadius: 18, background: "var(--color-surface-light)" }} />)}
    </div>
  );
  return (
    <>
      <div className="list-line" style={{ marginBottom: -8 }}>
        {selectable && data && data.length > 0 ? (
          <button type="button" onClick={onSelectAll} className="check-all" role="checkbox" aria-checked={allSelected}>
            {allSelected
              ? <CheckSquare size={18} color="var(--color-primary-text)" />
              : <Square size={18} color="var(--color-text-tertiary)" />}
            {t("Выбрать все", "Barchasini tanlash")}
          </button>
        ) : <span>{total > 0 && t(`${total} ${plural(total, "магазин", "магазина", "магазинов")}`, `${total} do'kon`)}</span>}
        {aside}
      </div>

      <div className="list-stack">
        {data?.length === 0
          ? <p className="table-card" style={{ margin: 0, padding: "48px 24px", textAlign: "center", color: "var(--color-text-secondary)", fontSize: 14 }}>{t("Нет магазинов", "Do'kon yo'q")}</p>
          : data?.map((s, i) => <ShopCard key={s.id} s={s} lang={lang} fmt={fmt} delay={i * 0.03} light={lights?.get(s.id)}
            onClick={() => onNavigate(s.id)}
            selected={selected.has(s.id)}
            onToggleSelect={selectable ? () => onToggleSelect(s.id) : undefined}
          />)}
      </div>

      <Pager page={page} pageSize={25} total={total} onPage={setPage} />
    </>
  );
}

/**
 * Что делать с отмеченными точками.
 *
 * Кнопка одна, но смысл её зависит от того, какой список открыт: в работе
 * точку убирают, в архиве — возвращают. Держать обе одновременно значило бы
 * предлагать вернуть то, что и так в работе.
 */
export function SelectionBar({ count, lang, onReset, onBulkArchive, onBulkRestore, isBusy, inArchive }: {
  count: number; lang: string; onReset: () => void;
  onBulkArchive: () => void; onBulkRestore: () => void;
  isBusy: boolean; inArchive: boolean;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  return (
    <div className="select-bar">
      <b>{count} {t("выбрано", "tanlangan")}</b>
      <div className="flex gap-2">
        <button type="button" onClick={onReset} className="neo-btn">{t("Сбросить", "Bekor qilish")}</button>
        {/* Архивация не разрушительна — красным её красить незачем: этот цвет
            должен означать «назад пути нет», иначе он перестаёт означать хоть
            что-нибудь. */}
        <button type="button" onClick={inArchive ? onBulkRestore : onBulkArchive} disabled={isBusy} className="neo-btn-primary">
          {inArchive
            ? <><RotateCcw size={15} />{t("Вернуть в работу", "Ishga qaytarish")}</>
            : <><Archive size={15} />{t("В архив", "Arxivga")}</>}
        </button>
      </div>
    </div>
  );
}

export function CityBreadcrumb({ city, district, total, lang }: { city?: string; district?: string; total: number; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "var(--color-text-secondary)" }}>
      <MapPin size={15} style={{ color: "var(--color-primary-text)" }} />
      <span>{city && <strong style={{ color: "var(--color-text-primary)" }}>{city}</strong>}</span>
      {district && <><span>›</span><strong style={{ color: "var(--color-text-primary)" }}>{district}</strong></>}
      <span>({t(`${total} ${plural(total, "магазин", "магазина", "магазинов")}`, `${total} do'kon`)})</span>
    </div>
  );
}
