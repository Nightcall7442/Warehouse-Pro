import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { Copy, Check, BellRing, Unlink, Link2, Users, X } from "lucide-react";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { KpiIcon } from "@/components/KpiIcon";
import { Field, FieldGroup, SetRow, SetWait } from "./ui";
import { errorText } from "@/lib/error-text";
import { SectionNotice } from "@/components/SectionNotice";

/**
 * Подключение сотрудников к Telegram — то, чего директору не хватало.
 *
 * ── Чего не хватало ─────────────────────────────────────────────────────────
 *
 * Подключиться к боту сотрудник может только САМ: ссылка подписана его
 * идентификатором и живёт четверть часа. Это правильно — иначе пересланная
 * ссылка стала бы способом читать чужие уведомления.
 *
 * Но из этого следовало неудобное: директор, подключивший организацию, не мог
 * узнать ничего. Ни кто уже подключился, ни кому напомнить. Уведомления
 * уходили половине людей, и почему именно этой половине — было не выяснить.
 *
 * ── Два ответа, и второй важнее ─────────────────────────────────────────────
 *
 * Первый — список: видно, кто подключён, и можно напомнить остальным.
 *
 * Второй — ОБЩАЯ ГРУППА. Уговаривать двадцать человек проделать настройку по
 * одному не выходит никогда; вместо этого директор заводит чат, добавляет туда
 * бота и вставляет код. Дальше рабочие события видит вся смена, включая тех,
 * кто ничего не настраивал.
 *
 * Личное в группу не уходит: зарплата и персональные задачи адресованы одному
 * человеку, и в общем чате это разглашение, а не удобство.
 */
