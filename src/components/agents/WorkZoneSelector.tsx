import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { AppModal } from "@/components/ui/AppModal";
import { SectionNotice } from "@/components/SectionNotice";
import { errorText } from "@/lib/error-text";

// Один и тот же пустой список: ниже он сравнивается с прежним по ссылке.
const NONE: never[] = [];

interface WorkZoneSelectorProps {
  agentId: number;
  agentName: string;
  lang: string;
  onClose: () => void;
  onSaved: () => void;
}

export function WorkZoneSelector({ agentId, agentName, lang, onClose, onSaved }: WorkZoneSelectorProps) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();

  const territories = trpc.territory.list.useQuery();
  const zones = trpc.agent.listWorkZones.useQuery({ agentId });
  /*
    Сохранение заменяет зоны целиком. Не загрузились нынешние — список стоял
    без галочек, и «Сохранить» стирало всё, что у агента было.
  */
  const isLoading = territories.isLoading || zones.isLoading;
  const known = !!territories.data && !!zones.data;
  const allTerritories = territories.data ?? NONE;
  const currentZones = zones.data ?? NONE;
  const [selected, setSelected] = useState(() => new Set(currentZones.map(z => z.id)));

  // Зоны агента переносятся в состояние во время отрисовки, а не эффектом.
  //
  // Эффект здесь ничего не синхронизировал с внешним миром — он копировал
  // ответ запроса в состояние, и список территорий успевал показаться БЕЗ
  // галочек. Галочки проставлялись следующим кадром: на медленной сети это
  // заметное моргание.
  //
  // Производным значением состояние не сделать: галочки потом переключает
  // человек. Поэтому применён приём «запомнить данные предыдущей отрисовки»
  // из документации React — условная запись, а не эффект.
  //
  // Первое значение — тоже из ответа: при втором открытии окна он уже в кэше,
  // записи «пришёл новый» не случалось, и зоны стояли снятыми.
  const [syncedZones, setSyncedZones] = useState(currentZones);
  if (syncedZones !== currentZones) {
    setSyncedZones(currentZones);
    setSelected(new Set(currentZones.map(z => z.id)));
  }

  const saveMutation = trpc.agent.setWorkZones.useMutation({
    onSuccess: () => {
      utils.agent.listWorkZones.invalidate();
      notify.success(t("Рабочая зона обновлена", "Ish zonasi yangilandi"));
      onSaved();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const toggle = (id: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <AppModal open onClose={onClose} maxWidth={420} title={t("Рабочая зона", "Ish zonasi")} subtitle={agentName}
      footer={<>
        <button type="button" onClick={onClose} className="neo-btn flex-1">{t("Отмена", "Bekor")}</button>
        <button type="button" onClick={() => saveMutation.mutate({ agentId, territoryIds: Array.from(selected) })} disabled={saveMutation.isPending || !known}
          className="neo-btn-primary flex-1 flex items-center justify-center gap-2 disabled:opacity-40">
          {saveMutation.isPending && <Loader2 size={14} className="animate-spin" />}
          {t("Сохранить", "Saqlash")}
        </button>
      </>}>
      {isLoading ? (
        <div className="flex justify-center" style={{ padding: 24 }}><Loader2 size={22} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>
      ) : !known ? (
        <SectionNotice kind="error" message={t("Территории не загрузились", "Hududlar yuklanmadi")} onRetry={() => { void territories.refetch(); void zones.refetch(); }} />
      ) : allTerritories.length === 0 ? (
        <p className="quiet-line">{t("Нет территорий", "Territoriyalar yo'q")}</p>
      ) : (
        <div className="pick-list" style={{ maxHeight: "none" }}>
          {allTerritories.map((ter: { id: number; name: string; color?: string | null }) => {
            const on = selected.has(ter.id);
            return (
              <button key={ter.id} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(ter.id)} className="flex items-center gap-3">
                <span className="tick-box" data-on={on || undefined}>{on && <Check size={14} strokeWidth={3} />}</span>
                <span aria-hidden className="tint-dot" style={{ background: ter.color || undefined }} />
                {ter.name}
              </button>
            );
          })}
        </div>
      )}
    </AppModal>
  );
}
