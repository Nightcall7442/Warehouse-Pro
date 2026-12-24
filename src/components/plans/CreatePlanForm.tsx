import { useState } from "react";
import { CalendarPlus, Loader2, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";
import type { Lang } from "@/i18n";
import { visitorOptions } from "./visitors";

/** Пустой набор одной ссылкой: новый Set в каждой отрисовке ломал бы сравнения. */
const EMPTY_SET: ReadonlySet<number> = new Set<number>();

/** Новый план на один день: сотрудник, территория и какие из её магазинов. */
export function CreatePlanForm({ date, onDone, lang }: { date: string; onDone: () => void; lang: Lang }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [agentId, setAgentId] = useState(0);
  const [territoryId, setTerritoryId] = useState(0);
  const [notes, setNotes] = useState("");

  const { data: agents } = trpc.agent.listVisitors.useQuery();
  const { data: territories } = trpc.territory.list.useQuery();
  const utils = trpc.useUtils();

  // Один вызов на всю территорию. Раньше здесь шёл Promise.all по одному
  // запросу на магазин: сорок точек — сорок мутаций, и любой уже назначенный
  // магазин ронял всю операцию сообщением про дубликат.
  const createPlans = trpc.agent.createPlans.useMutation({
    onSuccess: ({ created, skipped, closed }) => {
      utils.agent.getPlans.invalidate();
      utils.schedule.monthOverview.invalidate();
      // Говорим, что получилось на самом деле: «создано 12, 28 уже были»
      // полезнее, чем «планы созданы», когда половина территории уже назначена.
      notify.success([
        t(`Создано визитов: ${created}`, `Yaratildi: ${created} ta tashrif`),
        skipped > 0 && t(`уже были: ${skipped}`, `allaqachon bor edi: ${skipped}`),
        closed > 0 && t(`магазины в архиве: ${closed}`, `arxivdagi do'konlar: ${closed}`),
      ].filter(Boolean).join(", "));
      onDone();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const selectedTerritory = territories?.find((tr) => tr.id === territoryId);

  /*
    Магазины территории — списком с галочками, а не «все сорок или ничего».

    Сервер принимает произвольный список (createPlans), форма же отправляла всю
    территорию целиком. Убрать из плана одну точку — закрытую, спорную, вчера
    посещённую — было нельзя вовсе.

    По умолчанию отмечены все: обычный случай — вся территория, и лишних
    движений он не требует.
  */
  const { data: territoryShops } = trpc.territory.getShops.useQuery(
    { territoryId },
    { enabled: territoryId > 0 },
  );
  /*
    Исключения помнят, к какой территории относятся.

    Сбрасывать их эффектом на смену территории нельзя: setState внутри эффекта
    даёт лишний проход отрисовки, и один кадр форма показывала бы галочки от
    прежней территории на магазинах новой. Признак territoryId хранится рядом
    со списком, и при несовпадении список просто не считается — сброс выходит
    сам собой, в том же кадре.
  */
  const [excludedFor, setExcludedFor] = useState<{ territoryId: number; ids: Set<number> }>(
    { territoryId: 0, ids: new Set() },
  );
  const excluded = excludedFor.territoryId === territoryId ? excludedFor.ids : EMPTY_SET;

  const chosenShopIds = (territoryShops ?? [])
    .map(shop => shop.id)
    .filter(id => !excluded.has(id));
  const shopCount = chosenShopIds.length;

  const setExcluded = (ids: Set<number>) => setExcludedFor({ territoryId, ids });

  const toggleShop = (id: number) => {
    const next = new Set(excluded);
    if (next.has(id)) next.delete(id); else next.add(id);
    setExcluded(next);
  };

  const handleCreate = async () => {
    if (!agentId || !territoryId) return;
    if (chosenShopIds.length === 0) {
      notify.error(t("Не выбран ни один магазин", "Birorta do'kon tanlanmadi"));
      return;
    }
    await createPlans.mutateAsync({
      agentId,
      shopIds: chosenShopIds,
      planDate: date,
      notes: notes || undefined,
    });
  };

  const shopsWord = (n: number) => t(plural(n, "магазин", "магазина", "магазинов"), "do'kon");

  return (
    <SectionCard icon={CalendarPlus} title={t("Новый план визита", "Yangi tashrif rejasi")}
      note={format(new Date(date), "d MMMM yyyy", { locale: dateLocale(lang) })}
      actions={<button type="button" onClick={onDone} className="tool-btn" aria-label={t("Закрыть", "Yopish")}><X size={18} /></button>}>
      <div className="form-stack">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="field">
            <span>{t("Сотрудник", "Xodim")} *</span>
            <PremiumSelect value={String(agentId)}
              onChange={v => setAgentId(Number(v))}
              aria-label={t("Сотрудник", "Xodim")}
              options={[{ value: "0", label: t("Выберите сотрудника…", "Xodimni tanlang…") }, ...visitorOptions(agents, lang)]}
              width="100%" />
          </div>
          <div className="field">
            <span>{t("Территория", "Hudud")} *</span>
            <PremiumSelect value={String(territoryId)}
              onChange={v => setTerritoryId(Number(v))}
              aria-label={t("Территория", "Hudud")}
              options={[{ value: "0", label: t("Выберите территорию…", "Hududni tanlang…") }, ...(territories ?? []).map((tr) => ({ value: String(tr.id), label: `${tr.name} (${tr.shopCount} ${shopsWord(Number(tr.shopCount))})` }))]}
              width="100%" />
          </div>
        </div>

        {/* Магазины территории: снять галочку — исключить точку из плана. */}
        {territoryId > 0 && (territoryShops?.length ?? 0) > 0 && (
          <div>
            <div className="list-line" style={{ marginBottom: 6 }}>
              <span>{selectedTerritory && t(`В план: ${shopCount} ${shopsWord(shopCount)}`, `Rejaga: ${shopCount} ta do'kon`)}</span>
              <button
                type="button"
                className="row-btn row-btn-tall"
                onClick={() => setExcluded(excluded.size > 0
                  ? new Set()
                  : new Set((territoryShops ?? []).map(shop => shop.id)))}
              >
                {excluded.size > 0 ? t("Выбрать все", "Hammasini tanlash") : t("Снять все", "Hammasini olib tashlash")}
              </button>
            </div>
            <div className="tick-list">
              {(territoryShops ?? []).map(shop => (
                <label key={shop.id}>
                  <input type="checkbox" checked={!excluded.has(shop.id)} onChange={() => toggleShop(shop.id)} />
                  <span>{shop.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <label className="field">
          <span>{t("Примечание", "Izoh")}</span>
          <input className="neo-input w-full"
            placeholder={t("Для всех магазинов территории…", "Hududdagi barcha do'konlar uchun…")}
            value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
      </div>

      <button type="button" onClick={handleCreate} disabled={createPlans.isPending || !agentId || !territoryId || shopCount === 0} className="neo-btn-primary form-submit">
        {createPlans.isPending && <Loader2 size={16} className="animate-spin" />}
        {t(`Создать план (${shopCount})`, `Reja yaratish (${shopCount})`)}
      </button>
    </SectionCard>
  );
}
