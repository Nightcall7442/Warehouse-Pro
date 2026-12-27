import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { Loader2, Send, XCircle, CalendarDays, ShoppingCart, Package, AlertTriangle } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { TelegramRules } from "./TelegramRules";
import { TelegramTeam } from "./TelegramTeam";
import { errorText } from "@/lib/error-text";
import { SectionNotice } from "@/components/SectionNotice";
import { KpiIcon } from "@/components/KpiIcon";
import { Field, FieldGroup, SetRow, SetWait } from "./ui";

/** Разметка бота на экране: жирное — жирным. Раньше сводка показывала сам код, «<b>Дайджест…</b>». */
function telegramText(text: string) {
  return text.split(/(<b>[\s\S]*?<\/b>)/).map((part, i) => {
    const plain = part.replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
    return part.startsWith("<b>") ? <b key={i}>{plain}</b> : plain;
  });
}

export function TelegramSettings() {
  const [chatId, setChatId] = useState("");
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { user } = useAuth();
  const statusQ = trpc.telegram.myStatus.useQuery();
  const status = statusQ.data;
  const { data: deepLink } = trpc.telegram.deepLink.useQuery();
  const utils = trpc.useUtils();

  /*
    Проверочная рассылка и сводка за день.

    Обе ручки лежали готовыми и не вызывались ниоткуда. Сводка спрашивается
    только когда её открыли: собирать её на каждый заход в настройки — три
    групповых запроса ради блока, который никто не смотрит.
  */
  const [testText, setTestText] = useState("");
  const [showDigest, setShowDigest] = useState(false);
  const digestQ = trpc.telegram.dailyDigest.useQuery({ lang: lang === "uz" ? "uz" : "ru" }, { enabled: showDigest });
  /*
    Проверка связи говорит, что вышло НА САМОМ ДЕЛЕ.

    Здесь стояло «Отправлено — проверьте телеграм» независимо от исхода. У
    организации, где к боту не подключён никто, это означало: не ушло ничего,
    экран сказал «успешно», и человек шёл искать поломку в Telegram.
  */
  const broadcast = trpc.telegram.testBroadcast.useMutation({
    onSuccess: (r) => {
      const went = [
        r.toSelf ? t("вам", "sizga") : null,
        r.toGroup ? t("в группу", "guruhga") : null,
      ].filter(Boolean);

      if (went.length > 0) {
        return notify.success(t(`Отправлено ${went.join(" и ")}`, `Yuborildi: ${went.join(" va ")}`));
      }
      if (!r.selfLinked && !r.groupLinked) {
        return notify.error(t(
          "Отправлять некуда: ваш Telegram не подключён и группа не связана",
          "Yuborishga joy yo'q: Telegramingiz ulanmagan va guruh bog'lanmagan",
        ));
      }
      notify.error(t(
        "Не доставлено. Откройте бота и нажмите «Запустить» — Telegram не даёт боту написать первым",
        "Yetkazilmadi. Botni ochib «Ishga tushirish»ni bosing",
      ));
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const save   = trpc.telegram.saveChatId.useMutation({
    onSuccess: () => { utils.telegram.myStatus.invalidate(); notify.success(t("Telegram подключён!", "Telegram ulandi!")); },
    onError:   (e) => notify.error(errorText(e)),
  });
  const remove = trpc.telegram.removeChatId.useMutation({
    onSuccess: () => { utils.telegram.myStatus.invalidate(); notify.success(t("Telegram отключён", "Telegram uzildi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  // Готовая ссылка на бота есть не всегда: без неё ручной способ — единственный.
  const manualOnly = !deepLink?.url;

  return (
    <div>
      {/* Ответа нет — подключён ли человек, неизвестно: предлагать подключиться заново нельзя. */}
      {!status ? (
        statusQ.isLoadingError ? <SectionNotice kind="error" message={errorText(statusQ.error)} onRetry={() => void statusQ.refetch()} /> : <SetWait rows={2} />
      ) : status.connected ? (
        <SetRow lead={<KpiIcon icon={Send} color="green" size={42} iconSize={19} />} title={t("Telegram подключён", "Telegram ulangan")} note={<>chat_id: <span className="font-data">{status.chatId}</span></>}>
          <button type="button" onClick={() => remove.mutate()} disabled={remove.isPending} className="row-btn row-btn-danger set-row-off">
            {remove.isPending ? <Loader2 size={16} className="animate-spin" /> : <XCircle size={16} />}{t("Отключить", "Uzish")}
          </button>
        </SetRow>
      ) : (
        <FieldGroup first>
          {!manualOnly && (
            <a href={deepLink.url} target="_blank" rel="noopener noreferrer" className="neo-btn-primary set-btn" data-full="">
              <Send size={17} />{t("Подключить в 1 клик", "1 bosishda ulash")}
            </a>
          )}
          {!manualOnly && <p className="set-hint">{t("Откроется Telegram бот", "Telegram bot ochiladi")}</p>}

          <div className="set-manual" data-only={manualOnly || undefined}>
            <b>{manualOnly ? t("Подключить вручную", "Qo'lda ulash") : t("Или вручную", "Yoki qo'lda")}</b>
            <ol>
              <li>{t("Откройте Telegram → найдите", "Telegramni oching →")} <code>@userinfobot</code></li>
              <li>{t("Нажмите /start — получите свой числовой ID", "/start → raqamli ID olasiz")}</li>
              <li>{t("Вставьте ID ниже и нажмите «Подключить»", "ID-ni quyida kiriting va «Ulash» tugmasini bosing")}</li>
            </ol>
            <div className="set-inline">
              <Field label={t("Ваш Telegram chat ID", "Telegram chat ID")}>
                <input className="neo-input font-data" inputMode="numeric" placeholder={t("Например: 123456789", "Masalan: 123456789")}
                  value={chatId} onChange={e => setChatId(e.target.value.replace(/\D/g, ""))} />
              </Field>
              <button type="button" onClick={() => chatId && save.mutate({ chatId })} disabled={save.isPending || !chatId} className={manualOnly ? "neo-btn-primary" : "neo-btn"}>
                {save.isPending && <Loader2 size={16} className="animate-spin" />}{t("Подключить", "Ulash")}
              </button>
            </div>
          </div>
        </FieldGroup>
      )}

      <FieldGroup title={t("Вы будете получать", "Quyidagilarni olasiz")}>
        <ul className="set-list">
          {/* Список — ровно события из правил ниже; обещать то, чего бот не шлёт, нельзя. */}
          {[
            { Icon: CalendarDays,  text: t("Утром — план визитов и доставок", "Ertalab — tashrif va yetkazish rejasi") },
            { Icon: ShoppingCart,  text: t("Новые заказы и заказы, ждущие подтверждения", "Yangi va tasdiqlashni kutayotgan buyurtmalar") },
            { Icon: Package,       text: t("Доставлен / не доставлен, недостача при сборке", "Yetkazildi / yetkazilmadi, yig'ishda kamomad") },
            { Icon: AlertTriangle, text: t("Низкий остаток, просроченные долги, вечерняя сводка", "Kam qoldiq, muddati o'tgan qarzlar, kechki hisobot") },
          ].map(({ Icon, text }) => <li key={text}><Icon size={17} />{text}</li>)}
        </ul>
      </FieldGroup>

      {/*
        Проверка и сводка — только директору: обе трогают организацию целиком.

        Обе ручки были написаны и не вызывались ниоткуда. «Проверить» отвечает
        на единственный вопрос, который человек задаёт после настройки: дошло
        или нет. Без неё ответ приходил случайным событием через день.
      */}
      {user?.role === "ceo" && (
        <FieldGroup title={t("Проверить и посмотреть", "Tekshirish va ko'rish")}>
          <div className="set-inline">
            <Field label={t("Текст проверочного сообщения", "Sinov xabari matni")}>
              <input className="neo-input" value={testText} onChange={e => setTestText(e.target.value)} />
            </Field>
            <button type="button" className="neo-btn" disabled={broadcast.isPending}
              onClick={() => {
                const text = testText.trim();
                if (!text) return notify.error(t("Напишите текст", "Matn yozing"));
                broadcast.mutate({ message: text });
              }}>
              {t("Отправить проверку", "Sinov yuborish")}
            </button>
          </div>

          <div className="set-acts">
            <button type="button" className="neo-btn" aria-expanded={showDigest} onClick={() => setShowDigest(v => !v)}>
              {showDigest
                ? t("Скрыть сводку за день", "Kunlik hisobotni yashirish")
                : t("Показать сводку за день", "Kunlik hisobotni ko'rsatish")}
            </button>
          </div>
          {showDigest && (
            digestQ.isLoadingError ? (
              <p className="set-hint" data-tone="danger">{t("Не удалось собрать сводку", "Hisobotni yig'ib bo'lmadi")}</p>
            ) : digestQ.isLoading ? <SetWait rows={3} /> : (
              /*
                Показывается ровно тот текст, который уходит в телеграм, —
                не пересобранный из чисел. Иначе экран говорил бы одно, а
                сообщение приходило другое, и проверить это было бы нечем.
              */
              <pre className="set-digest">{telegramText(digestQ.data?.text ?? "")}</pre>
            )
          )}
        </FieldGroup>
      )}

      {/* Кому что приходит — только директору: это настройка организации, а не
          личная. Остальные видят выше, что придёт лично им. */}
      {user?.role === "ceo" && (
        <>
          {/*
            Подключение сотрудников стоит ПЕРЕД правилами рассылки.

            Правила отвечают на «кому что приходит», но пока человек не
            подключён, ему не приходит ничего — и настройка правил для него
            бессмысленна. Сперва подключить, потом настраивать.
          */}
          <TelegramTeam />
          <TelegramRules />
        </>
      )}
    </div>
  );
}
