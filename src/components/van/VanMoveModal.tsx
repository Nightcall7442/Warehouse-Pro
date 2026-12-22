import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { COLORS, thStyle, tdStyle } from "@/components/users/types";
import { Check, Trash2, X } from "lucide-react";
import type { VanRef } from "./VansTab";

/*
  Загрузить машину с основного склада или вернуть часть товара среди дня.
  Загрузка ищет по складу; возврат — по тому, что в кузове.
*/
type Line = { productId: number; name: string; available: number };
type StockRow = { productId: number; productName: string | null; available: string | number | null };

export function VanMoveModal({ direction, van, onClose }: { direction: "load" | "unload"; van: VanRef; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const load = direction === "load";
  const invalidate = useInvalidateOrderCaches();
  const [added, setAdded] = useState<Line[]>([]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [search, setSearch] = useState("");
  const [note, setNote] = useState("");

  // Одна попытка — один ключ: повтор после обрыва связи не загрузит второй раз.
  const [idempotencyKey] = useState(() => `van-move-${van.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  // Грузят только с основного склада — его остаток и показываем, а не сумму всех.
  const houses = trpc.warehouseMulti.list.useQuery(undefined, { enabled: load });
  const mainId = houses.data?.find(w => w.isDefault)?.id;
  const main = trpc.warehouseMulti.getStock.useQuery({ warehouseId: mainId, search: search.trim(), pageSize: 20 }, { enabled: load && mainId != null && search.trim().length >= 2 });
  const day = trpc.van.day.useQuery({ vanId: van.id }, { enabled: !load });
  const found = (main.data?.data ?? []) as StockRow[];
  const lines: Line[] = load ? added : (day.data?.lines ?? []).filter(l => l.onHand > 0).map(l => ({ productId: l.productId, name: l.name, available: l.onHand }));
  const filled = lines.filter(l => Number(qty[l.productId]) > 0);
  const over = filled.find(l => Number(qty[l.productId]) > l.available);

  const move = trpc.van.move.useMutation({
    onSuccess: () => { invalidate(); notify.success(load ? t("Машина загружена", "Mashina yuklandi") : t("Товар вернулся на склад", "Tovar omborga qaytdi")); onClose(); },
    onError: e => notify.error(errorText(e)),
  });
  const submit = () => {
    if (!filled.length) return notify.error(t("Укажите количество хотя бы одного товара", "Kamida bitta tovar miqdorini kiriting"));
    if (over) return notify.error(t(`«${over.name}»: доступно только ${formatQty(over.available)}`, `«${over.name}»: faqat ${formatQty(over.available)} mavjud`));
    move.mutate({ vanId: van.id, direction, items: filled.map(l => ({ productId: l.productId, quantity: Number(qty[l.productId]) })), note: note.trim() || undefined, idempotencyKey });
  };

  return (
    <AppModal open onClose={onClose} dirty={filled.length > 0} maxWidth={720}
      title={load ? t(`Загрузить «${van.name}»`, `«${van.name}» ni yuklash`) : t(`Вернуть с «${van.name}»`, `«${van.name}» dan qaytarish`)}
      subtitle={van.driverName ?? undefined}
      footer={
        <div className="flex gap-2 flex-wrap">
          <button type="button" className="neo-btn-primary flex items-center gap-2" onClick={submit} disabled={move.isPending || !filled.length} data-testid="van-move-submit"><Check size={16} /> {load ? t("Загрузить", "Yuklash") : t("Принять на склад", "Omborga qabul qilish")}{filled.length ? ` · ${filled.length}` : ""}</button>
          <button type="button" className="neo-btn flex items-center gap-2" onClick={onClose}><X size={16} /> {t("Отмена", "Bekor")}</button>
        </div>
      }>
      <div className="space-y-4">
        {load && (
          <div>
            <input className="neo-input w-full" value={search} onChange={e => setSearch(e.target.value)} data-testid="van-search" placeholder={t("Добавить товар со склада — введите название", "Ombordan tovar qo'shish — nomini kiriting")} />
            {search.trim().length >= 2 && (
              <div className="mt-2 rounded-xl overflow-hidden" style={{ border: `1px solid ${COLORS.border}` }}>
                {!found.length ? <div className="px-4 py-3 text-sm" style={{ color: COLORS.textTertiary }}>{houses.isError ? errorText(houses.error) : main.isLoading || houses.isLoading ? t("Ищем…", "Qidirilmoqda…") : main.isError ? errorText(main.error) : t("Ничего не найдено", "Hech narsa topilmadi")}</div>
                  : found.slice(0, 10).map(p => {
                    const available = Number(p.available ?? 0);
                    return (
                      <button key={p.productId} type="button" className="w-full text-left px-4 py-2.5 text-sm hover:bg-surface-light flex items-center justify-between gap-3" disabled={available <= 0}
                        onClick={() => { if (!added.some(l => l.productId === p.productId)) setAdded([...added, { productId: p.productId, name: p.productName ?? "", available }]); setSearch(""); }}>
                        <span style={{ color: COLORS.textPrimary }}>{p.productName}</span>
                        <span className="font-data" style={{ color: available > 0 ? COLORS.textSecondary : "var(--color-danger-text)", whiteSpace: "nowrap" }}>{t("на складе", "omborda")} {formatQty(available)}</span>
                      </button>
                    );
                  })}
              </div>
            )}
          </div>
        )}
        {day.isError && <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} />}
        {lines.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={thStyle}>{t("Товар", "Tovar")}</th><th style={{ ...thStyle, textAlign: "right" }}>{load ? t("На складе", "Omborda") : t("В машине", "Mashinada")}</th><th style={{ ...thStyle, textAlign: "right" }}>{t("Количество", "Miqdor")}</th>{load && <th style={thStyle} />}</tr></thead>
              <tbody>{lines.map(l => (
                <tr key={l.productId}>
                  <td style={tdStyle}>{l.name}</td>
                  <td className="font-data" style={{ ...tdStyle, textAlign: "right", color: COLORS.textSecondary }}>{formatQty(l.available)}</td>
                  <td style={{ ...tdStyle, textAlign: "right" }}><DecimalInput className="neo-input font-data" style={{ width: 100, textAlign: "right" }} value={qty[l.productId] ?? ""} onValueChange={v => setQty(q => ({ ...q, [l.productId]: v }))} aria-label={l.name} data-testid={`van-qty-${l.productId}`} /></td>
                  {load && <td style={{ ...tdStyle, textAlign: "right" }}><button type="button" className="neo-btn neo-btn-xs" aria-label={t("Убрать", "Olib tashlash")} onClick={() => { setAdded(added.filter(x => x.productId !== l.productId)); setQty(q => ({ ...q, [l.productId]: "" })); }}><Trash2 size={12} /></button></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
        <input className="neo-input w-full" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder={t("Примечание (необязательно)", "Izoh (ixtiyoriy)")} />
      </div>
    </AppModal>
  );
}
