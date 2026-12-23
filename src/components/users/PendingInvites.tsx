import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { SectionCard } from "@/components/SectionCard";
import { ROLE_LABELS } from "@/components/users/types";
import { format } from "@/lib/business-time";
import { MailCheck, MailWarning, Mails } from "lucide-react";

/** Сколько строк видно сразу: список сотрудников под блоком не должен уезжать за экран. */
const SHOWN = 5;

/**
 * Приглашения: кого позвали и кто дошёл.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Приглашения рассылаются при настройке организации (экран «Onboarding»,
 * invite.send). Дальше они жили в базе, и посмотреть их было НЕЧЕМ: ручка
 * списка написана и не вызывалась ниоткуда.
 *
 * Вопрос, на который никто не мог ответить: «я звал троих, пришёл один — где
 * остальные?». Приглашение могло не дойти письмом, могло протухнуть, могло
 * лежать непринятым. Все три случая выглядели одинаково — человека просто нет
 * в списке сотрудников.
 *
 * ── Почему принятые не прячутся ─────────────────────────────────────────────
 *
 * Принятое приглашение отвечает на другой вопрос: «этот человек пришёл сам по
 * ссылке или его завели руками». При разборе прав это важно, а стоит оно
 * одной строки.
 */
export function PendingInvites() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  /*
    «Сейчас» берётся один раз при первой отрисовке, а не на каждой.

    Date.now() прямо в разметке делает отрисовку неповторяемой: один и тот же
    набор данных даёт разный результат, и React справедливо на это ругается.
    Для срока, который меряется днями, момент открытия страницы — ровно та
    точность, что нужна.
  */
  const [now] = useState(() => Date.now());
  const [all, setAll] = useState(false);

  const q = trpc.invite.list.useQuery();
  const rows = q.data ?? [];

  // Ни одного приглашения — блока нет: в организации, где всех заводят руками,
  // пустая таблица только занимает экран.
  if (q.isLoading || rows.length === 0) return null;

  return (
    <SectionCard icon={Mails} color="blue" title={t("Приглашения", "Takliflar")} note={t("Кого позвали и кто уже пришёл", "Kim chaqirilgan va kim kelgan")}>
      {(all ? rows : rows.slice(0, SHOWN)).map(i => {
        const accepted = Boolean(i.acceptedAt);
        const expired = !accepted && i.expiresAt != null && new Date(i.expiresAt).getTime() < now;
        return (
          <div key={i.id} className="split-row" data-stack="">
            <span className="min-w-0">
              <b>{i.email}</b>
              <small>{ROLE_LABELS[i.role]?.[lang === "uz" ? "uz" : "ru"] ?? i.role}</small>
            </span>
            <span className="split-row-note" data-tone={accepted ? "success" : expired ? "danger" : undefined}>
              {accepted ? <MailCheck size={15} /> : <MailWarning size={15} />}
              {accepted
                ? `${t("принято", "qabul qilindi")} ${format(new Date(i.acceptedAt!), "dd.MM.yyyy")}`
                : expired
                  /*
                    Протухшее приглашение — не «ждём»: ссылка уже не
                    работает, и человек по ней не придёт, сколько ни ждать.
                    Не сказать этого значит оставить его висеть навсегда.
                  */
                  ? t("срок вышел — позовите заново", "muddati tugadi — qayta chaqiring")
                  : i.expiresAt
                    ? `${t("ждём до", "kutamiz")} ${format(new Date(i.expiresAt), "dd.MM.yyyy")}`
                    : t("ждём", "kutamiz")}
            </span>
          </div>
        );
      })}
      {rows.length > SHOWN && (
        <button type="button" className="row-btn row-btn-tall" style={{ marginTop: 12 }} onClick={() => setAll(v => !v)} aria-expanded={all}>
          {all ? t("Свернуть", "Yig'ish") : t(`Показать все: ${rows.length}`, `Hammasini ko'rsatish: ${rows.length}`)}
        </button>
      )}
    </SectionCard>
  );
}
