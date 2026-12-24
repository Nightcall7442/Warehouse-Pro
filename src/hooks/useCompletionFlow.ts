import { useCallback, useRef } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { useInvalidateOrderCaches } from "./useOrderCacheSync";
import type { CompletionData, CompletionMode } from "@/components/orders/CompletionFlowModal";
import { errorText } from "@/lib/error-text";

// Statuses that require the completion flow modal
export const COMPLETION_STATUSES: Record<string, CompletionMode> = {
  delivered: "partial_payment",
};

type StatusType = "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned";

interface UseCompletionFlowOptions {
  orderId: number;
  onSuccess?: () => void;
}

/**
 * Завершение заказа — одно на список («Выполнен») и карточку заказа.
 *
 * У списка была своя копия, и она отстала: без ключа повтора (обрыв связи и
 * второе «Сохранить» записывали оплату дважды) и без общего слова об отказе.
 */
export function useCompletionFlow({ orderId, onSuccess }: UseCompletionFlowOptions) {
  const { lang } = useLang();
  const invalidateOrderCaches = useInvalidateOrderCaches();

  const updateStatus = trpc.order.updateStatus.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      onSuccess?.();
    },
  });

  const recordPartialDelivery = trpc.order.recordPartialDelivery.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      onSuccess?.();
    },
  });

  const recordDeliveryAndPayment = trpc.order.recordDeliveryAndPayment.useMutation({
    onSuccess: () => {
      invalidateOrderCaches();
      onSuccess?.();
    },
  });

  const saving = recordPartialDelivery.isPending || recordDeliveryAndPayment.isPending || updateStatus.isPending;

  /*
    Ключ повтора платежа.

    Делается при первой попытке сохранить и живёт до успеха: обрыв связи после
    записи и повторное «Сохранить» шлют тот же ключ, и сервер не записывает
    оплату второй раз.

    Принадлежит он заказу и суммам, а не окну. В списке одно окно открывают для
    заказа за заказом: ключ неудавшегося первого ушёл бы со вторым, сервер
    ответил бы «это повтор» — и деньги второго заказа не записались бы вовсе.
    Поправили сумму после обрыва — это другая оплата: на уже проведённый заказ
    сервер ответит отказом, и человек увидит, что первая попытка прошла.
  */
  const attempt = useRef<{ of: string; key: string } | null>(null);

  const handleCompletionSave = useCallback(async (data: CompletionData, pendingStatus: string | null) => {
    /*
      Был ли возврат — говорит окно. По строкам это видно не всегда: вернули
      две штуки из пяти и причину не выбрали — «довезли 3» от «заказали 3» не
      отличить. Такой возврат без оплаты не записывался: заказ уходил
      доставленным целиком, и весь он ложился магазину в долг.
    */
    const hasReturns = data.hasReturns ?? data.items.some(it => it.deliveredQuantity === 0 || it.returnReason);
    const hasPayment = data.paidAmount && Number(data.paidAmount) > 0;

    const of = JSON.stringify([orderId, data.paidAmount, data.paymentMethod, data.items.map(it => [it.itemId, it.deliveredQuantity])]);
    if (attempt.current?.of !== of) attempt.current = { of, key: crypto.randomUUID() };
    const payment = { paidAmount: data.paidAmount!, method: data.paymentMethod || "cash", notes: data.notes, idempotencyKey: attempt.current.key };

    try {
      if (hasReturns && hasPayment) {
        await recordDeliveryAndPayment.mutateAsync({ orderId, deliveredItems: data.items, payment });
      } else if (hasReturns) {
        await recordPartialDelivery.mutateAsync({ orderId, items: data.items });
      } else if (hasPayment) {
        await recordDeliveryAndPayment.mutateAsync({ orderId, deliveredItems: data.items, payment });
      }

      if (pendingStatus) {
        await updateStatus.mutateAsync({ id: orderId, status: pendingStatus as StatusType });
      }
      attempt.current = null;

      notify.success(lang === "uz" ? "Buyurtma tugatildi" : "Заказ завершён");
      return true;
    } catch (e) {
      notify.error(errorText(e, (lang === "uz" ? "Xatolik yuz berdi" : "Произошла ошибка")));
      // Ответ мог потеряться уже после записи: экран обязан показать, что на самом деле.
      invalidateOrderCaches();
      return false;
    }
  }, [orderId, recordDeliveryAndPayment, recordPartialDelivery, updateStatus, lang, invalidateOrderCaches]);

  const directStatusChange = useCallback((newStatus: string) => {
    updateStatus.mutate({ id: orderId, status: newStatus as StatusType });
  }, [orderId, updateStatus]);

  return {
    saving,
    handleCompletionSave,
    directStatusChange,
    isCompletionStatus: (status: string) => status in COMPLETION_STATUSES,
    getCompletionMode: (status: string) => COMPLETION_STATUSES[status] as CompletionMode | undefined,
  };
}
