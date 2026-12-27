import type { ReactNode } from "react";
import { Copy, Download, RefreshCw, Send, Share, ShieldCheck } from "lucide-react";
import { APP_PAGE } from "@contracts/app-page";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { copyText } from "@/lib/copy-text";
import { isIOS } from "@/lib/platform";
import { notify } from "@/lib/toast";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { QrCode } from "@/components/QrCode";
import { SectionNotice } from "@/components/SectionNotice";

/**
 * «Приложение» — откуда сотрудник берёт Warehouse Pro для телефона.
 *
 * APK раздавали ссылкой сборки: она живёт две недели и у каждой версии своя.
 * Здесь адрес один и навсегда. С компьютера его показывают кодом или пересылают,
 * с телефона по нему же скачивают. Файл отдаёт сервер (api/services/app-file.ts).
 */
export default function MobileApp() {
  const t = useTranslate();
  const phone = useIsMobile();
  const iphone = isIOS();
  return (
    <div className="page-stack app-page">
      <PageHead quiet title={t("Приложение", "Ilova")} subtitle={t("Warehouse Pro для телефона: установить себе или отправить сотрудникам", "Telefon uchun Warehouse Pro: o'zingizga o'rnating yoki xodimlarga yuboring")} />
      <div className="app-cards">
        {iphone && <IphoneCard />}
        <AndroidCard phone={phone} iphone={iphone} />
        {!iphone && <StepsCard phone={phone} />}
        {!iphone && <IphoneCard />}
      </div>
    </div>
  );
}

const pageUrl = () => window.location.origin + APP_PAGE;

