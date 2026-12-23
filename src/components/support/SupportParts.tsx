import type { CSSProperties } from "react";
import { Link } from "react-router";
import { Archive, Check, Headset, LifeBuoy } from "lucide-react";
import { bizDateText } from "@/lib/business-time";

type T = (ru: string, uz: string) => string;

/**
 * Чата в тарифе нет.
 *
 * Не отказ, а рассказ, что это такое и как получить: отказ человек принял бы
 * за поломку. Тариф меняет руководитель — кнопка есть только у него, остальным
 * она вела бы на экран, закрытый по роли.
 */
export function NoSupportChat({ ceo, t }: { ceo: boolean; t: T }) {
  const perks = [
    t("Переписка прямо здесь, без почты и номера обращения", "Shu yerda yozishish — pochtasiz va murojaat raqamisiz"),
    t("Ответ приходит в это же окно и в значок в меню", "Javob shu oynaga va menyudagi belgiga keladi"),
    t("Разговор виден только вам — не всей организации", "Suhbat faqat sizga ko'rinadi — butun tashkilotga emas"),
  ];
  return (
    <section className="report-panel talk-none">
      <span className="icon-tile" aria-hidden><LifeBuoy size={26} /></span>
      <h2>{t("Прямая линия с поддержкой", "Qo'llab-quvvatlash bilan to'g'ridan-to'g'ri aloqa")}</h2>
      <p>
        {t(
          "Переписка с нашей поддержкой прямо здесь, без почты и ожидания, входит в тарифы «Стандарт» и Exclusive.",
          "Bizning qo'llab-quvvatlash xizmatimiz bilan shu yerda, pochtasiz va kutishsiz yozishish «Standart» va Exclusive tariflariga kiradi.",
        )}
      </p>
      <ul>{perks.map(text => <li key={text}><Check size={16} />{text}</li>)}</ul>
      {ceo
        ? <Link to="/billing" className="neo-btn-primary">{t("Посмотреть тарифы", "Tariflarni ko'rish")}</Link>
        : <small>{t("Тариф меняет руководитель организации.", "Tarifni tashkilot rahbari o'zgartiradi.")}</small>}
    </section>
  );
}

/**
 * Пустой разговор. Подсказки подставляют тему в поле ввода и НЕ отправляют её:
 * человек дописывает своими словами, а первый шаг перестаёт быть чистым листом.
 */
export function EmptyThread({ t, onPick }: { t: T; onPick: (text: string) => void }) {
  const topics = [
    t("Не сходится остаток", "Qoldiq to'g'ri kelmayapti"),
    t("Вопрос по оплате", "To'lov bo'yicha savol"),
    t("Ошибка при проведении заказа", "Buyurtmani o'tkazishda xatolik"),
  ];
  return (
    <div className="talk-empty">
      <span className="icon-tile" aria-hidden><Headset size={24} /></span>
      <p><b>{t("Чем помочь?", "Nimada yordam beray?")}</b></p>
      <p>{t("Опишите, что случилось, — чем подробнее, тем быстрее разберёмся.", "Nima bo'lganini yozing — qanchalik batafsil bo'lsa, shunchalik tez hal qilamiz.")}</p>
      <div>{topics.map(text => <button key={text} type="button" className="chat-chip" onClick={() => onPick(text)}>{text}</button>)}</div>
    </div>
  );
}

/**
 * Разговор завершён: кем, когда сотрётся и как это отменить. Тихое удаление
 * через неделю человек прочёл бы как пропажу.
 */
export function ClosedNotice({ by, purgeAt, lang, t }: { by: string | null; purgeAt: Date | null; lang: string; t: T }) {
  const who = by === "silence"
    ? t("Разговор закрылся сам — в нём давно молчали", "Suhbat o'zi yopildi — unda uzoq vaqt yozilmadi")
    : by === "platform"
      ? t("Поддержка отметила вопрос решённым", "Qo'llab-quvvatlash savolni hal qilingan deb belgiladi")
      : t("Вы завершили разговор", "Siz suhbatni yakunladingiz");
  return (
    <div className="talk-closed">
      <Archive size={17} />
      <div>
        <p><b>{who}</b></p>
        <p>
          {purgeAt && `${t("Переписка будет удалена", "Yozishmalar o'chiriladi")} ${bizDateText(purgeAt, lang === "uz" ? "uz" : "ru", { day: "numeric", month: "long" })}. `}
          {t("Напишите ещё раз — разговор продолжится, и удаления не будет.", "Yana yozing — suhbat davom etadi va o'chirilmaydi.")}
        </p>
      </div>
    </div>
  );
}

/** Лицо поддержки: один вид в шапке разговора и у её реплик. */
export function SupportFace({ size = 32 }: { size?: number }) {
  return <span className="icon-tile" style={{ "--tile": "var(--color-primary)", width: size, height: size, borderRadius: Math.round(size / 2.9) } as CSSProperties} aria-hidden><Headset size={Math.round(size / 2)} /></span>;
}
