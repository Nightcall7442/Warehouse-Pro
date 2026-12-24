/**
 * Вопрос перед удалением товара — один на «Товары», карточку товара и «Склад».
 *
 * Стояло трижды по-разному, и все три раза не о том: «будет удалён навсегда»,
 * «данные будут удалены безвозвратно», «все данные об остатках будут удалены».
 * Главное, чего человек боится, — пропадут ли прошлые заказы, — не говорил
 * никто. Они остаются: товар, на который ссылаются документы, скрывается.
 */
export function deleteProductQuestion(t: (ru: string, uz: string) => string, name?: string | null) {
  return {
    title: t("Удалить товар?", "Mahsulot o'chirilsinmi?"),
    message: name
      ? t(`«${name}» исчезнет из каталога и остатков. Это нельзя отменить. Прошлые заказы и приходы с ним останутся.`,
          `«${name}» katalog va qoldiqlardan yo'qoladi. Buni qaytarib bo'lmaydi. U bilan o'tgan buyurtmalar va kirimlar qoladi.`)
      : t("Товар исчезнет из каталога и остатков. Это нельзя отменить. Прошлые заказы и приходы с ним останутся.",
          "Mahsulot katalog va qoldiqlardan yo'qoladi. Buni qaytarib bo'lmaydi. U bilan o'tgan buyurtmalar va kirimlar qoladi."),
    confirmText: t("Удалить", "O'chirish"),
    danger: true,
  };
}