function AndroidCard({ phone, iphone }: { phone: boolean; iphone: boolean }) {
  const t = useTranslate();
  const { user } = useAuth();
  const { data, isLoadingError, refetch } = trpc.mobileApp.release.useQuery(undefined, {
    // Сервер ещё несёт файл к себе: кнопка включится сама.
    refetchInterval: q => (q.state.data && !q.state.data.available ? 20_000 : false),
  });

  const copy = async () => {
    if (await copyText(pageUrl())) notify.success(t("Ссылка скопирована", "Havola nusxalandi"));
    else notify.error(t("Не скопировалось. Выделите адрес и скопируйте вручную.", "Nusxalanmadi. Manzilni belgilab, qo'lda nusxalang."));
  };
  // На телефоне ссылку отправляют сразу в чат; закрыли окно выбора — это не ошибка.
  const send = async () => {
    if (!navigator.share) return copy();
    await navigator.share({ title: "Warehouse Pro", url: pageUrl() }).catch(() => undefined);
  };

  const download = !data?.available
    ? <button type="button" className={phone ? "neo-btn-primary" : "neo-btn"} disabled><Download size={17} />{t("Скачать", "Yuklab olish")}</button>
    : <a href={data.url} className={phone ? "neo-btn-primary" : "neo-btn"} data-testid="app-download"><Download size={17} />{phone ? t("Скачать", "Yuklab olish") : t("Скачать файл", "Faylni yuklab olish")}</a>;
  const sends = user?.role === "ceo" || user?.role === "operator" || user?.role === "supervisor" || user?.role === "superadmin";

  return (
    <section className="section-card app-card" data-testid="app-android">
      <div className="app-id">
        <img src="/icon-192.png" alt="" width={64} height={64} />
        <div>
          <h2>{t("Warehouse Pro для Android", "Android uchun Warehouse Pro")}</h2>
          <p data-testid="app-version">{data ? <>{t(`Версия ${data.version}`, `${data.version} versiya`)} · {Math.round(data.bytes / 1024 / 1024)} {t("МБ", "MB")}</> : isLoadingError ? "—" : "…"}</p>
          {data && <p>{t(`Android ${data.android} и новее`, `Android ${data.android} va undan yangi`)}</p>}
        </div>
      </div>

      {isLoadingError && <SectionNotice kind="error" message={t("Файл приложения не загрузился", "Ilova fayli yuklanmadi")} onRetry={() => void refetch()} />}
      {data && !data.available && (
        <p className="notice" data-tone="warning" role="status"><RefreshCw size={16} /><span>{t("Файл готовится. Кнопка включится сама через минуту-две.", "Fayl tayyorlanmoqda. Tugma bir-ikki daqiqada o'zi yoqiladi.")}</span></p>
      )}

      {!phone && (
        <div className="app-qr">
          <QrCode text={pageUrl()} alt={t("QR-код со ссылкой на эту страницу", "Ushbu sahifa havolasi QR-kodi")} testId="app-qr" />
          <div>
            <b>{t("Наведите камеру телефона", "Telefon kamerasini tuting")}</b>
            <p>{t("Откроется эта же страница: сотрудник входит под своим логином и нажимает «Скачать».", "Shu sahifa ochiladi: xodim o'z logini bilan kiradi va «Yuklab olish»ni bosadi.")}</p>
            <p className="app-url">{pageUrl()}</p>
          </div>
        </div>
      )}
      <div className="app-acts">
        {phone && !iphone && download}
        {phone && sends && <button type="button" className="neo-btn" onClick={() => void send()} data-testid="app-send"><Send size={16} />{t("Отправить сотрудникам", "Xodimlarga yuborish")}</button>}
        {!phone && <button type="button" className="neo-btn-primary" onClick={() => void copy()} data-testid="app-copy"><Copy size={16} />{t("Скопировать ссылку", "Havolani nusxalash")}</button>}
        {!phone && !iphone && download}
      </div>
    </section>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return <li><i>{n}</i><div><b>{title}</b><p className="set-text">{children}</p></div></li>;
}

function StepsCard({ phone }: { phone: boolean }) {
  const t = useTranslate();
  const { user } = useAuth();
  const field = user?.role === "agent" || user?.role === "merchandiser";
  return (
    <section className="section-card app-card" data-testid="app-steps">
      <h2>{t("Как установить", "Qanday o'rnatiladi")}</h2>
      <ol className="set-steps">
        <Step n={1} title={phone ? t("Нажмите «Скачать»", "«Yuklab olish»ni bosing") : t("Нажмите «Скачать» на телефоне", "Telefonda «Yuklab olish»ni bosing")}>
          {t("Лучше по Wi-Fi. Браузер может предупредить о файле, так он говорит о любом приложении не из Google Play: нажмите «Всё равно скачать».",
             "Wi-Fi orqali yaxshiroq. Brauzer fayl haqida ogohlantirishi mumkin, Google Play'dan bo'lmagan har qanday ilova haqida shunday deydi: «Baribir yuklab olish»ni bosing.")}
        </Step>
        <Step n={2} title={t("Откройте скачанный файл", "Yuklangan faylni oching")}>
          {t("Он в шторке уведомлений или в папке «Загрузки». Телефон попросит разрешить установку из браузера: включите и вернитесь назад.",
             "U bildirishnomalarda yoki «Yuklanmalar» papkasida. Telefon brauzerdan o'rnatishga ruxsat so'raydi: yoqing va orqaga qayting.")}
        </Step>
        <Step n={3} title={t("Нажмите «Установить» или «Обновить»", "«O'rnatish» yoki «Yangilash»ni bosing")}>
          {t("Старое приложение не удаляйте: новое встанет поверх него.", "Eski ilovani o'chirmang: yangisi uning ustiga o'rnatiladi.")}
        </Step>
        <Step n={4} title={field ? t("Включите слежение", "Kuzatuvni yoqing") : t("Агент включает слежение", "Agent kuzatuvni yoqadi")}>
          {t("На главной нажмите «Слежение выключено» и включите «Авто-слежение».", "Bosh sahifada «Kuzatuv o'chirilgan»ni bosing va «Avto-kuzatuv»ni yoqing.")}{" "}
          {field ? t("Без него вас не видно на карте.", "Usiz siz xaritada ko'rinmaysiz.") : t("Без него агента не видно на карте.", "Usiz agent xaritada ko'rinmaydi.")}
        </Step>
      </ol>
      <p className="notice" data-tone="success"><ShieldCheck size={16} /><span>{t("Дальше приложение обновляется само, файл больше не понадобится.", "Keyin ilova o'zi yangilanadi, fayl boshqa kerak bo'lmaydi.")}</span></p>
    </section>
  );
}

function IphoneCard() {
  const t = useTranslate();
  return (
    <section className="section-card app-card app-iphone" data-testid="app-iphone">
      <KpiIcon icon={Share} color="blue" size={44} iconSize={20} />
      <div>
        <h2>{t("На iPhone", "iPhone'da")}</h2>
        <p className="set-text">
          {t("Приложение готовится к выходу в App Store. Пока поставьте на экран сам сайт: откройте его в Safari, нажмите «Поделиться», затем «На экран „Домой“».",
             "Ilova App Store'ga chiqishga tayyorlanmoqda. Hozircha saytning o'zini ekranga qo'ying: uni Safari'da oching, «Ulashish»ni, so'ng «Bosh ekranga»ni bosing.")}
        </p>
      </div>
    </section>
  );
}
