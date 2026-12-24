import { useState } from "react";
import { ArrowLeftRight, ArrowRight, Check, Plus, Trash2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { notify } from "@/lib/toast";
import { unitShort } from "@/lib/units";

export type TransferWarehouse = { id: number; name: string; isDefault?: boolean | null };
type Found = { productId: number; productName: string | null; productCode: string | null; unit: string | null; available: string | number | null };
type Line = { productId: number; name: string; unit: string | null; available: number; quantity: string };

/**
 * Новое перемещение: откуда, куда, позиции — и одна кнопка «Провести».
 *
 * Форма раскрывалась прямо на вкладке, над историей: на телефоне кнопка
 * «Провести» уезжала под экран с третьей позиции, а случайный уход на соседнюю
 * вкладку молча стирал набранное. В окне кнопка всегда внизу, а набранное без
 * вопроса не пропадёт.
 */
export function TransferWindow({ warehouses, onClose, onDone }: {
  warehouses: TransferWarehouse[];
  onClose: () => void;
  /** Проведено: сколько позиций уехало. */
  onDone: (count: number) => void;
}) {
  const { lang } = useLang();
  const t = useTranslate();
  const { confirm, dialog } = useConfirm();

  const defaultId = warehouses.find(w => w.isDefault)?.id ?? warehouses[0]?.id;
  const [from, setFrom] = useState(String(defaultId ?? ""));
  const [to, setTo] = useState(String(warehouses.find(w => w.id !== defaultId)?.id ?? ""));
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [search, setSearch] = useState("");
  const looking = search.trim().length >= 2;
  const term = useDebouncedValue(search.trim());

  // Товар ищется на складе-отправителе — рядом сразу свободный остаток именно там, откуда он поедет.
  const productsQ = trpc.warehouseMulti.getStock.useQuery(
    { warehouseId: Number(from) || undefined, search: term, pageSize: 20 },
    { enabled: term.length >= 2 && !!Number(from) },
  );
  const found = (productsQ.data?.data ?? []) as Found[];

  const create = trpc.warehouseMulti.createTransfer.useMutation({
    onSuccess: r => onDone(r.count),
    onError: e => notify.error(errorText(e)),
  });

  const nameOf = (id: number) => warehouses.find(w => w.id === id)?.name ?? "";
  const options = (skip?: string) => warehouses.filter(w => String(w.id) !== skip).map(w => ({ value: String(w.id), label: `${w.name}${w.isDefault ? " ★" : ""}` }));

  /* Сменили отправителя — свободный остаток у набранных позиций уже не тот, набираем заново. */
  const pickFrom = (v: string) => {
    if (v === from) return;
    if (v === to) setTo(from);
    setFrom(v);
    if (lines.length > 0) {
      setLines([]);
      notify.info(t("Склад сменился — выберите позиции заново", "Ombor o'zgardi — pozitsiyalarni qayta tanlang"));
    }
  };

  const add = (p: Found, available: number) => {
    if (lines.some(l => l.productId === p.productId)) { notify.info(t("Товар уже в документе", "Mahsulot allaqachon hujjatda")); return; }
    setLines(ls => [...ls, { productId: p.productId, name: p.productName ?? "", unit: p.unit, available, quantity: "" }]);
    setSearch("");
  };

  const submit = async () => {
    const f = Number(from), into = Number(to);
    if (!f || !into || f === into) return notify.error(t("Выберите оба склада", "Ikkala omborni tanlang"));
    for (const l of lines) {
      const q = Number(l.quantity);
      if (!(q > 0)) return notify.error(t(`Укажите количество: ${l.name}`, `Miqdorni kiriting: ${l.name}`));
      if (q > l.available) return notify.error(t(`${l.name}: на складе свободно ${formatQty(l.available)}`, `${l.name}: omborda bo'sh ${formatQty(l.available)}`));
    }
    const ok = await confirm({
      title: t("Провести перемещение?", "Ko'chirish o'tkazilsinmi?"),
      message: t(
        `${nameOf(f)} → ${nameOf(into)}, позиций: ${lines.length}. Товар сразу спишется с одного склада и зачислится на другой. Отменить нельзя.`,
        `${nameOf(f)} → ${nameOf(into)}, ${lines.length} pozitsiya. Mahsulot darhol bir ombordan chiqib, boshqasiga kiradi. Bekor qilib bo'lmaydi.`,
      ),
      confirmText: t("Провести", "O'tkazish"),
    });
    if (!ok) return;
    create.mutate({ fromWarehouseId: f, toWarehouseId: into, items: lines.map(l => ({ productId: l.productId, quantity: Number(l.quantity) })), notes: notes.trim() || undefined });
  };

  return (
    <>
      <AppModal open onClose={onClose} dirty={lines.length > 0} maxWidth={620}
        title={t("Новое перемещение", "Yangi ko'chirish")}
        subtitle={t("Товар сразу окажется на складе-получателе", "Mahsulot darhol qabul qiluvchi omborga tushadi")}
        footer={
          <ModalFoot onCancel={onClose} icon={ArrowLeftRight} busy={create.isPending} disabled={lines.length === 0} onSubmit={submit} testId="transfer-submit"
            label={<>{t("Провести", "O'tkazish")}{lines.length > 0 ? ` · ${lines.length}` : ""}</>} />
        }>
        <div className="move-way">
          <div className="field">
            <span>{t("Откуда", "Qayerdan")}</span>
            <PremiumSelect value={from} onChange={pickFrom} options={options()} width="100%" aria-label={t("Откуда", "Qayerdan")} />
          </div>
          <ArrowRight size={18} aria-hidden />
          <div className="field">
            <span>{t("Куда", "Qayerga")}</span>
            <PremiumSelect value={to} onChange={setTo} options={options(from)} width="100%" aria-label={t("Куда", "Qayerga")} />
          </div>
        </div>

        <div>
          <PickSearch value={search} onChange={setSearch} testId="transfer-search" placeholder={t("Найти товар на складе", "Ombordan tovar topish")} />
          {looking && (
            <div className="pick-box" data-h="short">
              {!found.length ? (
                <p className="pick-empty">
                  {productsQ.isError ? errorText(productsQ.error)
                    : productsQ.isLoading || term !== search.trim() ? t("Ищем…", "Qidirilmoqda…") : t("Ничего не найдено", "Hech narsa topilmadi")}
                </p>
              ) : found.slice(0, 10).map(p => {
                const available = Number(p.available ?? 0);
                const taken = lines.some(l => l.productId === p.productId);
                return (
                  <button key={p.productId} type="button" className="pick-row" disabled={available <= 0} onClick={() => add(p, available)}>
                    <span>
                      <b>{p.productName}</b>
                      <small>{p.productCode ? `${p.productCode} · ` : ""}{t("свободно", "bo'sh")} <em data-tone={available > 0 ? undefined : "danger"}>{formatQty(available)} {unitShort(p.unit, lang)}</em></small>
                    </span>
                    <i data-on={taken ? "" : undefined}>{taken ? <Check size={16} /> : <Plus size={16} />}</i>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {lines.length > 0 ? (
          <div className="count-list" data-testid="transfer-lines">
            {lines.map(l => {
              const much = Number(l.quantity) > l.available;
              return (
                <div key={l.productId} className="count-row" data-bad={much ? "" : undefined} data-testid={`transfer-line-${l.productId}`}>
                  <p>
                    <b>{l.name}</b>
                    <small>{t("свободно", "bo'sh")} {formatQty(l.available)} {unitShort(l.unit, lang)}</small>
                    {much && <em data-tone="danger">{t("больше, чем есть", "boridan ko'p")}</em>}
                  </p>
                  {/* Выбрали товар — курсор сразу в его количестве: следующее действие всегда одно. */}
                  <DecimalInput className="neo-input" autoFocus placeholder="0" value={l.quantity} aria-label={l.name} aria-invalid={much}
                    onValueChange={v => setLines(ls => ls.map(x => x.productId === l.productId ? { ...x, quantity: v } : x))} />
                  <button type="button" className="sheet-remove" aria-label={t("Убрать", "Olib tashlash")} onClick={() => setLines(ls => ls.filter(x => x.productId !== l.productId))}><Trash2 size={17} /></button>
                </div>
              );
            })}
          </div>
        ) : !looking && <p className="pick-empty">{t("Найдите товар и укажите, сколько переместить", "Tovarni toping va qancha ko'chirishni kiriting")}</p>}

        <label className="field">
          <span>{t("Примечание", "Izoh")}</span>
          <input className="neo-input" maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} placeholder={t("Необязательно", "Ixtiyoriy")} />
        </label>
      </AppModal>
      {dialog}
    </>
  );
}
