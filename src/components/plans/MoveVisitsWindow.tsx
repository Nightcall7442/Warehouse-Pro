import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { bizToday } from "@/lib/business-time";
import { shiftDay } from "@/lib/date-range";
import { plural } from "@/lib/plural";
import { AppModal, modalFieldLabel } from "@/components/ui/AppModal";
import { DateRangePicker } from "@/components/DateRangePicker";
import { PremiumSelect } from "@/components/PremiumSelect";
import { visitorOptions } from "./visitors";

/*
  Перенести визиты на другой день или передать другому сотруднику.

  Ошибся районом, агент заболел, магазин попросил приехать завтра — поправить
  план было нечем: можно было стереть незакрытое за весь месяц сразу у всех.

  Одно окно на два места: на «Дне» визиты выбраны галочками, на «Месяце»
  отдают всё, что стоит у человека за нужные дни, — на болезнь или отпуск.
*/
export interface MoveTarget {
  /** «Перенести» спрашивает день, «Передать» — сотрудника. */
  kind: "move" | "give";
  from: { id: number; name: string };
  /** Выбранные визиты. Без них передаётся период. */
  planIds?: number[];
  /** День выбранных визитов: новый предлагается следующим за ним. */
  day?: string;
  /** Период, который предлагается первым. */
  period?: { from: string; to: string };
}

export function MoveVisitsWindow({ target, lang, onClose, onDone }: {
  target: MoveTarget;
  lang: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const today = bizToday();
  const give = target.kind === "give";
  const utils = trpc.useUtils();
  const people = trpc.agent.listVisitors.useQuery(undefined, { enabled: give });
  const [agentId, setAgentId] = useState("");
  const [day, setDay] = useState(() => shiftDay(target.day && target.day > today ? target.day : today, 1));
  const [period, setPeriod] = useState(target.period ?? { from: today, to: today });

  const save = trpc.agent.movePlans.useMutation({
    onSuccess: ({ moved, skipped }) => {
      utils.agent.getPlans.invalidate();
      utils.schedule.monthOverview.invalidate();
      const done = give ? t(`Передано визитов: ${moved}`, `Berildi: ${moved} ta tashrif`) : t(`Перенесено визитов: ${moved}`, `Ko'chirildi: ${moved} ta tashrif`);
      // Уже стоящий там визит не удваивается и остаётся на месте — об этом
      // сказано числом: иначе человек решил бы, что ушли все.
      notify.success(skipped > 0
        ? `${done}. ${t(`Остались на месте: ${skipped} — эти магазины там уже стоят в плане`, `Joyida qoldi: ${skipped} ta — bu do'konlar u yerda rejada bor`)}`
        : done);
      onDone?.();
      onClose();
    },
    onError: e => notify.error(errorText(e)),
  });

  const count = target.planIds?.length ?? 0;
  const whose = count > 0
    ? `${target.from.name} · ${count} ${t(plural(count, "визит", "визита", "визитов"), "ta tashrif")}`
    : target.from.name;
  const ready = give ? agentId !== "" : day >= today;
  const submit = () => save.mutate({
    ...(target.planIds ? { planIds: target.planIds } : { fromAgentId: target.from.id, from: period.from, to: period.to }),
    ...(give ? { agentId: Number(agentId) } : { planDate: day }),
  });

  return (
    <AppModal open onClose={onClose} maxWidth={460} subtitle={whose}
      title={give ? t("Передать визиты", "Tashriflarni berish") : t("Перенести визиты", "Tashriflarni ko'chirish")}
      footer={(
        <div className="flex gap-3 justify-end w-full">
          <button type="button" className="neo-btn tap" style={{ minHeight: 44, padding: "0 16px" }} onClick={onClose}>{t("Отмена", "Bekor qilish")}</button>
          <button type="button" className="neo-btn-primary tap flex items-center gap-2" style={{ minHeight: 44, padding: "0 18px" }} data-testid="visits-move-save"
            disabled={!ready || save.isPending} onClick={submit}>
            {save.isPending && <Loader2 size={14} className="animate-spin" />}
            {give ? t("Передать", "Berish") : t("Перенести", "Ko'chirish")}
          </button>
        </div>
      )}>
      <div className="space-y-4">
        {give ? (
          <div>
            <span className={modalFieldLabel}>{t("Кому", "Kimga")}</span>
            <PremiumSelect value={agentId} onChange={setAgentId} width="100%" aria-label={t("Кому", "Kimga")}
              options={[
                { value: "", label: people.isLoading ? t("Загружаем…", "Yuklanmoqda…") : t("Выберите сотрудника…", "Xodimni tanlang…") },
                ...visitorOptions(people.data?.filter(p => p.id !== target.from.id), lang),
              ]} />
            {people.isError && (
              <p role="alert" style={{ fontSize: 12.5, color: "var(--color-danger-text)", margin: "8px 0 0" }}>
                {errorText(people.error)}{" "}
                <button type="button" onClick={() => void people.refetch()} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", fontWeight: 600, textDecoration: "underline", color: "inherit" }}>
                  {t("Повторить", "Qayta urinish")}
                </button>
              </p>
            )}
          </div>
        ) : (
          <label className="block">
            <span className={modalFieldLabel}>{t("Новый день", "Yangi kun")}</span>
            <input type="date" className="neo-input w-full" value={day} min={today} onChange={e => setDay(e.target.value)} style={{ minHeight: 44 }} />
          </label>
        )}
        {give && !target.planIds && (
          <div>
            <span className={modalFieldLabel}>{t("За какие дни", "Qaysi kunlar uchun")}</span>
            <DateRangePicker from={period.from} to={period.to} min={today} align="start" testId="visits-move-period"
              aria-label={t("За какие дни", "Qaysi kunlar uchun")} onChange={(from, to) => setPeriod({ from, to })} />
          </div>
        )}
        <p style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--color-text-tertiary)", margin: 0 }}>
          {give
            ? t("Уйдут только незакрытые визиты. Оба сотрудника получат уведомление.", "Faqat yopilmagan tashriflar o'tadi. Ikkala xodimga ham xabar boradi.")
            : t("Сотрудник получит уведомление о новом дне.", "Xodimga yangi kun haqida xabar boradi.")}
        </p>
      </div>
    </AppModal>
  );
}
