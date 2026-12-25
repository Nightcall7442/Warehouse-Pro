import { holdReasonText } from "@contracts/hold-reason";
import { notify } from "@/lib/toast";

type Created = { orderNumber?: string; held?: boolean; holdReason?: string | null; idempotent?: boolean; cancelled?: boolean };

/**
 * Что сказать после «Создать заказ». false — нового заказа нет, экран остаётся.
 *
 * Повтор сервер узнаёт по ключу (lib/repeat-key) и отдаёт прежний заказ.
 * «Заказ создан» на это — неправда: второго нет, а прежний офис мог успеть
 * отменить, и магазин остался бы без товара.
 */
export function sayOrderCreated(created: Created, lang: string): boolean {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const number = created.orderNumber ?? "";
  if (created.cancelled) {
    notify.error(t(
      `Заказ ${number} создан прошлым нажатием, но его уже отменили. Нажмите ещё раз — создадим новый`,
      `Buyurtma ${number} avvalgi bosishda yaratilgan, lekin bekor qilingan. Yana bosing — yangisi yaratiladi`,
    ));
    return false;
  }
  if (created.held) {
    // Ждёт офиса — и почему: скидка, просрочка или обе.
    const why = holdReasonText(created.holdReason, lang === "uz" ? "uz" : "ru");
    notify.info(t("Заказ создан и ждёт подтверждения офиса", "Buyurtma yaratildi va ofis tasdig'ini kutmoqda") + (why ? ` — ${why}` : ""));
  } else if (created.idempotent) {
    notify.info(t(
      `Заказ ${number} уже создан прошлым нажатием, второй не заводим`,
      `Buyurtma ${number} avvalgi bosishda yaratilgan, ikkinchisi yaratilmadi`,
    ));
  } else {
    notify.success(t("Заказ создан", "Buyurtma yaratildi"));
  }
  return true;
}
