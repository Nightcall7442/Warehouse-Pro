import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { OPEN_ORDER_STATUSES } from "@contracts/constants";
import { promiseState } from "@/lib/promised-delivery";
import { errorText } from "@/lib/error-text";
import { format, fromBizInput, toBizInput } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";

/* ═══════════════════════════════════════════════════════════════════════════
   Обещанный срок доставки.

   ── Почему это отдельный блок, а не строка в сетке ──────────────────────────

   Потому что его не только смотрят, но и МЕНЯЮТ, и меняет тот же человек,
   который обещание дал: агент звонит магазину и переносит на понедельник. В
   сетке «покупатель / агент / оплата / доставка» лежат факты, которые никто
   не правит с этого экрана.

   ── Чего здесь принципиально нет ────────────────────────────────────────────

   Значения по умолчанию. Пустой срок значит «не обещали», и это законный
   ответ: подставь сюда «завтра» — и система начнёт считать срыв по сроку,
   которого никто не называл.
   ═══════════════════════════════════════════════════════════════════════════ */

interface Props {
  orderId: number;
  /** Обещанный срок или null, если срок не называли. */
  promisedDeliveryAt: Date | string | null;
  /** Статус заказа: по закрытому обещание уже не переносят. */
  status: string;
  /** Когда довезли — нужно, чтобы отличить «довезли вовремя» от «позже». */
  deliveredAt?: Date | string | null;
  /**
   * Вправе ли смотрящий менять срок.
   *
   * Решает вызывающий, потому что правило у него уже есть: свой заказ у
   * полевого, любой — у офиса. Сервер проверяет то же самое сам; здесь это
   * только про то, показывать кнопку или нет.
   */
  canEdit: boolean;
}

export function PromisedDelivery({ orderId, promisedDeliveryAt, status, deliveredAt, canEdit }: Props) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(() => toBizInput(promisedDeliveryAt));

  const open = (OPEN_ORDER_STATUSES as readonly string[]).includes(status);
  const state = promiseState(promisedDeliveryAt, status, deliveredAt);

  const save = trpc.order.setPromisedDelivery.useMutation({
    onSuccess: () => {
      setEditing(false);
      utils.order.getById.invalidate({ id: orderId });
      notify.success(t("Срок сохранён", "Muddat saqlandi"));
    },
    onError: e => notify.error(errorText(e)),
  });

  const submit = (raw: string) => {
    save.mutate({
      orderId,
      // Пустое поле — снятое обещание, а не «оставить как было»: иначе
      // ошибочно поставленный срок нечем было бы убрать.
      promisedDeliveryAt: raw ? fromBizInput(raw)?.toISOString() ?? null : null,
    });
  };

  const label = t("Обещанный срок", "Va'da qilingan muddat");
  if (editing) return (
    <div className="line-row" data-testid="order-promise">
      <CalendarClock size={18} />
      <span><b>{label}</b></span>
      <div className="line-form">
        <input type="datetime-local" className="neo-input" value={value} onChange={e => setValue(e.target.value)} aria-label={label} />
        <button type="button" className="neo-btn-primary" disabled={save.isPending} onClick={() => submit(value)}>{t("Сохранить", "Saqlash")}</button>
        <button type="button" className="neo-btn" disabled={save.isPending} onClick={() => { setValue(toBizInput(promisedDeliveryAt)); setEditing(false); }}>{t("Отмена", "Bekor")}</button>
      </div>
    </div>
  );
  return (
    <div className="line-row" data-testid="order-promise">
      <CalendarClock size={18} />
      <span>
        <small>{label}</small>
        <b>{state.kind === "none" ? t("Срок не называли", "Muddat aytilmagan") : format(new Date(promisedDeliveryAt as string | Date), "d MMMM yyyy, HH:mm", { locale: dateLocale(lang) })}</b>
        {state.kind === "late_delivered" && <small>{t("Доставлен позже обещанного", "Va'dadan kech yetkazilgan")}</small>}
        {state.kind === "late" && <small data-tone="danger">{t("Просрочен", "Muddati o'tgan")}</small>}
      </span>
      {canEdit && open && (
        <button type="button" className="row-btn" onClick={() => setEditing(true)}>
          {state.kind === "none" ? t("Поставить", "Belgilash") : t("Перенести", "Ko'chirish")}
        </button>
      )}
    </div>
  );
}