export function TelegramTeam() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();

  const team = trpc.telegram.teamStatus.useQuery();
  const group = trpc.telegram.groupStatus.useQuery();
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = trpc.telegram.groupCode.useQuery(undefined, { enabled: showCode });

  const remind = trpc.telegram.remindToConnect.useMutation({
    onSuccess: (r) =>
      notify.success(
        r.sent === 0
          ? t("Напоминать некому — подключены все", "Eslatadigan odam yo'q — hammasi ulangan")
          : t(`Напоминание отправлено: ${r.sent}`, `Eslatma yuborildi: ${r.sent}`),
      ),
    onError: (e) => notify.error(errorText(e)),
  });

  /*
    Подключение сотрудника директором — по его номеру в Telegram.

    Личная ссылка требует, чтобы человек сам зашёл в приложение и нажал
    кнопку. Половина смены этого не сделает никогда: агент работает с
    телефона, в настройки веба не заходит. Номер сотрудник узнаёт у самого
    бота: нажал «Запустить» — бот ответил номером, — и пересылает директору.
    В списке участников группы номера не видно: Telegram его не показывает.

    Ответ приходит РАЗНЫЙ, и это важнее удобства: пока человек не нажал
    «Запустить» в самом боте, Telegram не даёт боту написать первым. Тогда
    запись остаётся, а доставки нет — и сказать об этом надо сразу, иначе
    директор считает, что подключил, а человек не получает ничего.
  */
  const [editing, setEditing] = useState<number | null>(null);
  const [idInput, setIdInput] = useState("");

  const setChat = trpc.telegram.setUserChatId.useMutation({
    onSuccess: (r) => {
      utils.telegram.teamStatus.invalidate();
      setEditing(null);
      setIdInput("");
      if (!r.linked) return notify.success(t("Отвязано", "Uzildi"));
      if (r.delivered) return notify.success(t("Подключено — сообщение дошло", "Ulandi — xabar yetdi"));
      notify.error(t(
        "Записано, но сообщение не дошло: сотрудник ещё не нажал «Запустить» в боте",
        "Yozildi, lekin xabar yetmadi: xodim botda «Ishga tushirish»ni bosmagan",
      ));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const unlink = trpc.telegram.unlinkGroup.useMutation({
    onSuccess: () => {
      utils.telegram.groupStatus.invalidate();
      notify.success(t("Группа отключена", "Guruh uzildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const rows = team.data ?? [];
  const connected = rows.filter(r => r.connected);
  const pending = rows.filter(r => !r.connected);

  return (
    <>
      {/* ── Общий чат смены ─────────────────────────────────────────────── */}
      <FieldGroup title={t("Группа сотрудников", "Xodimlar guruhi")}
        note={t(
          "Подключать людей по одному не нужно. Заведите чат в Telegram, добавьте туда бота и вставьте код — рабочие события увидит вся смена. Личное (зарплата, свои задачи) в общий чат не уходит.",
          "Odamlarni bittalab ulash shart emas. Telegramda chat yarating, botni qo'shing va kodni joylang — ish hodisalarini butun smena ko'radi. Shaxsiy narsalar umumiy chatga bormaydi.",
        )}>
        {group.isLoadingError ? (
          <SectionNotice kind="error" message={errorText(group.error)} onRetry={() => void group.refetch()} />
        ) : !group.data ? <SetWait rows={1} /> : group.data.linked ? (
          <SetRow lead={<KpiIcon icon={Users} color="green" size={42} iconSize={19} />} title={group.data.title || t("Группа подключена", "Guruh ulangan")} note={t("События приходят в этот чат", "Hodisalar shu chatga keladi")}>
            <button type="button" className="row-btn" disabled={unlink.isPending} onClick={() => unlink.mutate()}>
              <Unlink size={16} />{t("Отключить", "Uzish")}
            </button>
          </SetRow>
        ) : !showCode && (
          <button type="button" className="neo-btn set-btn" data-full="" onClick={() => setShowCode(true)}>
            {t("Получить код для группы", "Guruh uchun kod olish")}
          </button>
        )}

        {showCode && group.data?.linked === false && (code.isLoadingError ? (
          <SectionNotice kind="error" message={errorText(code.error)} onRetry={() => void code.refetch()} />
        ) : code.isLoading ? <SetWait rows={3} /> : (
          <div className="set-manual" data-only="">
            <ol>
              <li>{t("Создайте группу в Telegram и добавьте в неё сотрудников", "Telegramda guruh yarating va xodimlarni qo'shing")}</li>
              <li>{t("Добавьте туда бота Warehouse Pro", "Warehouse Pro botini qo'shing")}</li>
              <li>{t("Отправьте в группе:", "Guruhga yuboring:")}</li>
            </ol>
            <p className="set-secret" data-left="">/link {code.data?.code}</p>
            <div className="set-acts">
              <button type="button" className="neo-btn"
                onClick={() => {
                  navigator.clipboard.writeText(`/link ${code.data?.code ?? ""}`)
                    .then(() => { setCopied(true); notify.success(t("Скопировано", "Nusxalandi")); })
                    .catch(() => notify.error(t("Скопируйте вручную", "Qo'lda nusxalang")));
                }}>
                {copied ? <Check size={16} /> : <Copy size={16} />}{t("Скопировать", "Nusxalash")}
              </button>
            </div>
            <p className="set-hint">
              {t(
                `Код действует ${code.data?.minutes ?? 15} минут. Он даёт право слать события организации в тот чат, куда его вставят, — не пересылайте его посторонним.`,
                `Kod ${code.data?.minutes ?? 15} daqiqa amal qiladi. Uni begonalarga yubormang.`,
              )}
            </p>
          </div>
        ))}
      </FieldGroup>

      {/* ── Кто подключён лично ─────────────────────────────────────────── */}
      <FieldGroup title={t("Сотрудники", "Xodimlar")}
        note={rows.length > 0 && t(`Подключены ${connected.length} из ${rows.length}`, `${rows.length} dan ${connected.length} ulangan`)}
        aside={pending.length > 0 && (
          <button type="button" className="row-btn" disabled={remind.isPending} onClick={() => remind.mutate()}>
            <BellRing size={15} />{t("Напомнить неподключённым", "Ulanmaganlarga eslatish")}
          </button>
        )}>
        {team.isLoadingError ? (
          <SectionNotice kind="error" message={errorText(team.error)} onRetry={() => void team.refetch()} />
        ) : !team.data ? <SetWait rows={3} /> : rows.length === 0 ? (
          <p className="set-hint">{t("Сотрудников нет", "Xodimlar yo'q")}</p>
        ) : rows.map(r => (
          <div key={r.id} className="set-person">
            <SetRow title={r.name} note={labelled(ROLE_LABEL, r.role, lang)}
              badge={<span className="state-pill" data-ok={r.connected ? "" : undefined}>{r.connected ? t("подключён", "ulangan") : t("не подключён", "ulanmagan")}</span>}>
              <button type="button" className="row-btn" aria-expanded={editing === r.id}
                aria-label={t(`Telegram сотрудника: ${r.name}`, `Xodim Telegrami: ${r.name}`)}
                onClick={() => {
                  setEditing(editing === r.id ? null : r.id);
                  setIdInput("");
                }}>
                {r.connected ? <X size={17} /> : <Link2 size={17} />}
              </button>
            </SetRow>

            {editing === r.id && (r.connected ? (
              <div className="set-sub">
                <button type="button" className="neo-btn" disabled={setChat.isPending} onClick={() => setChat.mutate({ userId: r.id, chatId: "" })}>
                  {t("Отвязать Telegram", "Telegramni uzish")}
                </button>
              </div>
            ) : (
              <div className="set-sub">
                <div className="set-inline">
                  {/*
                    «Telegram ID», а не «номер»: под номером человек понимает
                    телефон и вписывает его — а это другое число, и подключение
                    молча не сработает.
                  */}
                  <Field label={t("Telegram ID сотрудника", "Xodimning Telegram ID'si")}>
                    <input className="neo-input font-data" inputMode="numeric" placeholder={t("Не телефон, только цифры", "Telefon emas, faqat raqamlar")}
                      value={idInput} onChange={e => setIdInput(e.target.value.replace(/\D/g, ""))} />
                  </Field>
                  <button type="button" className="neo-btn" disabled={setChat.isPending || idInput.length < 5} onClick={() => setChat.mutate({ userId: r.id, chatId: idInput })}>
                    {t("Подключить", "Ulash")}
                  </button>
                </div>
                {/*
                  Сказано прямо, а не мелким шрифтом внизу: без этого шага
                  доставки не будет, и директор решит, что сломалось у нас.
                */}
                <p className="set-hint">
                  {t(
                    "Где взять: сотрудник открывает бота и нажимает «Запустить» — бот в ответ пишет его Telegram ID. Пусть перешлёт это сообщение вам. Это не номер телефона. Пока он не нажал «Запустить», Telegram не даёт боту написать первым.",
                    "Qayerdan olish: xodim botni ochib «Ishga tushirish»ni bosadi — bot javobida uning Telegram ID'sini yozadi. O'sha xabarni sizga yuborsin. Bu telefon raqami emas. U bosmaguncha Telegram botga birinchi bo'lib yozishga ruxsat bermaydi.",
                  )}
                </p>
              </div>
            ))}
          </div>
        ))}
      </FieldGroup>
    </>
  );
}
