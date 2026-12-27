import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Archive, ArrowLeft, Check, CheckCheck, Clock3, Inbox, Loader2, Send, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ConfirmDialog";
import { useIsMobile } from "@/hooks/use-mobile";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { buildThread } from "@/lib/chat-thread";
import { Empty, Failed, Loading, PlanPill } from "@/components/superadmin/console/ui";
import { errorText } from "@/lib/error-text";
import { bizDateText, bizTimeText } from "@/lib/business-time";

/**
 * Обращения в поддержку — сторона платформы.
 *
 * ── Почему список и разговор рядом ──────────────────────────────────────────
 *
 * Поддержка работает очередью: посмотреть, кто ждёт дольше всех, ответить,
 * вернуться к списку. Отдельная страница на каждый разговор заставляла бы
 * ходить туда-обратно и терять место в очереди.
 *
 * ── Порядок ─────────────────────────────────────────────────────────────────
 *
 * Сначала те, где ждут ответа. Сортировка только по свежести уводила бы вниз
 * молчащий разговор с непрочитанным вопросом — ровно потому, что на него не
 * ответили.
 *
 * ── Оформление ──────────────────────────────────────────────────────────────
 *
 * Разговор разбирается тем же расчётом, что и у клиента (src/lib/chat-thread),
 * и рисуется теми же классами (.talk-*). Иначе одна и та же переписка выглядела
 * бы у поддержки и у клиента по-разному — вплоть до «Вчера» против «Сегодня» на
 * одном и том же сообщении.
 */
