/**
 * Вопрос перед удалением заказа — один на список и карточку.
 *
 * Стояло «Это действие нельзя отменить», и это неправда: заказ уходит в
 * «Архив» и возвращается кнопкой «Восстановить». Человек, удаливший не тот
 * заказ, верил надписи и заводил его заново — второй раз с тем же товаром.
 */
export function deleteOrderQuestion(t: (ru: string, uz: string) => string, orderNumber: string) {
  return {
    title: t(`Удалить заказ ${orderNumber}?`, `${orderNumber} buyurtmasi o'chirilsinmi?`),
    message: t(
      "Он уйдёт в «Архив», и товар под него больше не держится. Вернуть можно там же — кнопкой «Восстановить».",
      "U «Arxiv»ga o'tadi va tovar unga band bo'lib turmaydi. O'sha yerdan «Tiklash» tugmasi bilan qaytarish mumkin.",
    ),
    confirmText: t("Удалить", "O'chirish"),
    danger: true,
  };
}
