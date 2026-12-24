import { useState } from "react";
import { Loader2, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { PremiumSelect } from "@/components/PremiumSelect";
import { visitorOptions } from "./visitors";

/** Пустой набор одной ссылкой: новый Set в каждой отрисовке ломал бы сравнения. */
const EMPTY_SET: ReadonlySet<number> = new Set<number>();

/** Поставить визиты одному сотруднику на один день: территория целиком или по галочкам. */
export function CreatePlanForm({ date, onDone, lang }: { date: string; onDone: () => void; lang: "ru" | "uz" }) {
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

  return (
    <div className="neo-card" style={{ padding: "24px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "20px" }}>
        <h3 style={{ fontSize: "16px", fontWeight: 700, color: "var(--color-text-primary)", margin: 0, letterSpacing: "-0.01em" }}>
          {t("Новый план визита", "Yangi tashrif rejası")} — {format(new Date(date), "dd MMMM yyyy", { locale: dateLocale(lang) })}
        </h3>
        <button onClick={onDone} style={{
          width: "32px", height: "32px", borderRadius: "10px",
          background: "var(--color-surface-light)", border: "1px solid var(--color-border)",
          cursor: "pointer", color: "var(--color-text-secondary)",
          display: "flex", alignItems: "center", justifyContent: "center",
          transition: "all 0.15s",
        }}
          onMouseEnter={e => e.currentTarget.style.background = "var(--color-surface-hover)"}
          onMouseLeave={e => e.currentTarget.style.background = "var(--color-surface-light)"}
        >
          <X size={16} />
        </button>
      </div>

      <div style={{ marginBottom: "16px" }}>
        <label style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", letterSpacing: "0.06em", textTransform: "uppercase", display: "block", marginBottom: "8px" }}>
          {t("СОТРУДНИК *", "XODIM *")}
        </label>
        <PremiumSelect value={String(agentId)}
          onChange={v => setAgentId(Number(v))}
          options={[{value:"0",label:t("Выберите сотрудника…", "Xodimni tanlang…")},...visitorOptions(agents, lang)]}
          width="100%" />
      </div>

      <div style={{ marginBottom: "16px" }}>
        <label style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", letterSpacing: "0.06em", textTransform: "uppercase", display: "block", marginBottom: "8px" }}>
          {t("ТЕРРИТОРИЯ *", "TERRITORIYA *")}
        </label>
        <PremiumSelect value={String(territoryId)}
          onChange={v => setTerritoryId(Number(v))}
          options={[{value:"0",label:t("Выберите территорию…", "Territoriya tanlang…")},...(territories??[]).map((tr)=>({value:String(tr.id),label:`${tr.name} (${tr.shopCount} ${t("магазинов","do'kon")})`}))]}
          width="100%" />
        {selectedTerritory && (
          <p style={{ fontSize: "12px", color: "var(--color-text-tertiary)", margin: "6px 0 0" }}>
            {t(`${shopCount} магазинов будет добавлено в план`, `${shopCount} ta do'kon reja qo'shiladi`)}
          </p>
        )}
      </div>

      {/* Магазины территории: снять галочку — исключить точку из плана. */}
      {territoryId > 0 && (territoryShops?.length ?? 0) > 0 && (
        <div style={{ marginBottom: "16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <label style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
              {t("МАГАЗИНЫ", "DO'KONLAR")}
            </label>
            <button
              type="button"
              onClick={() => setExcluded(excluded.size > 0
                ? new Set()
                : new Set((territoryShops ?? []).map(shop => shop.id)))}
              style={{ background: "none", border: "none", cursor: "pointer", fontSize: "12px", color: "var(--color-primary-text)", fontWeight: 500 }}
            >
              {excluded.size > 0 ? t("Выбрать все", "Hammasini tanlash") : t("Снять все", "Hammasini olib tashlash")}
            </button>
          </div>
          <div style={{
            maxHeight: "180px", overflowY: "auto", borderRadius: "10px",
            border: "1px solid var(--color-border)", padding: "6px",
          }}>
            {(territoryShops ?? []).map(shop => (
              <label key={shop.id} style={{
                display: "flex", alignItems: "center", gap: "8px", padding: "6px 8px",
                borderRadius: "8px", cursor: "pointer", fontSize: "13px",
                color: "var(--color-text-primary)",
              }}>
                <input
                  type="checkbox"
                  checked={!excluded.has(shop.id)}
                  onChange={() => toggleShop(shop.id)}
                  style={{ width: "16px", height: "16px", flexShrink: 0 }}
                />
                <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {shop.name}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div style={{ marginBottom: "20px" }}>
        <label style={{ fontSize: "11px", fontWeight: 600, color: "var(--color-text-secondary)", letterSpacing: "0.06em", textTransform: "uppercase", display: "block", marginBottom: "8px" }}>
          {t("ПРИМЕЧАНИЯ", "IZOHLAR")}
        </label>
        <input className="neo-input" style={{ width: "100%" }}
          placeholder={t("Для всех магазинов территории…", "Territoriyadagi barcha do'konlar uchun…")}
          value={notes} onChange={e => setNotes(e.target.value)} />
      </div>

      <button
        onClick={handleCreate}
        disabled={createPlans.isPending || !agentId || !territoryId || shopCount === 0}
        className="neo-btn-primary flex items-center gap-2"
        style={{ opacity: createPlans.isPending || !agentId || !territoryId || shopCount === 0 ? 0.5 : 1, width: "100%", justifyContent: "center", padding: "12px 24px" }}
      >
        {createPlans.isPending && <Loader2 size={14} style={{ animation: "spin 1s linear infinite" }} />}
        {t(`Создать план (${shopCount})`, `Reja yaratish (${shopCount})`)}
      </button>
    </div>
  );
}
