import { useState } from "react";
import { ChevronDown, ChevronUp, Loader2, MapPin, Pencil } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import type { Lang } from "./types";

interface Props {
  lang: Lang;
}

/** Точка цвета территории: цвет задаёт владелец, без него — спокойная серая. */
function Dot({ color }: { color?: string | null }) {
  return <span aria-hidden className="tint-dot" style={{ background: color || undefined }} />;
}

export function AgentTerritoriesSection({ lang }: Props) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const [expanded, setExpanded] = useState(true);
  const [editId, setEditId] = useState<number | null>(null);
  const [selectedTerritories, setSelectedTerritories] = useState<Set<number>>(new Set());

  const { data: agentsWithZones = [], isLoading, isLoadingError, refetch } = trpc.agent.listAgentsWithZones.useQuery();
  const { data: allTerritories = [] } = trpc.territory.list.useQuery();
  const utils = trpc.useUtils();

  const saveMutation = trpc.agent.setWorkZones.useMutation({
    onSuccess: () => {
      utils.agent.listAgentsWithZones.invalidate();
      utils.agent.listWorkZones.invalidate();
      setEditId(null);
    },
    // Отказ раньше проходил молча: форма оставалась открытой, и было не понять, сохранилось ли.
    onError: (e) => notify.error(errorText(e)),
  });

  const startEdit = (agentId: number, currentZones: { id: number }[]) => {
    setEditId(agentId);
    setSelectedTerritories(new Set(currentZones.map((z) => z.id)));
  };

  const toggleTerritory = (id: number) => {
    setSelectedTerritories((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (isLoading) return null;

  return (
    <SectionCard icon={MapPin} color="teal" title={t("Территории агентов", "Agentlar hududlari")}
      note={t("Распределение территорий по агентам", "Agentlar bo'yicha hududlar taqsimoti")}
      actions={
        <button type="button" className="tool-btn" onClick={() => setExpanded(v => !v)} aria-expanded={expanded}
          aria-label={expanded ? t("Свернуть", "Yig'ish") : t("Развернуть", "Ochish")}>
          {expanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
        </button>
      }>
      {!expanded ? null : isLoadingError ? (
        <SectionNotice kind="error" message={t("Территории агентов не загрузились", "Agentlar hududlari yuklanmadi")} onRetry={() => void refetch()} />
      ) : agentsWithZones.length === 0 ? (
        <p className="quiet-line">{t("Нет агентов", "Agentlar yo'q")}</p>
      ) : (
        <div className="zone-grid">
          {agentsWithZones.map((agent) => {
            const editing = editId === agent.id;
            return (
              <div key={agent.id} className="zone-card" data-on={editing || undefined}>
                <div className="flex items-center gap-3">
                  <span className="row-letter" aria-hidden>{agent.name?.[0]?.toUpperCase()}</span>
                  <b className="cell-name flex-1 min-w-0" style={{ overflowWrap: "anywhere" }}>{agent.name}</b>
                  {!editing && (
                    <button type="button" className="row-btn row-btn-tall" onClick={() => startEdit(agent.id, agent.zones)}>
                      <Pencil size={14} />{t("Изменить", "O'zgartirish")}
                    </button>
                  )}
                </div>

                {editing ? (
                  <>
                    <div className="zone-picks">
                      {allTerritories.map((ter: { id: number; name: string; color?: string | null }) => (
                        <button key={ter.id} type="button" className="pick-chip" aria-pressed={selectedTerritories.has(ter.id)} onClick={() => toggleTerritory(ter.id)}>
                          <Dot color={ter.color} />{ter.name}
                        </button>
                      ))}
                      {allTerritories.length === 0 && <span className="quiet-line">{t("Нет территорий", "Territoriyalar yo'q")}</span>}
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setEditId(null)} className="neo-btn flex-1" style={{ minHeight: 44 }}>{t("Отмена", "Bekor")}</button>
                      <button type="button" disabled={saveMutation.isPending} className="neo-btn-primary flex-1 flex items-center justify-center gap-2" style={{ minHeight: 44 }}
                        onClick={() => saveMutation.mutate({ agentId: agent.id, territoryIds: Array.from(selectedTerritories) })}>
                        {saveMutation.isPending && <Loader2 size={14} className="animate-spin" />}
                        {t("Сохранить", "Saqlash")}
                      </button>
                    </div>
                  </>
                ) : agent.zones.length > 0 ? (
                  <div className="flex flex-wrap" style={{ gap: 6 }}>
                    {agent.zones.map((z) => <span key={z.id} className="zone-tag"><Dot color={z.color} />{z.name}</span>)}
                  </div>
                ) : (
                  <p className="quiet-line">{t("Территория не назначена", "Hudud biriktirilmagan")}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
