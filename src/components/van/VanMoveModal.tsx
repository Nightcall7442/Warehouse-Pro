import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SectionNotice } from "@/components/SectionNotice";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { ArrowDownToLine, ArrowUpFromLine, Check, Plus, Trash2 } from "lucide-react";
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
  const looking = search.trim().length >= 2;
  const main = trpc.warehouseMulti.getStock.useQuery({ warehouseId: mainId, search: search.trim(), pageSize: 20 }, { enabled: load && mainId != null && looking });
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
  const add = (p: StockRow, available: number) => {
    if (!added.some(l => l.productId === p.productId)) setAdded([...added, { productId: p.productId, name: p.productName ?? "", available }]);
    setSearch("");
  };
  const drop = (id: number) => { setAdded(added.filter(x => x.productId !== id)); setQty(q => ({ ...q, [id]: "" })); };
  const nothing = houses.isError ? errorText(houses.error) : main.isError ? errorText(main.error)
    : main.isLoading || houses.isLoading ? t("Ищем…", "Qidirilmoqda…") : t("Ничего не найдено", "Hech narsa topilmadi");

  return (
    <AppModal open onClose={onClose} dirty={filled.length > 0} maxWidth={620}
      title={load ? t(`Загрузить «${van.name}»`, `«${van.name}» ni yuklash`) : t(`Вернуть с «${van.name}»`, `«${van.name}» dan qaytarish`)}
      subtitle={van.driverName ?? undefined}
      footer={<ModalFoot onCancel={onClose} icon={load ? ArrowDownToLine : ArrowUpFromLine} busy={move.isPending} disabled={!filled.length} onSubmit={submit} testId="van-move-submit"
        label={<>{load ? t("Загрузить", "Yuklash") : t("Принять на склад", "Omborga qabul qilish")}{filled.length ? ` · ${filled.length}` : ""}</>} />}>
      {load && (
        <div>
          <PickSearch value={search} onChange={setSearch} testId="van-search" placeholder={t("Найти товар на складе", "Ombordan tovar topish")} />
          {looking && (
            <div className="pick-box" data-h="short">
              {!found.length ? <p className="pick-empty">{nothing}</p> : found.slice(0, 10).map(p => {
                const available = Number(p.available ?? 0);
                const taken = added.some(l => l.productId === p.productId);
                return (
                  <button key={p.productId} type="button" className="pick-row" disabled={available <= 0} onClick={() => add(p, available)}>
                    <span><b>{p.productName}</b><small>{t("на складе", "omborda")} <em data-tone={available > 0 ? undefined : "danger"}>{formatQty(available)}</em></small></span>
                    <i data-on={taken ? "" : undefined}>{taken ? <Check size={16} /> : <Plus size={16} />}</i>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
      {day.isError && <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} />}
      {lines.length > 0 ? (
        <div className="count-list">
          {lines.map(l => {
            const much = Number(qty[l.productId]) > l.available;
            return (
              <div key={l.productId} className="count-row" data-bad={much ? "" : undefined}>
                <p><b>{l.name}</b><small>{load ? t("на складе", "omborda") : t("в машине", "mashinada")} {formatQty(l.available)}</small></p>
                {/* Выбрали товар — курсор сразу в его количестве: следующее действие всегда одно. */}
                <DecimalInput className="neo-input" autoFocus={load} placeholder="0" value={qty[l.productId] ?? ""} onValueChange={v => setQty(q => ({ ...q, [l.productId]: v }))}
                  aria-label={l.name} aria-invalid={much} data-testid={`van-qty-${l.productId}`} />
                {load && <button type="button" className="sheet-remove" aria-label={t("Убрать", "Olib tashlash")} onClick={() => drop(l.productId)}><Trash2 size={17} /></button>}
              </div>
            );
          })}
        </div>
      ) : load && !looking && <p className="pick-empty">{t("Найдите товар и укажите, сколько загрузить", "Tovarni toping va qancha yuklashni kiriting")}</p>}
      <label className="field">
        <span>{t("Примечание", "Izoh")}</span>
        <input className="neo-input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder={t("Необязательно", "Ixtiyoriy")} />
      </label>
    </AppModal>
  );
}
