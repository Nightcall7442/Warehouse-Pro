/**
 * Offline Orders — agent can create orders without internet.
 * Orders are saved to IndexedDB and synced when connection is restored.
 */
import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { AlertCircle, CheckCircle2, Clock, Info, Loader2, Package, RefreshCw, Send, Trash2, Wifi, WifiOff } from "lucide-react";
import { deletePendingOrder, clearPendingFailure } from "./OfflineOrders.helpers";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { useConfirm } from "@/components/ConfirmDialog";
import { PageHead } from "@/components/PageHead";
import { KpiIcon } from "@/components/KpiIcon";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import type { PaymentMethod } from "@/components/orders";
import { errorText } from "@/lib/error-text";
import { bizDateTimeText } from "@/lib/business-time";
import { plural } from "@/lib/plural";

// Pending orders come back from IndexedDB as untyped records — narrow the
// stored method back to the union order.create accepts before syncing.
function toPaymentMethod(value: unknown): PaymentMethod {
  return value === "card" || value === "transfer" || value === "debt" ? value : "cash";
}

// ── Component ────────────────────────────────────────────────────────────────
export default function OfflineOrders() {
  const { user }  = useAuth();
  const { fmt }   = useCurrency();
  const { lang }  = useLang();
  const { confirm, dialog } = useConfirm();
  const invalidateOrderCaches = useInvalidateOrderCaches();

  /*
    Отправка живёт в общем хуке, а не здесь.

    Раньше она работала, только пока этот экран открыт: агент оформлял заказы
    в подсобке, выходил на улицу со связью, шёл по приложению дальше — а
    очередь стояла нетронутой, пока он сам не догадается сюда заглянуть.
    Теперь тот же хук включён в оболочке приложения, и связь появилась —
    заказы ушли, на каком бы экране человек ни был.
  */
  const { online, pending, syncing, syncAll, reload } = useOfflineSync();
  // onSuccess обязателен: заказ ушёл — списки и сводки должны это увидеть.
  const createOrder = trpc.order.create.useMutation({
    onSuccess: () => invalidateOrderCaches(),
  });

  /*
    Удаление спрашивает.

    Это единственная копия заказа: на сервер он не ушёл, больше его нигде
    нет. Кнопка была 24 точки в поперечнике и стояла в трёх с половиной
    точках от «Отправить» — промах пальцем стирал работу агента без единого
    вопроса и без возможности вернуть.
  */
  const deleteLocal = async (localId: number, shopName: string) => {
    const ok = await confirm({
      title: lang === "uz" ? "Buyurtmani o'chirish?" : "Удалить заказ?",
      message: lang === "uz"
        ? shopName + " uchun buyurtma serverga yuborilmagan. O'chirilsa, uni tiklab bo'lmaydi."
        : "Заказ для «" + shopName + "» не отправлен на сервер. После удаления его не восстановить.",
      confirmText: lang === "uz" ? "O'chirish" : "Удалить",
      danger: true,
    });
    if (!ok) return;
    await deletePendingOrder(localId);
    await reload();
  };

  const [sendingId, setSendingId] = useState<number | null>(null);

  /** Отправить один заказ по кнопке. */
  const sendOne = async (order: Record<string, unknown>) => {
    setSendingId(order.localId as number);
    try {
      await createOrder.mutateAsync({
        shopId:   order.shopId as number,
        agentId:  (order.agentId as number) ?? user?.id ?? 0,
        items:    order.items as Array<{ productId: number; quantity: string | number }>,
        notes:    order.notes as string | undefined,
        discount: order.discount as string | number | undefined,
        paymentMethod: toPaymentMethod(order.paymentMethod),
        idempotencyKey: (order.idempotencyKey as string) || crypto.randomUUID(),
      });
      await deletePendingOrder(order.localId as number);
      notify.success(lang === "uz" ? "Buyurtma yuborildi" : "Заказ отправлен");
    } catch (e: unknown) {
      notify.error(errorText(e, (lang === "uz" ? "Yuborib bo'lmadi" : "Не удалось отправить")));
    } finally {
      setSendingId(null);
      await reload();
    }
  };

  /** Снять отметку об отказе и попробовать снова. */
  const retryFailed = async (localId: number) => {
    await clearPendingFailure(localId);
    await reload();
    await syncAll();
  };
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const waiting = pending.length;

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Офлайн-заказы", "Offline buyurtmalar")} subtitle={t("Заказы, оформленные без связи", "Aloqasiz rasmiylashtirilgan buyurtmalar")} />

      <section className="place-card" data-row="">
        <KpiIcon icon={online ? Wifi : WifiOff} color={online ? "green" : "orange"} size={42} iconSize={19} />
        <span className="place-main">
          <span className="place-name">{online ? t("Связь есть", "Internet bor") : t("Связи нет", "Internet yo'q")}</span>
          <small>
            {online
              ? waiting > 0
                ? t(`${waiting} ${plural(waiting, "заказ ждёт", "заказа ждут", "заказов ждут")} отправки`, `${waiting} ta buyurtma yuborilishini kutmoqda`)
                : t("Все заказы отправлены", "Barcha buyurtmalar yuborilgan")
              : t("Заказы сохраняются на устройстве", "Buyurtmalar qurilmada saqlanadi")}
          </small>
        </span>
        {online && waiting > 0 && (
          <button type="button" onClick={syncAll} disabled={syncing} className="neo-btn-primary flex items-center justify-center gap-2">
            {syncing ? <Loader2 size={17} className="animate-spin" /> : <RefreshCw size={17} />}
            {t("Синхронизировать", "Sinxronlash")}
          </button>
        )}
      </section>

      {waiting === 0 ? (
        <div className="empty-card">
          <CheckCircle2 size={36} color="var(--color-success-text)" />
          <p>{t("Нет ожидающих заказов", "Kutayotgan buyurtmalar yo'q")}</p>
          {!online && <small>{t("При отсутствии интернета новые заказы сохранятся здесь", "Internet bo'lmasa ham yangi buyurtmalar bu yerda saqlanadi")}</small>}
        </div>
      ) : (
        <div className="place-grid">
          {pending.map(order => {
            // Сумма берётся из самой записи: в позициях лежат только productId и
            // quantity, цены там нет, и счёт по ним давал «не число сум».
            const total = Number(order.total ?? 0);
            const lines = (order.items as Array<unknown>)?.length ?? 0;
            const localId = order.localId as number;
            return (
              <article key={localId} className="place-card">
                <div className="place-top">
                  <span className="place-main">
                    <span className="place-name">{String(order.shopName ?? t(`Магазин №${String(order.shopId)}`, `Do'kon №${String(order.shopId)}`))}</span>
                  </span>
                  <span className="place-sum">{fmt(total)}</span>
                </div>
                <div className="place-facts">
                  <p><Clock size={15} />{t("Сохранён", "Saqlangan")} {bizDateTimeText(order.savedAt as string, "ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
                  <p><Package size={15} />{lines} {t(plural(lines, "товар", "товара", "товаров"), "ta mahsulot")}</p>
                  {/* Причина отказа — человеку на глаза.
                      Заказ, отвергнутый сервером по существу (товар удалили,
                      магазин закрыли), раньше молча оставался в очереди и
                      пересылался снова при каждом заходе, всегда с тем же
                      концом. Агент видел «N заказов не удалось» и не мог
                      ничего сделать. */}
                  {typeof order.lastError === "string" && <p data-tone="danger"><AlertCircle size={15} />{order.lastError}</p>}
                </div>
                {/* Кнопки в 44 точки и с зазором в 8.
                    Было: «Отправить» высотой в строку текста и рядом,
                    в трёх с половиной точках, значок корзины 24 точки.
                    Промах по корзине стирал единственную копию заказа. */}
                <div className="place-actions">
                  {typeof order.lastError === "string" ? (
                    <button type="button" onClick={() => retryFailed(localId)} className="row-btn row-btn-main row-btn-tall">
                      <RefreshCw size={16} />{t("Отправить ещё раз", "Yana yuborish")}
                    </button>
                  ) : online ? (
                    <button type="button" onClick={() => sendOne(order)} disabled={sendingId === localId} className="row-btn row-btn-main row-btn-tall">
                      {sendingId === localId ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}{t("Отправить", "Yuborish")}
                    </button>
                  ) : (
                    <small className="place-wait">{t("Уйдёт сам, когда появится связь", "Aloqa paydo bo'lganda o'zi yuboriladi")}</small>
                  )}
                  <button type="button" onClick={() => deleteLocal(localId, String(order.shopName ?? "—"))} className="row-btn row-btn-danger row-btn-tall" data-icon=""
                    aria-label={t("Удалить", "O'chirish")} title={t("Удалить", "O'chirish")} style={{ marginLeft: "auto" }}>
                    <Trash2 size={18} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="hint-card">
        <Info size={18} />
        <div>
          <b>{t("Как это работает", "Qanday ishlaydi")}</b>
          <p>{t(
            "При создании заказа без интернета он автоматически сохраняется на устройстве. При восстановлении связи — автоматически отправляется на сервер.",
            "Internet bo'lmasa yangi buyurtma yaratganingizda u avtomatik qurilmaga saqlanadi. Internet paydo bo'lganda avtomatik yuboriladi.")}</p>
        </div>
      </div>

      {dialog}
    </div>
  );
}
