import { useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { FROM_ORDERS_LIST } from "@/hooks/useBackToOrders";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import type { OrderSelection } from "@/hooks/useOrderSelection";
import type { OrdersExport } from "@/hooks/useOrdersExport";
import { ORDER_STATUS_LABEL, labelled } from "@/lib/entity-labels";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ConfirmDialog";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { AcceptClaimedModal } from "./AcceptClaimedModal";
import { BulkCompletionModal } from "./BulkCompletionModal";
import { InvoicePrintModal } from "./InvoicePrintModal";
import { LoadingListModal } from "./LoadingListModal";
import { OrderBulkActions } from "./OrderBulkActions";

type OrderStatus = "new" | "processing" | "shipped" | "pending" | "delivered" | "cancelled" | "returned";
type Failed = { orderId: number; orderNumber: string | null; error: string };
type Person = { id: number; name: string };

/**
 * Всё, что делают с отмеченными заказами: вопросы, запись и её итог.
 *
 * Пачка редко проходит целиком: заказ отменили, пока его отмечали, — и
 * остальные записаны, а он нет. Поэтому итог — окно с номерами и причинами, а
 * отмеченными остаются только непрошедшие. Раньше это была строка внизу:
 * «#4711: …; #4712: …» — внутренние номера, которых нет ни на экране, ни в
 * накладной, — а выделение снималось, и искать их приходилось заново.
 */
export function OrdersBulk({ pick, out, acceptFirst, canAcceptMoney, agents, couriers }: {
  pick: OrderSelection; out: OrdersExport;
  /** Открыта очередь «Ждут расчёта»: главное действие — принять деньги. */
  acceptFirst: boolean;
  canAcceptMoney: boolean; agents?: Person[]; couriers?: Person[];
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const { confirm, dialog } = useConfirm();
  const [open, setOpen] = useState<"accept" | "complete" | "invoices" | "loading" | null>(null);
  const [failed, setFailed] = useState<{ done: number; rows: Failed[] } | null>(null);
  const ids = [...pick.selected];
  const howMany = (n: number) => `${n} ${plural(n, "заказ", "заказа", "заказов")}`;

  /** Записанные снимаем с отметки, непрошедшие показываем поимённо. */
  const settle = (r: { updated: number; failed: Failed[] }) => {
    if (r.failed.length === 0) {
      pick.clear();
      notify.success(t(`Записано: ${howMany(r.updated)}`, `Yozildi: ${r.updated} ta buyurtma`));
      return;
    }
    pick.only(r.failed.map(f => f.orderId));
    setFailed({ done: r.updated, rows: r.failed });
  };
  // Ответ потерялся — часть пачки могла записаться: список обязан показать, что на самом деле.
  const onError = (e: unknown) => { notify.error(errorText(e)); invalidateOrderCaches(); };

  const bulkUpdateStatus = trpc.order.bulkUpdateStatus.useMutation({ onSuccess: r => { invalidateOrderCaches(); settle(r); }, onError });
  const bulkAssignAgent = trpc.order.bulkAssignAgent.useMutation({
    onSuccess: r => {
      invalidateOrderCaches();
      pick.clear();
      notify.success(t(`Передано: ${howMany(r.updated)}`, `O'tkazildi: ${r.updated} ta buyurtma`)
        + (r.skipped > 0 ? t(`. Пропущено ${r.skipped} — удалены`, `. ${r.skipped} tasi o'tkazib yuborildi — o'chirilgan`) : ""));
    },
    onError,
  });
  const bulkAssignCourier = trpc.order.bulkAssignCourier.useMutation({
    onSuccess: r => {
      invalidateOrderCaches();
      // «Назначено: 10» при двенадцати отмеченных молчало о двух: закрытый заказ курьеру не дают.
      const skipped = r.skipped > 0 ? t(`Пропущено ${r.skipped} — уже закрыты`, `${r.skipped} tasi o'tkazib yuborildi — yopilgan`) : "";
      if (r.updated === 0) { notify.error(t("Курьер не назначен: отмеченные заказы уже закрыты", "Kuryer tayinlanmadi: belgilangan buyurtmalar yopilgan")); return; }
      pick.clear();
      notify.success(t(`Курьер назначен: ${howMany(r.updated)}`, `Kuryer tayinlandi: ${r.updated} ta buyurtma`) + (skipped && `. ${skipped}`));
    },
    onError,
  });
  const busy = bulkUpdateStatus.isPending || bulkAssignAgent.isPending || bulkAssignCourier.isPending || out.busy === "selected";

  /** Вопрос, которому нужны сами заказы. Не пришли — не спрашиваем вслепую, а говорим об этом. */
  const readSelected = async () => {
    try { return await out.fetchSelected(ids); }
    catch (e) { notify.error(errorText(e, t("Заказы не загрузились. Повторите", "Buyurtmalar yuklanmadi. Qayta urinib ko'ring"))); return null; }
  };

  return (
    <>
      <OrderBulkActions
        selectedCount={ids.length}
        busy={busy}
        onClearSelection={pick.clear}
        /*
          Порядок в Set — порядок добавления, поэтому «первые 50» это первые
          отмеченные, а не случайные. Человек снимает лишнее одним нажатием и
          продолжает с тем, что уже отобрал.
        */
        onTrimSelection={() => pick.keepFirst(50)}
        onPrintInvoices={() => setOpen("invoices")}
        onCreateLoadingList={() => setOpen("loading")}
        onChangeStatus={async newStatus => {
          /*
            Селект менял статус у всей пачки без вопроса, а «Выполнить» рядом —
            с подтверждением. Один промах по списку — и пятьдесят заказов
            отменены. Теперь тот же вопрос: сколько заказов и куда.
          */
          const label = labelled(ORDER_STATUS_LABEL, newStatus, lang);
          const ok = await confirm({
            title: t(`Перевести ${ids.length} ${plural(ids.length, "заказ", "заказа", "заказов")} в «${label}»?`, `${ids.length} ta buyurtma «${label}» holatiga o'tkazilsinmi?`),
            message: t("Статус изменится у всех выбранных заказов.", "Holat barcha tanlangan buyurtmalarda o'zgaradi."),
            confirmText: t("Перевести", "O'tkazish"),
            danger: newStatus === "cancelled" || newStatus === "returned",
          });
          if (ok) bulkUpdateStatus.mutate({ orderIds: ids, status: newStatus as OrderStatus });
        }}
        onComplete={async () => {
          /*
            Пачка закрывает только товар: оплату она не записывает, у каждого
            заказа сумма своя. Проданное «в долг» уже стоит в долге магазина с
            минуты оформления, и выполнение его не погасит — об этом говорим
            до нажатия, с числом и суммой.
          */
          const rows = await readSelected();
          if (!rows) return;
          const debts = rows.filter(o => o.paymentMethod === "debt");
          const debtSum = fmt(debts.reduce((s, o) => s + Number(o.total), 0));
          const ok = await confirm({
            title: t(`Выполнить ${ids.length} ${plural(ids.length, "заказ", "заказа", "заказов")}?`, `${ids.length} ta buyurtma bajarilsinmi?`),
            message: t(
              "Заказы получат статус «Доставлен», товар спишется со склада. Оплата не записывается.",
              "Buyurtmalar «Yetkazildi» holatini oladi, tovar omboridan yechiladi. To'lov yozilmaydi.",
            ) + (debts.length > 0 ? t(
              ` Из них ${debts.length} в долг (${debtSum}) — после выполнения долг магазинов за них останется, оплату нужно записать отдельно.`,
              ` Ulardan ${debts.length} tasi qarzga (${debtSum}) — bajarilgandan keyin ham do'konlar qarzi saqlanadi, to'lovni alohida yozib qo'ying.`,
            ) : ""),
            confirmText: t("Выполнить", "Bajarish"),
          });
          if (ok) bulkUpdateStatus.mutate({ orderIds: ids, status: "delivered" });
        }}
        // Таблица, где сумма правится по каждому заказу: раньше стоял вопрос,
        // после которого вся пачка записывалась оплаченной целиком.
        onCompleteWithPayment={canAcceptMoney ? () => setOpen("complete") : undefined}
        onAssignAgent={async agentId => {
          /*
            Передать заказ — это перенести выручку и зарплату по нему другому
            человеку. Стояло одно нажатие в списке, без вопроса и без следа.
          */
          const name = agents?.find(a => a.id === agentId)?.name ?? `№${agentId}`;
          const rows = await readSelected();
          if (!rows) return;
          const delivered = rows.filter(o => o.status === "delivered").length;
          const ok = await confirm({
            title: t(`Передать ${howMany(ids.length)} — ${name}?`, `${ids.length} ta buyurtma o'tkazilsinmi — ${name}?`),
            message: t(
              "Заказы, выручка и зарплата по ним перейдут к этому сотруднику.",
              "Buyurtmalar, tushum va ular bo'yicha oylik shu xodimga o'tadi.",
            ) + (delivered > 0 ? t(
              ` Из них ${delivered} уже ${plural(delivered, "доставлен", "доставлены", "доставлены")}: у прежнего агента зарплата за них уменьшится.`,
              ` Ulardan ${delivered} tasi yetkazilgan: avvalgi agentning ular uchun oyligi kamayadi.`,
            ) : ""),
            confirmText: t("Передать", "O'tkazish"),
            danger: delivered > 0,
          });
          if (ok) bulkAssignAgent.mutate({ orderIds: ids, agentId });
        }}
        onAssignCourier={courierId => bulkAssignCourier.mutate({ orderIds: ids, courierId })}
        onExportExcel={() => void out.selected(ids)}
        onAcceptClaimed={canAcceptMoney ? () => setOpen("accept") : undefined}
        acceptClaimedFirst={acceptFirst}
        agents={agents}
        couriers={couriers}
      />

      {/* Вечерняя сдача курьера: «Принять по заявленному». */}
      {canAcceptMoney && <AcceptClaimedModal open={open === "accept"} orderIds={ids} onClose={() => setOpen(null)} onDone={pick.clear} />}
      <InvoicePrintModal open={open === "invoices"} onOpenChange={on => setOpen(on ? "invoices" : null)} orderIds={ids} onDone={invalidateOrderCaches} />
      <LoadingListModal open={open === "loading"} onOpenChange={on => setOpen(on ? "loading" : null)} orderIds={ids} onDone={invalidateOrderCaches} />
      {open === "complete" && <BulkCompletion ids={ids} onClose={() => setOpen(null)} onDone={r => { setOpen(null); settle(r); }} onError={onError} />}
      {failed && <NotDone {...failed} onClose={() => setFailed(null)} />}
      {dialog}
    </>
  );
}

/**
 * «Выполнить с оплатой»: своя оплата и свой возврат у каждого заказа.
 *
 * Окно ждало заказы молча, а не дождавшись — открывалось пустым, с кнопкой
 * «Записать 0». Теперь оно открывается сразу и говорит, что происходит.
 */
function BulkCompletion({ ids, onClose, onDone, onError }: {
  ids: number[]; onClose: () => void;
  onDone: (r: { updated: number; failed: Failed[] }) => void; onError: (e: unknown) => void;
}) {
  const t = useTranslate();
  const { symbol } = useCurrency();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  // Окно пишет деньги — прошлый ответ ему не годится: пока его закрывали, оплату мог принять курьер.
  const { data, isLoadingError, error, refetch } = trpc.order.getManyForCompletion.useQuery({ orderIds: ids }, { gcTime: 0 });
  const save = trpc.order.bulkCompleteDetailed.useMutation({ onSuccess: r => { invalidateOrderCaches(); onDone(r); }, onError });

  if (!data) return (
    <AppModal open onClose={onClose} title={t("Завершение заказов", "Buyurtmalarni yakunlash")} maxWidth={860}>
      {isLoadingError
        ? <SectionNotice kind="error" message={errorText(error, t("Заказы не загрузились", "Buyurtmalar yuklanmadi"))} onRetry={() => void refetch()} />
        : <div className="rows-wait" aria-busy><i /><i /><i /></div>}
    </AppModal>
  );
  return <BulkCompletionModal open onClose={onClose} orders={data} missing={ids.length - data.length} currency={symbol} saving={save.isPending} onSave={entries => save.mutate({ entries })} />;
}

/** Что не прошло: номер, причина и дорога к самому заказу. */
function NotDone({ done, rows, onClose }: { done: number; rows: Failed[]; onClose: () => void }) {
  const t = useTranslate();
  return (
    <AppModal
      open
      onClose={onClose}
      title={t(`Не получилось: ${rows.length}`, `Bajarilmadi: ${rows.length}`)}
      subtitle={done > 0 ? t(`Остальные записаны: ${done}`, `Qolganlari yozildi: ${done}`) : t("Ни один заказ не изменился", "Birorta buyurtma o'zgarmadi")}
      maxWidth={560}
      footer={<button type="button" className="neo-btn-primary" onClick={onClose}>{t("Понятно", "Tushunarli")}</button>}
    >
      <div className="notice" data-tone="warning">
        <AlertTriangle size={17} aria-hidden />
        <p>{t("Эти заказы остались отмеченными: исправьте причину и повторите.", "Bu buyurtmalar belgilangan holda qoldi: sababini tuzatib, takrorlang.")}</p>
      </div>
      <div className="not-done">
        {rows.map(f => (
          <Link key={f.orderId} className="line-row" to={`/orders/${f.orderId}`} state={FROM_ORDERS_LIST} onClick={onClose}>
            <span><b>{f.orderNumber ?? `№${f.orderId}`}</b><small>{f.error}</small></span>
            <ChevronRight size={17} aria-hidden />
          </Link>
        ))}
      </div>
    </AppModal>
  );
}
