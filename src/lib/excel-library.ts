import { tt } from "@/i18n";
import { notify } from "./toast";

/**
 * Библиотека выгрузки в Excel (~900 КБ) — по нажатию, а не вместе со страницей.
 *
 * Не загрузилась — сказать. Такая ошибка сама наружу не выходит (toast.ts
 * считает её обрывом связи), и кнопка «Excel» выглядела сломанной. Бывает это
 * не только без связи: вкладка открыта давно, вышла новая версия, и файла,
 * который знает эта страница, на сервере уже нет.
 */
export async function loadExcelJs() {
  try {
    return (await import("exceljs")).default;
  } catch (e) {
    notify.error(tt(
      "Файл не подготовился. Проверьте связь, обновите страницу и попробуйте ещё раз.",
      "Fayl tayyorlanmadi. Aloqani tekshiring, sahifani yangilang va qayta urining.",
    ));
    throw e;
  }
}
