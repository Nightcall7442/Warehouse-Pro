import { Plus, Repeat2 } from "lucide-react";
import { ActionButton } from "@/components/ActionBar";
import { useTranslate } from "@/i18n";
import { openQuickOrder } from "@/lib/quick-order";
import { useRepeatOrder } from "@/hooks/useRepeatOrder";

/**
 * «Повторить» в карточке заказа: быстрый заказ тому же магазину тем же составом.
 *
 * Заливки нет: главное действие карточки — «Завершить заказ» или «Закрыть
 * расчёт» (одна заливка на экран), повтор рядом с ним второстепенен.
 */
export function RepeatOrderButton({ orderId }: { orderId: number }) {
  const t = useTranslate();
  const { repeat, pending } = useRepeatOrder();
  return (
    <ActionButton icon={Repeat2} label={t("Повторить", "Takrorlash")} onClick={() => repeat({ orderId })} busy={pending} testId="order-repeat"
      hint={t("Новый заказ этому магазину с тем же составом", "Shu do'konga xuddi shu tarkib bilan yangi buyurtma")} />
  );
}

/**
 * Заказ из карточки магазина: пустой — или «как в прошлый раз».
 *
 * Из карточки магазина заказа не было вовсе: оператор уходил на «Заказы»,
 * искал магазин второй раз и набирал состав с нуля, хотя прошлый заказ
 * магазина лежал на этой же странице.
 */
export function ShopOrderButtons({ shop }: { shop: { id: number; name: string } }) {
  const t = useTranslate();
  const { repeat, pending } = useRepeatOrder();
  return (
    <>
      <ActionButton icon={Plus} label={t("Новый заказ", "Yangi buyurtma")} short={t("Заказ", "Buyurtma")} onClick={() => openQuickOrder({ shop })} testId="shop-new-order" />
      <ActionButton icon={Repeat2} label={t("Повторить последний", "Oxirgisini takrorlash")} short={t("Повтор", "Takror")} onClick={() => repeat({ shopId: shop.id })} busy={pending} testId="shop-repeat-last"
        hint={t("Состав последнего заказа магазина по сегодняшним ценам", "Do'konning oxirgi buyurtmasi tarkibi bugungi narxlarda")} />
    </>
  );
}
