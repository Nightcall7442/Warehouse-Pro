import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { SectionNotice } from "@/components/SectionNotice";
import { useIsMobile } from "@/hooks/use-mobile";
import { FieldGroup } from "./ui";

/**
 * Кому какие уведомления уходят в Telegram — решает директор.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Ничего. Человек привязывал Telegram, видел «успешно подключено» и не получал
 * ни одного сообщения: notifyUserById и notifyTenantRole не вызывались ниоткуда.
 * Единственным, кто что-то получал, был владелец платформы.
 *
 * ── Почему галочки уже стоят ────────────────────────────────────────────────
 *
 * Экран показывает СЛОЖЕННОЕ состояние: встроенные умолчания плюс изменения
 * директора. Пустая таблица с подписью «ничего не настроено» была бы враньём —
 * у организации, которая ничего не трогала, уведомления работают. И хуже того,
 * директор выключил бы то, чего не включал.
 */

const EVENT_LABEL: Record<string, { ru: string; uz: string; hint: { ru: string; uz: string } }> = {
  "order.created": {
    ru: "Новый заказ", uz: "Yangi buyurtma",
    hint: { ru: "Агент выписал заказ", uz: "Agent buyurtma yozdi" },
  },
  "stock.low": {
    ru: "Заканчивается товар", uz: "Mahsulot tugayapti",
    hint: { ru: "Остаток упал ниже точки заказа", uz: "Qoldiq buyurtma nuqtasidan pastga tushdi" },
  },
  "debt.overdue": {
    ru: "Просроченный долг", uz: "Muddati o'tgan qarz",
    hint: { ru: "Магазин не расплатился в срок", uz: "Do'kon muddatida to'lamadi" },
  },
  "delivery.assigned": {
    ru: "Назначена доставка", uz: "Yetkazish tayinlandi",
    hint: { ru: "Только назначенному курьеру", uz: "Faqat tayinlangan kuryerga" },
  },
  "order.pending": {
    ru: "Заказ ждёт подтверждения", uz: "Buyurtma tasdiqlashni kutmoqda",
    hint: { ru: "Скидка выше порога или другая причина — надо подтвердить", uz: "Chegirma chegaradan yuqori — tasdiqlash kerak" },
  },
  "order.delivered": {
    ru: "Заказ доставлен", uz: "Buyurtma yetkazildi",
    hint: { ru: "Агенту — только по его магазинам; офису обычно шум", uz: "Agentga — faqat o'z do'konlari bo'yicha" },
  },
  "delivery.failed": {
    ru: "Доставка не состоялась", uz: "Yetkazish amalga oshmadi",
    hint: { ru: "Причина от курьера; агенту — только по его магазину", uz: "Kuryer sababi; agentga — faqat o'z do'koni" },
  },
  "picking.short": {
    ru: "Недостача при сборке", uz: "Yig'ishda kamomad",
    hint: { ru: "Кладовщик собрал меньше, чем в листе", uz: "Omborchi varaqadagidan kam yig'di" },
  },
  "plan.morning": {
    ru: "Утренний план", uz: "Ertalabki reja",
    hint: { ru: "В 8:05: агенту его визиты, руководителю — план команды", uz: "8:05 da: agentga tashriflari, rahbarga jamoa rejasi" },
  },
};

const ROLE_LABEL: Record<string, { ru: string; uz: string }> = {
  ceo:          { ru: "Директор",    uz: "Direktor" },
  operator:     { ru: "Оператор",    uz: "Operator" },
  supervisor:   { ru: "Супервайзер", uz: "Supervayzer" },
  agent:        { ru: "Агент",       uz: "Agent" },
  merchandiser: { ru: "Мерчандайзер", uz: "Merchandayzer" },
  courier:      { ru: "Курьер",      uz: "Kuryer" },
};

const ROLES = ["ceo", "operator", "supervisor", "agent", "merchandiser", "courier"] as const;

export function TelegramRules() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();
  const utils = trpc.useUtils();

  const { data: rules, isLoadingError, error, refetch } = trpc.telegram.rules.useQuery();
  const setRule = trpc.telegram.setRule.useMutation({
    onSuccess: () => utils.telegram.rules.invalidate(),
    onError: (e) => notify.error(errorText(e)),
  });

  if (isLoadingError) {
    return (
      <FieldGroup title={t("Кому что приходит", "Kimga nima keladi")}>
        <SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} />
      </FieldGroup>
    );
  }
  if (!rules) return null;

  const L = lang === "uz" ? "uz" as const : "ru" as const;
  const change = (event: (typeof rules)[number]["event"], role: (typeof ROLES)[number], enabled: boolean) => setRule.mutate({ event, role, enabled });

  return (
    <FieldGroup title={t("Кому что приходит", "Kimga nima keladi")}
      note={t(
        "Сообщения уходят только тем, кто привязал Telegram. Ночью с 22:00 до 08:00 они копятся и приходят утром.",
        "Xabarlar faqat Telegramni ulaganlarga boradi. Kechasi 22:00 dan 08:00 gacha ular to'planib, ertalab keladi.",
      )}>
      {phone ? rules.map(row => (
        // Шесть столбцов галочек на телефон не встают — роли стоят под событием.
        <div key={row.event} className="set-chips" data-line="" role="group" aria-label={EVENT_LABEL[row.event][L]}>
          <p><b>{EVENT_LABEL[row.event][L]}</b><small>{EVENT_LABEL[row.event].hint[L]}</small></p>
          {ROLES.map(role => (
            <button key={role} type="button" className="pick-chip" aria-pressed={row.roles.includes(role)} disabled={setRule.isPending}
              onClick={() => change(row.event, role, !row.roles.includes(role))}>{ROLE_LABEL[role][L]}</button>
          ))}
        </div>
      )) : (
        <table className="report-table set-rules">
          <thead><tr><th>{t("Событие", "Hodisa")}</th>{ROLES.map(r => <th key={r}>{ROLE_LABEL[r][L]}</th>)}</tr></thead>
          <tbody>
            {rules.map(row => {
              const label = EVENT_LABEL[row.event];
              return (
                <tr key={row.event}>
                  <td><b>{label[L]}</b><small>{label.hint[L]}</small></td>
                  {ROLES.map(role => (
                    <td key={role}>
                      <label>
                        <input type="checkbox" checked={row.roles.includes(role)} disabled={setRule.isPending}
                          aria-label={`${label.ru} — ${ROLE_LABEL[role].ru}`} onChange={e => change(row.event, role, e.target.checked)} />
                      </label>
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </FieldGroup>
  );
}
