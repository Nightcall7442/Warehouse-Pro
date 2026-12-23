import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Archive, Check, CheckCheck, Clock3, Loader2, Send } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { buildThread } from "@/lib/chat-thread";
import { errorText } from "@/lib/error-text";
import { bizDateText, bizTimeText } from "@/lib/business-time";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { ClosedNotice, EmptyThread, NoSupportChat, SupportFace } from "@/components/support/SupportParts";

/**
 * Чат с поддержкой платформы. Есть у «Стандарта», пробного и Exclusive; на
 * остальных прежних тарифах экран рассказывает, что это и как получить, — отказ
 * человек принял бы за поломку.
 *
 * Как устроен разговор:
 *   • реплики собираются в группы (src/lib/chat-thread.ts) — имя и лицо у
 *     первой, время и хвостик у последней, у остальных ничего;
 *   • сутки разделены, у своей реплики видно, прочитана ли она;
 *   • отправленное показывается сразу, приглушённым, а не после ответа сервера;
 *   • окно разговора — по высоте экрана: поле ввода всегда под рукой, а не в
 *     конце длинной страницы.
 */
export default function Support() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();
  const { user } = useAuth();
  const utils = trpc.useUtils();

  const [draft, setDraft] = useState("");
  const well = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const { data, isLoading, isLoadingError, refetch } = trpc.support.thread.useQuery(undefined, {
    // Ответ приходит живым событием, но опрос раз в полминуты страхует случай,
    // когда поток событий оборвался и переподключиться ещё не успел.
    refetchInterval: 30_000,
  });

  const send = trpc.support.send.useMutation({
    onSuccess: () => { setDraft(""); utils.support.thread.invalidate(); utils.support.unread.invalidate(); },
    onError: (e) => notify.error(errorText(e)),
  });
  const markRead = trpc.support.markRead.useMutation({
    onSuccess: () => utils.support.unread.invalidate(),
  });
  const close = trpc.support.close.useMutation({
    onSuccess: () => { utils.support.thread.invalidate(); utils.support.unread.invalidate(); },
    onError: (e) => notify.error(errorText(e)),
  });

  const available = data?.available ?? false;
  const messages = useMemo(() => data?.messages ?? [], [data?.messages]);

  /*
    Разговор завершён — своей рукой, поддержкой или сам после молчания.

    Экран при этом не запирается: поле ввода остаётся, и новое сообщение
    открывает разговор заново. Запертый экран заставлял бы искать кнопку
    «открыть заново» там, где достаточно просто написать.
  */
  const closedAt = data?.closedAt ? new Date(data.closedAt) : null;
  const purgeAt = data?.purgeAt ? new Date(data.purgeAt) : null;
  const closedBy = data?.closedBy ?? null;

  // Открыли экран — значит прочитали. Отметка ставится один раз на порцию
  // непрочитанного, а не на каждую отрисовку.
  const unread = data?.unread ?? 0;
  useEffect(() => {
    if (available && unread > 0) markRead.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, unread]);

  /*
    Разговор всегда открывается на последней реплике.

    useLayoutEffect, а не useEffect: обычный сработал бы после того, как браузер
    уже нарисовал кадр, и при каждом входе на экран было бы видно, как переписка
    дёргается снизу вверх. Крутим само окно: scrollIntoView двигал ещё и страницу.
  */
  const pending = send.isPending ? (send.variables?.body ?? "") : "";
  useLayoutEffect(() => {
    if (well.current) well.current.scrollTop = well.current.scrollHeight;
  }, [messages.length, pending]);

  /*
    Поле растёт по тексту.

    Жёсткие две строки означали, что длинное обращение — а в поддержку пишут
    именно длинные — набирается в щёлку с прокруткой и не перечитывается перед
    отправкой. Потолок держит CSS (.chat-input, max-height), поэтому здесь
    достаточно сбросить высоту и взять фактическую.
  */
  const fit = useCallback(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useEffect(fit, [draft, fit]);

  const submit = () => {
    const body = draft.trim();
    if (!body || send.isPending) return;
    send.mutate({ body });
  };

  const prefill = (text: string) => {
    setDraft(text);
    field.current?.focus();
  };

  const rows = useMemo(() => buildThread(messages, new Date()), [messages]);

  // Последнее слово наше и ответа ещё нет — единственное состояние ожидания,
  // которое мы знаем наверняка. Выдумывать «поддержка в сети» не из чего.
  const last = messages[messages.length - 1];
  const awaiting = Boolean(last && !last.fromPlatform) || send.isPending;

  const time = (d: Date) => bizTimeText(d, lang === "uz" ? "uz" : "ru", { hour: "2-digit", minute: "2-digit" });
  const dayName = (d: Date) => bizDateText(d, lang === "uz" ? "uz" : "ru", { day: "numeric", month: "long" });

  const title = t("Поддержка", "Qo'llab-quvvatlash");
  const own = t("Разговор виден только вам", "Suhbat faqat sizga ko'rinadi");

  // Не ответил сервер — это не «чужой тариф»: раньше на обрыве связи платящий клиент видел рекламу.
  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  if (!isLoading && !available) {
    return (
      <div className="page-stack talk-page">
        <PageHead quiet title={title} />
        <NoSupportChat ceo={user?.role === "ceo"} t={t} />
      </div>
    );
  }

  return (
    <div className="page-stack talk-page">
      <PageHead quiet title={title} subtitle={<>{own}{user?.name ? ` · ${user.name}` : ""}</>} />

      <section className="neo-card neo-card-static talk-box">
        {/* ── Состояние разговора ─────────────────────────────────────────── */}
        <div className="talk-head">
          <SupportFace size={36} />
          <p>
            {awaiting && !closedAt && <i className="chat-waiting-dot" />}
            {closedAt
              ? t("Разговор завершён", "Suhbat yakunlandi")
              : awaiting
                ? t("Ждём ответа поддержки", "Qo'llab-quvvatlash javobini kutmoqdamiz")
                : t("Пишите прямо здесь — ответим в это же окно", "Shu yerda yozing — javob shu oynaga keladi")}
          </p>
          {/* Завершить может и клиент, и поддержка; у пустого разговора завершать нечего. */}
          {!closedAt && messages.length > 0 && (
            <button type="button" className="row-btn tap" onClick={() => close.mutate()} disabled={close.isPending}>
              {close.isPending ? <Loader2 size={15} className="animate-spin" /> : <Archive size={15} />}
              {t("Завершить", "Yakunlash")}
            </button>
          )}
        </div>

        {/* ── Разговор ────────────────────────────────────────────────────── */}
        <div ref={well} className="chat-well premium-scrollbar talk-well">
          {isLoading ? (
            <p className="talk-wait"><Loader2 size={16} className="animate-spin" />{t("Загрузка…", "Yuklanmoqda…")}</p>
          ) : rows.length === 0 && !pending ? (
            <EmptyThread t={t} onPick={prefill} />
          ) : (
            rows.map(row => {
              if (row.kind === "day") {
                return (
                  <div key={row.key} className="chat-day">
                    {row.when === "today" ? t("Сегодня", "Bugun") : row.when === "yesterday" ? t("Вчера", "Kecha") : dayName(row.at)}
                  </div>
                );
              }

              const m = row.msg;
              const mine = !m.fromPlatform;
              return (
                <div key={row.key} className="talk-line" data-mine={mine || undefined} data-first={row.first || undefined}>
                  {/* Лицо и пузырь — в одной строке внутри столбика: иначе лицо равнялось по строке времени. */}
                  <div className="chat-stack">
                    {/* Кто ответил: у поддержки это живой человек. */}
                    {!mine && row.first && m.authorName && <b>{m.authorName}</b>}
                    <div className="talk-say">
                      {!mine && (row.first ? <SupportFace size={30} /> : <i />)}
                      <div className={["chat-bubble", mine ? "chat-bubble-mine" : "chat-bubble-theirs", row.last ? (mine ? "chat-bubble-tail-right" : "chat-bubble-tail-left") : ""].join(" ")}>
                        {m.body}
                      </div>
                    </div>
                    {/* Время и «прочитано» — у последней реплики группы. */}
                    {row.last && (
                      <p className="talk-time">
                        <span>{time(row.at)}</span>
                        {mine && (m.readAt ? <CheckCheck size={14} data-read="" /> : <Check size={14} />)}
                      </p>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {/* Отправляемое сообщение — сразу, не дожидаясь ответа сервера. */}
          {pending && (
            <div className="talk-line" data-mine="" data-first="">
              <div className="chat-stack">
                <div className="chat-bubble chat-bubble-mine chat-bubble-tail-right chat-bubble-pending">{pending}</div>
                <p className="talk-time"><Clock3 size={13} /><span>{t("Отправляется", "Yuborilmoqda")}</span></p>
              </div>
            </div>
          )}
        </div>

        {closedAt && <ClosedNotice by={closedBy} purgeAt={purgeAt} lang={lang} t={t} />}

        {/* ── Ввод ────────────────────────────────────────────────────────── */}
        <div className="talk-write">
          <div>
            <textarea
              ref={field}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }}
              placeholder={t("Опишите, что случилось…", "Nima bo'lganini yozing…")}
              rows={1}
              maxLength={4000}
              className="chat-input"
            />
            <button type="button" onClick={submit} disabled={!draft.trim() || send.isPending} aria-label={t("Отправить", "Yuborish")} className="neo-btn-primary talk-send">
              {send.isPending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              {!phone && t("Отправить", "Yuborish")}
            </button>
          </div>
          <p>
            <span>{phone ? own : t("Ctrl + Enter — отправить", "Ctrl + Enter — yuborish")}</span>
            {/* Счётчик — у предела: пока до него далеко, это цифра ни о чём. */}
            {draft.length > 3600 && <span data-full={draft.length >= 4000 || undefined}>{draft.length} / 4000</span>}
          </p>
        </div>
      </section>
    </div>
  );
}
