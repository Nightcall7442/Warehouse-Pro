import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useAuth } from "@/hooks/useAuth";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { serverAnswered } from "@/hooks/useOfflineSync";
import { useLang } from "@/i18n";
import { clearCart } from "@/lib/catalog-cart";
import { errorText } from "@/lib/error-text";
import { sayOrderCreated } from "@/lib/order-created";
import { forgetKey, repeatKey } from "@/lib/repeat-key";
import { notify } from "@/lib/toast";
import { savePendingOrder } from "@/pages/OfflineOrders.helpers";
import { clearDraft } from "@/pages/NewOrder.draft";

type Order = Parameters<ReturnType<typeof trpc.order.create.useMutation>["mutate"]>[0];
/** Чего нет в самом заказе, а в очереди должно быть видно: чей он и на сколько. */
type Shown = { shopName: string; total: number };

/** Дольше не ждём — как приложение: в подсобке «Отправка…» стоит минутами. */
export const PATIENCE_MS = 10_000;

/**
 * Отправка заказа из мастера: на сервер, а без ответа — в очередь телефона.
 *
 * ── Почему очередь не только «без связи» ───────────────────────────────────
 *
 * Чаще всего связь есть наполовину: значок горит, а запрос не доезжает. Мастер
 * смотрел только на значок и показывал ошибку — заказ оставался неоформленным,
 * пока агент не нажмёт ещё раз. Теперь нет ответа — заказ ложится туда же, куда
 * и совсем без связи, с тем же ключом повтора: первый раз всё-таки дошёл —
 * сервер узнает его, не дошёл — создаст.
 *
 * Отказ сервера («недостаточно товара») — по-прежнему ошибка на месте: такой
 * заказ надо поправить, а не отложить.
 */
export function useSendOrder(fromCart: boolean) {
  const { user } = useAuth();
  const { lang } = useLang();
  const navigate = useNavigate();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  /** Своё, а не isPending: молчащий запрос висит минутами, а кнопка нужна раньше. */
  const [sending, setSending] = useState(false);
  const shown = useRef<Shown>({ shopName: "", total: 0 });
  const patience = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Отложенные в очередь: поздний ответ на них экрана уже не касается. */
  const queued = useRef(new Set<string | undefined>());
  /** Ушли с мастера, пока заказ в пути, — обратно не дёргаем. */
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const leave = () => {
    if (user) {
      // Заказ больше не черновик, и корзине каталога конец: её товары уехали им.
      // Полная корзина говорит агенту «не ушло», и он оформляет второй раз.
      clearDraft(user.id);
      if (fromCart) clearCart(user.id);
    }
    // «День» — только у полевых. Супервайзера туда не пускают: после каждого
    // созданного заказа он видел «Нет доступа».
    if (here.current) navigate(user?.role === "agent" || user?.role === "merchandiser" ? "/agent" : "/orders");
  };

  const later = async (order: Order) => {
    if (!user || queued.current.has(order.idempotencyKey)) return;
    queued.current.add(order.idempotencyKey);
    try {
      // Владелец записи обязателен: без него её увидит и отправит следующий, кто
      // войдёт на этом устройстве, — а сервер поставит агентом его.
      await savePendingOrder({ ...order, ...shown.current }, user.id);
    } catch {
      queued.current.delete(order.idempotencyKey);
      setSending(false);
      notify.error(t(
        "Связи нет, и сохранить заказ в браузере не вышло. Нажмите ещё раз, когда появится интернет",
        "Aloqa yo'q va buyurtmani brauzerda saqlab bo'lmadi. Internet paydo bo'lganda yana bosing",
      ));
      return;
    }
    forgetKey(user.id, order.idempotencyKey);
    notify.success(t("Заказ сохранён и уйдёт сам, когда появится связь", "Buyurtma saqlandi, aloqa paydo bo'lganda o'zi yuboriladi"));
    leave();
  };

  const create = trpc.order.create.useMutation({
    onSuccess: (created, order) => {
      clearTimeout(patience.current);
      invalidateOrderCaches();
      if (user) forgetKey(user.id, order.idempotencyKey);
      if (queued.current.has(order.idempotencyKey)) return;
      setSending(false);
      if (sayOrderCreated(created, lang)) leave();
    },
    onError: (e, order) => {
      clearTimeout(patience.current);
      // Уже в очереди — скажет очередь, с именем магазина и кнопкой «Отправить».
      if (queued.current.has(order.idempotencyKey)) return;
      if (!serverAnswered(e)) { void later(order); return; }
      setSending(false);
      notify.error(errorText(e));
    },
  });

  const send = (order: Order, about: Shown) => {
    if (!user) {
      notify.error(t("Сессия не найдена — войдите заново", "Sessiya topilmadi — qayta kiring"));
      return;
    }
    const payload = { ...order, idempotencyKey: repeatKey(user.id, order) };
    shown.current = about;
    setSending(true);
    if (!navigator.onLine) { void later(payload); return; }
    patience.current = setTimeout(() => void later(payload), PATIENCE_MS);
    create.mutate(payload);
  };

  return { send, sending };
}
