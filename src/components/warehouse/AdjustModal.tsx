import { memo, useState } from "react";
import { ArrowUpDown, TrendingDown, TrendingUp } from "lucide-react";
import { useTranslate, useLang } from "@/i18n";
import { weightKg } from "./warehouse-utils";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { useIsMobile } from "@/hooks/use-mobile";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";

type Move = "in" | "out" | "adjustment";
const MOVES = [
  { value: "in", icon: TrendingUp, ru: "Приход", uz: "Kirim", hintRu: "добавить на склад", hintUz: "omborga qo'shish" },
  { value: "out", icon: TrendingDown, ru: "Расход", uz: "Chiqim", hintRu: "списать со склада", hintUz: "ombordan chiqarish" },
  { value: "adjustment", icon: ArrowUpDown, ru: "Корректировка", uz: "Tuzatish", hintRu: "сколько на самом деле", hintUz: "aslida qancha" },
] as const;

/**
 * Движение товара: приход, расход или точное число после пересчёта.
 *
 * «Станет» стоит рядом с «Сейчас» и меняется с каждой цифрой: ошибку в ноль
 * видно до нажатия, а не в журнале склада.
 *
 * Предел — свободный остаток, а не весь: обещанное заказам списать нельзя, и
 * сервер в этом откажет. Окно говорит об этом сразу и называет число.
 */
export const AdjustModal = memo(function AdjustModal({ productId, productName, currentStock, free, unit, unitWeight, warehouseId, onSave, onClose, isPending, initial }: {
  productId: number; productName: string; currentStock: number;
  /** Свободно: без обещанного заказам. Не знаем — предел один, весь остаток. */
  free?: number;
  /** Код единицы («pcs», «box»). */
  unit?: string;
  unitWeight: number; warehouseId?: number;
  onSave: (d: unknown) => void; onClose: () => void; isPending: boolean;
  /** Заполнить заранее: «Сроки» открывают окно списанием просроченной партии. */
  initial?: { type: Move; qty: string; notes: string };
}) {
  const { lang } = useLang();
  const t = useTranslate();
  const mobile = useIsMobile();
  const [qty, setQty] = useState(initial?.qty ?? "");
  const [type, setType] = useState<Move>(initial?.type ?? "in");
  const [notes, setNotes] = useState(initial?.notes ?? "");

  const show = (n: number) => `${formatQty(n)}${unit ? ` ${unitShort(unit, lang)}` : ""}`;
  // Товар в килограммах: вес — то же самое число, второй раз его не пишем.
  const weight = (n: number) => {
    const kg = unitWeight > 0 ? `${formatQty(weightKg(n, unitWeight))} ${t("кг", "kg")}` : null;
    return kg === show(n) ? null : kg;
  };

  const typed = qty.trim() !== "" && Number.isFinite(Number(qty));
  const n = Number(qty) || 0;
  const next = type === "in" ? currentStock + n : type === "out" ? currentStock - n : n;
  const held = free === undefined ? 0 : Math.max(0, Math.round((currentStock - free) * 1000) / 1000);
  const trouble = !typed ? null
    : type === "out" && n > currentStock - held
      ? held > 0
        ? t(`Свободно ${show(currentStock - held)}: ещё ${show(held)} обещано заказам`, `Bo'sh ${show(currentStock - held)}: yana ${show(held)} buyurtmalarga va'da qilingan`)
        : t("Больше, чем есть на складе", "Ombordagidan ko'p")
    : type === "adjustment" && n < held
      ? t(`Заказам обещано ${show(held)} — меньше поставить нельзя`, `Buyurtmalarga ${show(held)} va'da qilingan — kamroq qo'yib bo'lmaydi`)
    : null;
  // Пересчёт может найти и ноль: полка пуста, а в базе ещё числится товар.
  const valid = typed && !trouble && (type === "adjustment" ? n >= 0 : n > 0);

  return (
    <AppModal open onClose={onClose} dirty={qty !== (initial?.qty ?? "") || notes !== (initial?.notes ?? "")} maxWidth={520}
      title={t("Движение товара", "Mahsulot harakati")} subtitle={productName}
      footer={<ModalFoot onCancel={onClose} label={t("Применить", "Qo'llash")} busy={isPending} disabled={!valid} testId="adjust-submit"
        onSubmit={() => valid && onSave({ productId, warehouseId, quantity: qty, type, notes })} />}
    >
      <div className="wells" data-bare="" data-pair="">
        <div>
          <span>{t("Сейчас", "Hozir")}</span>
          <b>{show(currentStock)}</b>
          <small>{[weight(currentStock), held > 0 && t(`${show(held)} обещано заказам`, `${show(held)} buyurtmalarga va'da qilingan`)].filter(Boolean).join(" · ")}</small>
        </div>
        <div>
          <span>{t("Станет", "Bo'ladi")}</span>
          <b data-tone={trouble ? "danger" : typed ? "success" : "quiet"} data-testid="adjust-next">{typed ? show(next) : "—"}</b>
          <small>{typed && !trouble ? weight(next) : null}</small>
        </div>
      </div>

      <div className="field">
        <span>{t("Что делаем", "Nima qilamiz")}</span>
        <div className="pick-three" role="group" aria-label={t("Тип операции", "Operatsiya turi")}>
          {MOVES.map(m => (
            <button key={m.value} type="button" aria-pressed={type === m.value} onClick={() => setType(m.value)} data-testid={`adjust-type-${m.value}`}>
              <m.icon size={19} />
              <span><b>{t(m.ru, m.uz)}</b><small>{t(m.hintRu, m.hintUz)}</small></span>
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>{type === "adjustment" ? t("Сколько на самом деле", "Aslida qancha") : t("Количество", "Miqdor")}{unit ? `, ${unitShort(unit, lang)}` : ""}</span>
        <DecimalInput autoFocus={!mobile} data-testid="adjust-qty" className="neo-input done-paid" placeholder="0" value={qty} onValueChange={setQty} />
        {trouble && <small data-tone="danger" data-testid="adjust-overdraft">{trouble}</small>}
        {!trouble && typed && type !== "adjustment" && weight(n) && <small>{t("Вес", "Og'irlik")} {weight(n)}</small>}
      </label>

      <label className="field">
        <span>{t("Примечание", "Izoh")}</span>
        <input className="neo-input" placeholder={t("Например: возврат от клиента", "Masalan: mijozdan qaytarish")} value={notes} onChange={e => setNotes(e.target.value)} />
      </label>
    </AppModal>
  );
});
