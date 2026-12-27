/**
 * Новая версия приложения — сама, но не перезагрузкой посреди работы.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Служебный работник собирался в режиме autoUpdate с skipWaiting: клиент
 * vite-plugin-pwa на событии «новая версия установлена» делал
 * window.location.reload() без вопроса. Выкладки идут почти ежедневно, а
 * форма прихода на сорок позиций держит всё в useState без черновика —
 * оператор терял набранное в самый рабочий час, и это выглядело как
 * «программа сама перезагружается».
 *
 * Потом версия ждала кнопки «Обновить» в сообщении — и не дожидалась: сообщение
 * закрывали, а F5 возвращал старую. Починенная печать накладных на следующий
 * день у арендатора всё ещё «не работала» (24.12.2026).
 *
 * Теперь новая версия включается сама, когда человек перешёл в другой раздел
 * или ещё ничего не трогал. Если он занят, показывается сообщение с кнопкой.
 * Все правила — в lib/app-update.ts, здесь только подключение и сообщение.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import { toast } from "sonner";
import { useRegisterSW } from "virtual:pwa-register/react";
import { useTranslate } from "@/i18n";
import { createAppUpdate, staysQuiet } from "@/lib/app-update";
import { queryClient } from "@/providers/trpc";

const TOAST_ID = "app-update";

const update = createAppUpdate({
  reload: () => window.location.reload(),
  // Открытое окно — тоже работа: быстрый заказ живёт поверх любой страницы и
  // переход в другой раздел его не закрывает.
  busy: () => queryClient.isMutating() > 0 || document.querySelector('[role="dialog"], [role="alertdialog"]') !== null,
  loading: () => queryClient.isFetching() > 0,
});

export function UpdatePrompt() {
  const t = useTranslate();
  const { pathname } = useLocation();
  const ready = useSyncExternalStore(update.subscribe, update.isReady);
  const quiet = staysQuiet(pathname);

  useRegisterSW({
    onRegisteredSW: (_url, registration) => update.follow(registration),
    // Своя перезагрузка библиотеки не нужна: она обновляет сразу ВСЕ открытые
    // вкладки, в том числе ту, где заполняют приход.
    onNeedReload: () => {},
  });

  useEffect(() => update.start(), []);
  useEffect(() => { update.pageOpened(pathname); }, [pathname]);

  useEffect(() => {
    if (!ready || quiet) return;
    toast.info(t("Доступна новая версия", "Yangi versiya mavjud"), {
      id: TOAST_ID,
      duration: Infinity,
      description: t(
        "Включится сама, когда откроете другой раздел. Или нажмите «Обновить».",
        "Boshqa bo'limni ochganingizda o'zi yoqiladi. Yoki «Yangilash»ni bosing.",
      ),
      action: { label: t("Обновить", "Yangilash"), onClick: () => update.now() },
    });
    return () => { toast.dismiss(TOAST_ID); };
  }, [ready, quiet, t]);

  return null;
}