export function SupportInbox() {
  const utils = trpc.useUtils();
  const phone = useIsMobile();
  const { confirm, dialog } = useConfirm();
  /*
    Открытый разговор — в адресе (?thread=организация-человек), а не в
    состоянии: на телефоне список и разговор — два экрана, и «назад» в
    браузере должен возвращать к очереди, а не уводить из раздела.
  */
  const [params, setParams] = useSearchParams();
  const threadKey = /^(\d+)-(\d+)$/.exec(params.get("thread") ?? "");
  const setOpenThread = (t: { tenantId: number; userId: number } | null) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (t) next.set("thread", `${t.tenantId}-${t.userId}`); else next.delete("thread");
    return next;
  }, { replace: !t });
  const [draft, setDraft] = useState("");
  const well = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const inboxQ = trpc.support.inbox.useQuery(undefined, {
    // Поддержка держит этот экран открытым, а обращения приходят без спроса:
    // живого события у неё нет — она сидит вне организации.
    refetchInterval: 20_000,
  });
  const { data: threads, isLoading } = inboxQ;

  const list = threads ?? [];
  const openRow = threadKey
    ? list.find(t => t.tenantId === Number(threadKey[1]) && t.userId === Number(threadKey[2]))
    : undefined;
  const openThread = threadKey ? {
    tenantId: Number(threadKey[1]), userId: Number(threadKey[2]),
    name: openRow?.userName ?? "…", tenant: openRow?.tenantName ?? "", plan: openRow?.plan ?? "trial",
  } : null;

  const threadQ = trpc.support.threadOf.useQuery(
    openThread ? { tenantId: openThread.tenantId, userId: openThread.userId } : { tenantId: 0, userId: 0 },
    { enabled: !!openThread, refetchInterval: openThread ? 15_000 : false },
  );
  const thread = threadQ.data;

  const markRead = trpc.support.markThreadRead.useMutation({
    onSuccess: () => utils.support.inbox.invalidate(),
  });
  const reply = trpc.support.reply.useMutation({
    onSuccess: () => {
      setDraft("");
      utils.support.threadOf.invalidate();
      utils.support.inbox.invalidate();
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const closeIt = trpc.support.closeThread.useMutation({
    onSuccess: () => utils.support.inbox.invalidate(),
    onError: (e) => notify.error(errorText(e)),
  });

  /*
    Стереть немедленно, не дожидаясь недельного срока.

    Нужно для случая, когда ждать нельзя: человек прислал в чат номер карты,
    паспорт или пароль. Возврата нет — отсюда подтверждение, и оно называет
    последствие прямо, а не спрашивает «вы уверены?».
  */
  const purge = trpc.support.purgeNow.useMutation({
    onSuccess: (r) => {
      setOpenThread(null);
      utils.support.inbox.invalidate();
      utils.support.threadOf.invalidate();
      notify.success(`Переписка стёрта: ${r.messages} сообщ.`);
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const askAndPurge = async () => {
    if (!openThread) return;
    const ok = await confirm({
      title: "Стереть переписку?",
      message: `Все сообщения этого разговора — ${openThread.name}, ${openThread.tenant} — будут удалены сразу и без возврата. Останется только запись о том, что разговор был.`,
      confirmText: "Стереть",
      danger: true,
    });
    if (ok) purge.mutate({ tenantId: openThread.tenantId, userId: openThread.userId });
  };

  // Открыли разговор — обращения этого человека прочитаны.
  useEffect(() => {
    if (openThread) markRead.mutate({ tenantId: openThread.tenantId, userId: openThread.userId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openThread?.tenantId, openThread?.userId]);

  const messages = useMemo(() => thread?.messages ?? [], [thread?.messages]);
  const pending = reply.isPending ? (reply.variables?.body ?? "") : "";

  // Пока очередь грузится, окна ещё нет — поэтому и она в ключе.
  useStickToBottom(well, `${isLoading}:${threadKey?.[0] ?? ""}:${messages.length}:${pending}`);

  // Поле ответа растёт по тексту: ответ поддержки редко умещается в две строки,
  // а набирать его в щёлку с прокруткой — верный способ не перечитать перед
  // отправкой. Потолок держит CSS (.chat-input).
  const fit = useCallback(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useEffect(fit, [draft, fit]);

  const closedAt = openRow?.closedAt ? new Date(openRow.closedAt) : null;
  const rows = useMemo(() => buildThread(messages, new Date()), [messages]);

  const send = () => {
    const body = draft.trim();
    if (!body || !openThread || reply.isPending) return;
    reply.mutate({ tenantId: openThread.tenantId, userId: openThread.userId, body });
  };

  return (
    <div data-testid="support-inbox">
      {isLoading ? <Loading /> : inboxQ.isLoadingError ? <Failed q={inboxQ} /> : list.length === 0 ? (
        <div className="section-card"><Empty icon={Inbox} title="Пока никто не писал" hint="Чат есть у пробных, на «Стандарте» и «Эксклюзиве»." /></div>
      ) : (
        /*
          Компьютер — очередь и разговор рядом. Телефон — два экрана: очередь,
          а по нажатию разговор во всю ширину со стрелкой «к очереди»; рядом
          на 390 точках они не помещались, и страница ехала вбок.
        */
        <div className="inbox" data-open={openThread ? "" : undefined}>
          {/* ── Очередь ─────────────────────────────────────────────────── */}
          <div className="inbox-list premium-scrollbar" data-testid="support-queue">
            {list.map(t => {
              const active = openThread?.tenantId === t.tenantId && openThread?.userId === t.userId;
              return (
                <button key={`${t.tenantId}:${t.userId}`} type="button" className="inbox-row" data-testid="support-thread-row"
                  aria-current={active || undefined} data-wait={t.unread > 0 || undefined}
                  onClick={() => setOpenThread({ tenantId: t.tenantId, userId: t.userId })}>
                  <Face name={t.userName} />
                  <b>{t.userName}</b>
                  <time>{ago(new Date(t.lastAt))}</time>
                  <small>{t.tenantName}</small>
                  {/* Сколько вопросов без ответа. Ноль не рисуется: пустой
                      кружок в каждой строке — шум, а не сведения. */}
                  {t.unread > 0 && <i aria-label={`Без ответа: ${t.unread}`}>{t.unread}</i>}
                  <p>{t.lastFromPlatform ? "Вы: " : ""}{t.lastMessage}</p>
                  <div>
                    <PlanPill plan={t.plan} />
                    <span>{labelled(ROLE_LABEL, t.userRole)}</span>
                    {/* Завершённые видно сразу: браться за них незачем, а
                        через неделю от них останется только счёт. */}
                    {t.closedAt && <span data-end=""><Archive size={13} />{t.closedBy === "silence" ? "молчит" : "завершён"}</span>}
                  </div>
                </button>
              );
            })}
          </div>

          {/* ── Разговор ────────────────────────────────────────────────── */}
          <section className="neo-card neo-card-static support-thread inbox-talk" data-testid="support-thread">
            {!openThread ? (
              <div className="chat-well inbox-none"><Empty icon={Inbox} title="Выберите обращение слева" /></div>
            ) : (
              <>
                <div className="talk-head">
                  <button type="button" onClick={() => setOpenThread(null)} aria-label="К очереди" className="md:hidden neo-btn-icon flex-shrink-0" style={{ width: 44, height: 44, borderRadius: 14 }}>
                    <ArrowLeft size={18} />
                  </button>
                  <Face name={openThread.name} />
                  <div><b>{openThread.name}</b><small>{openThread.tenant}</small></div>
                  <span className="hidden lg:inline-flex"><PlanPill plan={openThread.plan} /></span>
                  {/* Завершить может и поддержка, и клиент. Здесь это «вопрос
                      решён»: тексты сотрутся через неделю сами. */}
                  {!closedAt && (
                    <button type="button" className="row-btn tap" disabled={closeIt.isPending} aria-label="Завершить разговор" title="Завершить разговор"
                      onClick={() => closeIt.mutate({ tenantId: openThread.tenantId, userId: openThread.userId })}>
                      {closeIt.isPending ? <Loader2 size={16} className="animate-spin" /> : <Archive size={16} />}
                      <span className="hidden lg:inline">Завершить</span>
                    </button>
                  )}
                  <button type="button" className="row-btn row-btn-danger tap" disabled={purge.isPending} onClick={() => void askAndPurge()}
                    aria-label="Стереть переписку" title="Стереть переписку без возврата">
                    {purge.isPending ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                  </button>
                </div>

                <div ref={well} className="chat-well premium-scrollbar talk-well">
                  {/* Пустое окно при сбое читалось бы как «человек ничего не писал». */}
                  {threadQ.isLoadingError && <Failed q={threadQ} bare />}
                  {rows.map(row => {
                    if (row.kind === "day") {
                      return <div key={row.key} className="chat-day">{row.when === "today" ? "Сегодня" : row.when === "yesterday" ? "Вчера" : dayName(row.at)}</div>;
                    }
                    const m = row.msg;
                    // Здесь «моё» — это реплика платформы: экран смотрит поддержка.
                    const mine = m.fromPlatform;
                    return (
                      <div key={row.key} className="talk-line" data-mine={mine || undefined} data-first={row.first || undefined}>
                        {/* Лицо и пузырь — в одной строке внутри столбика:
                            иначе лицо равняется по строке времени, а не по
                            реплике, к которой относится. */}
                        <div className="chat-stack">
                          <div className="talk-say">
                            {!mine && (row.first ? <Face name={openThread.name} /> : <i />)}
                            <div className={["chat-bubble", mine ? "chat-bubble-mine" : "chat-bubble-theirs", row.last ? (mine ? "chat-bubble-tail-right" : "chat-bubble-tail-left") : ""].join(" ")}>
                              {m.body}
                            </div>
                          </div>
                          {row.last && (
                            <p className="talk-time">
                              <span>{time(row.at)}</span>
                              {/* Прочитал ли клиент наш ответ. Отметка уже
                                  ставилась в базе и никуда не выводилась. */}
                              {mine && (m.readAt ? <CheckCheck size={14} data-read="" /> : <Check size={14} />)}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {pending && (
                    <div className="talk-line" data-mine="" data-first="">
                      <div className="chat-stack">
                        <div className="chat-bubble chat-bubble-mine chat-bubble-tail-right chat-bubble-pending">{pending}</div>
                        <p className="talk-time"><Clock3 size={13} /><span>Отправляется</span></p>
                      </div>
                    </div>
                  )}
                </div>

                {closedAt && (
                  <div className="talk-closed">
                    <Archive size={17} />
                    <div>
                      <p><b>Разговор завершён {dayName(closedAt)}{openRow?.closedBy === "silence" ? " — молчанием" : ""}</b></p>
                      <p>Переписка сотрётся {dayName(new Date(closedAt.getTime() + 7 * 86_400_000))}. Ответ откроет разговор заново и отменит стирание.</p>
                    </div>
                  </div>
                )}

                <div className="talk-write">
                  <div>
                    <textarea ref={field} value={draft} onChange={e => setDraft(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
                      placeholder="Ответить…" rows={1} maxLength={4000} className="chat-input" />
                    <button type="button" onClick={send} disabled={!draft.trim() || reply.isPending} aria-label="Отправить ответ" className="neo-btn-primary talk-send">
                      {reply.isPending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
                      {!phone && "Ответить"}
                    </button>
                  </div>
                  {!phone && <p><span>Ctrl + Enter — отправить</span></p>}
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {dialog}
    </div>
  );
}

// ── Мелочи ──────────────────────────────────────────────────────────────────

/** Две буквы имени: фотографий нет, а по безымянным кружкам взгляд по очереди не ведётся. */
function Face({ name }: { name: string }) {
  const letters = name.trim().split(/\s+/).slice(0, 2).map(w => w[0] ?? "").join("").toUpperCase() || "?";
  return <span className="wage-face" aria-hidden>{letters}</span>;
}

const time = (d: Date) => bizTimeText(d, "ru", { hour: "2-digit", minute: "2-digit" });
const dayName = (d: Date) => bizDateText(d, "ru", { day: "numeric", month: "long" });

/**
 * Давность в списке очереди.
 *
 * Поддержке важно «сколько уже ждут», а не «когда именно написали»: полная дата
 * в каждой строке заставляла бы считать разницу в уме на каждом обращении.
 */
function ago(at: Date): string {
  const min = Math.round((Date.now() - at.getTime()) / 60_000);
  if (!Number.isFinite(min) || min < 1) return "только что";
  if (min < 60) return `${min} мин`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} ч`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} дн` : bizDateText(at, "ru", { day: "2-digit", month: "2-digit" });
}
