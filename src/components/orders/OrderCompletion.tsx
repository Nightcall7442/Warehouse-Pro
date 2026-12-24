import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useCompletionFlow } from "@/hooks/useCompletionFlow";
import { useCan } from "@/hooks/useCan";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";
import { SectionNotice } from "@/components/SectionNotice";
import { CompletionFlowModal, type CompletionMode } from "./CompletionFlowModal";

/**
 * «Выполнен» в списке: окно завершения одного заказа.
 *
 * Состав заказа приходит по нажатию. Окно ждало его молча: сервер не ответил —
 * и на кнопку будто не нажимали. Теперь окно открывается сразу, а отказ стоит в
 * нём словами. Запись — общая с карточкой заказа (useCompletionFlow): у списка
 * была своя, без ключа повтора.
 */
export function OrderCompletion({ orderId, status, mode, onClose, onDone }: {
  orderId: number; status: string; mode: CompletionMode; onClose: () => void;
  /** Заказ закрыт. */
  onDone?: () => void;
}) {
  const t = useTranslate();
  const { symbol } = useCurrency();
  const can = useCan();
  const { data: order, isLoadingError, error, refetch } = trpc.order.getById.useQuery({ id: orderId });
  const { saving, handleCompletionSave } = useCompletionFlow({ orderId });

  if (!order) return (
    <AppModal open onClose={onClose} title={t("Завершить заказ", "Buyurtmani tugatish")} maxWidth={640}>
      {isLoadingError
        ? <SectionNotice kind="error" message={errorText(error, t("Заказ не загрузился", "Buyurtma yuklanmadi"))} onRetry={() => void refetch()} />
        : <div className="rows-wait" aria-busy><i /><i /><i /></div>}
    </AppModal>
  );
  return (
    <CompletionFlowModal
      open
      onClose={onClose}
      mode={mode}
      canPay={can("payments.accept")}
      orderNumber={order.orderNumber}
      orderTotal={order.total}
      alreadyPaid={Number(order.paidTotal)}
      items={(order.items ?? []).map(i => ({
        id: i.id,
        productName: i.productName ?? "",
        productCode: i.productCode ?? undefined,
        quantity: Number(i.quantity),
        unitPrice: i.unitPrice,
        unit: i.unit ?? undefined,
        subtotal: i.subtotal,
        deliveredQuantity: i.deliveredQuantity === null ? null : Number(i.deliveredQuantity),
        returnReason: i.returnReason,
      }))}
      currency={symbol}
      saving={saving}
      onSave={async data => { if (await handleCompletionSave(data, status)) { onDone?.(); onClose(); } }}
    />
  );
}
