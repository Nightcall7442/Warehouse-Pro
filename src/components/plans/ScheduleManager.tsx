import { useMemo, useState } from "react";
import { Calendar, Check, Loader2, Play, Plus } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { COLORS, SHADOW, F } from "./constants";
import { PremiumSelect } from "@/components/PremiumSelect";
import { useShopSearch } from "@/hooks/useShopSearch";
import { errorText } from "@/lib/error-text";
import { visitorOptions } from "./visitors";
import { DateRangePicker } from "@/components/DateRangePicker";
import { shiftDay } from "@/lib/date-range";
import { bizToday } from "@/lib/business-time";

const DAY_NAMES_RU = ["ВС", "ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"];
const DAY_NAMES_UZ = ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"];
/** Строк в таблице расписания: дальше — уточнять поиск. */
const SHOPS_SHOWN = 50;

export function ScheduleManager({ lang }: { lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const dayNames = lang === "uz" ? DAY_NAMES_UZ : DAY_NAMES_RU;
  const utils = trpc.useUtils();

  const [selectedAgent, setSelectedAgent] = useState<number | undefined>(undefined);
  const [startDate, setStartDate] = useState(() => bizToday());
  const [endDate, setEndDate] = useState(() => shiftDay(bizToday(), 7));

  /*
    Люди берутся из agent.listVisitors, а не из user.list.

    user.list — ручка уровня operatorQuery (директор и оператор). Этот
    раздел открыт супервайзеру, и у него список агентов не загрузился бы вовсе:
    выпадающий список пустой, расписание настроить не для кого. listVisitors
    доступен и супервайзеру, и отдаёт активных агентов и мерчандайзеров.
  */
  const { data: agents } = trpc.agent.listVisitors.useQuery();

  /*
    Магазины — поиском на сервере (useShopSearch), по 50 строк.

    Раньше грузились 500 самых новых точек и искались у себя: у организации
    с тысячами магазинов давнего клиента поставить в расписание было нельзя
    — его просто не было в загруженном. Теперь поиск идёт по всем (название,
    владелец, телефон, район, город).

    Пока поиск пуст, первыми стоят магазины, уже расписанные у агента: их
    имена приходят с расписанием, и снять лишнюю галочку можно, не угадывая,
    где этот магазин в общем списке.
  */
  const [shopQuery, setShopQuery] = useState("");
  const { shops: found, more } = useShopSearch(shopQuery, { enabled: !!selectedAgent, limit: SHOPS_SHOWN });

  const { data: schedules = [], isLoading } = trpc.schedule.list.useQuery(
    { agentId: selectedAgent },
    { enabled: !!selectedAgent }
  );
  const shops = useMemo(() => {
    if (shopQuery.trim()) return found;
    const seen = new Set(found.map(s => s.id));
    const scheduled = new Map<number, { id: number; name: string }>();
    for (const s of schedules as Array<{ shopId: number; shopName: string | null }>) {
      if (!seen.has(s.shopId) && !scheduled.has(s.shopId)) scheduled.set(s.shopId, { id: s.shopId, name: s.shopName ?? `#${s.shopId}` });
    }
    return [...scheduled.values(), ...found];
  }, [shopQuery, found, schedules]);

  /*
    Галочка отвечает сразу.

    Каждый клик ходил на сервер, ждал ответа, перечитывал весь список и только
    потом менял клетку; пока шёл запрос, ВСЕ клетки были заперты, а на каждую
    — свой тост. Неделя магазина — семь кликов по секунде с семью
    всплывашками (владелец, 18.09.2026: «галочки очень медленно реагируют»).

    Теперь клетка меняется в кэше в момент клика, запросы идут параллельно,
    сервер только подтверждает; отказ откатывает клетку и говорит словами.
    Список перечитывается по окончании — за настоящими id.
  */
  type Row = { id: number; agentId: number; agentName: string | null; shopId: number; shopName: string | null; dayOfWeek: number; active: boolean };
  const listKey = { agentId: selectedAgent };
  const createMutation = trpc.schedule.create.useMutation({
    onMutate: async (v) => {
      await utils.schedule.list.cancel(listKey);
      const prev = utils.schedule.list.getData(listKey);
      utils.schedule.list.setData(listKey, (old) => [...((old ?? []) as Row[]), { id: -Date.now(), agentId: v.agentId, agentName: null, shopId: v.shopId, shopName: null, dayOfWeek: v.dayOfWeek, active: true }]);
      return { prev };
    },
    onError: (e, _v, ctx) => { utils.schedule.list.setData(listKey, ctx?.prev); notify.error(errorText(e)); },
    onSettled: () => utils.schedule.list.invalidate(listKey),
  });

  const deleteMutation = trpc.schedule.delete.useMutation({
    onMutate: async (v) => {
      await utils.schedule.list.cancel(listKey);
      const prev = utils.schedule.list.getData(listKey);
      utils.schedule.list.setData(listKey, (old) => ((old ?? []) as Row[]).filter(s => s.id !== v.id));
      return { prev };
    },
    onError: (e, _v, ctx) => { utils.schedule.list.setData(listKey, ctx?.prev); notify.error(errorText(e)); },
    onSettled: () => utils.schedule.list.invalidate(listKey),
  });

  const generateMutation = trpc.schedule.generatePlans.useMutation({
    onSuccess: (data) => {
      utils.schedule.list.invalidate();
      // Список дня и месяц стоят на той же странице: без этого «создано 12», а под ними пусто.
      utils.agent.getPlans.invalidate();
      utils.schedule.monthOverview.invalidate();
      notify.success(t(`Создано визитов: ${data.created}, уже были: ${data.skipped}`, `Yaratildi: ${data.created} ta tashrif, bor edi: ${data.skipped}`));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const toggleSchedule = (shopId: number, day: number) => {
    const existing = schedules.find((s: { shopId: number; dayOfWeek: number }) => s.shopId === shopId && s.dayOfWeek === day);
    if (existing) {
      // Только что поставленная галочка ещё без настоящего id — снять её можно через мгновение.
      if (existing.id < 0) return;
      deleteMutation.mutate({ id: existing.id });
    } else if (selectedAgent) {
      createMutation.mutate({ agentId: selectedAgent, shopId, dayOfWeek: day });
    }
  };

  return (
    <div style={{ background: COLORS.surface, borderRadius: "16px", padding: "20px", boxShadow: SHADOW }}>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px" }}>
        <Calendar size={18} style={{ color: COLORS.primaryText }} />
        <h3 style={{ fontFamily: F.display, fontSize: "15px", fontWeight: 600, color: COLORS.textPrimary, margin: 0 }}>
          {t("Расписание визитов", "Tashrif jadvali")}
        </h3>
      </div>

      {/* Agent selector */}
      <div style={{ display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" }}>
        <PremiumSelect
          value={selectedAgent != null ? String(selectedAgent) : ""}
          onChange={v => setSelectedAgent(v ? Number(v) : undefined)}
          width="100%"
          placeholder={t("Выберите сотрудника", "Xodimni tanlang")}
          aria-label={t("Сотрудник", "Xodim")}
          options={visitorOptions(agents, lang)}
        />
      </div>

      {selectedAgent && (
        <>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", marginBottom: "10px", flexWrap: "wrap" }}>
            <input
              className="neo-input"
              style={{ flex: 1, minWidth: "180px", fontSize: "12px", padding: "6px 8px" }}
              placeholder={t("Поиск магазина…", "Do'kon qidirish…")} data-hotkey-search=""
              value={shopQuery}
              onChange={e => setShopQuery(e.target.value)}
            />
            <span style={{ fontSize: "11px", color: COLORS.textTertiary, whiteSpace: "nowrap" }}>
              {more
                ? t(`Показаны первые ${SHOPS_SHOWN} — уточните поиск`, `Dastlabki ${SHOPS_SHOWN} tasi ko'rsatildi — qidiruvni aniqlashtiring`)
                : t(`Магазинов: ${shops.length}`, `Do'konlar: ${shops.length}`)}
            </span>
          </div>

          {/* Schedule grid */}
          {isLoading ? (
            <div style={{ padding: "24px", textAlign: "center" }}>
              <Loader2 size={20} className="animate-spin" style={{ color: COLORS.primaryText }} />
            </div>
          ) : (
            <div style={{ overflowX: "auto", marginBottom: "16px" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: "6px 8px", color: COLORS.textSecondary, fontWeight: 500 }}>
                      {t("Магазин", "Do'kon")}
                    </th>
                    {dayNames.map((name, i) => (
                      <th key={i} style={{ padding: "6px 4px", color: COLORS.textSecondary, fontWeight: 500, textAlign: "center", width: "40px" }}>
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shops.map((shop: { id: number; name: string }) => (
                    <tr key={shop.id} style={{ borderTop: `1px solid ${COLORS.border}` }}>
                      <td style={{ padding: "6px 8px", color: COLORS.textPrimary, maxWidth: "150px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {shop.name}
                      </td>
                      {[0, 1, 2, 3, 4, 5, 6].map(day => {
                        const hasSchedule = schedules.some((s: { shopId: number; dayOfWeek: number }) => s.shopId === shop.id && s.dayOfWeek === day);
                        return (
                          <td key={day} style={{ padding: "4px", textAlign: "center" }}>
                            <button
                              onClick={() => toggleSchedule(shop.id, day)}
                              aria-pressed={hasSchedule}
                              data-testid={`schedule-${shop.id}-${day}`}
                              style={{
                                width: "28px", height: "28px", borderRadius: "6px", border: "none", cursor: "pointer",
                                background: hasSchedule ? COLORS.primary : COLORS.surfaceHover,
                                color: hasSchedule ? "#fff" : COLORS.textTertiary,
                                fontSize: "10px", fontWeight: 600, transition: "all 0.15s",
                              }}
                            >
                              {hasSchedule ? <Check size={14} strokeWidth={3} style={{ margin: "0 auto" }} /> : <Plus size={13} style={{ margin: "0 auto" }} />}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Generate plans */}
          <div style={{ display: "flex", gap: "8px", alignItems: "center", padding: "12px", borderRadius: "10px", background: COLORS.surfaceHover }}>
            {/* Планы строятся и на будущее — потолка у календаря здесь нет. */}
            <DateRangePicker
              from={startDate}
              to={endDate}
              onChange={(f, tt) => { setStartDate(f); setEndDate(tt); }}
              align="start"
              aria-label={t("Период", "Davr")}
              testId="schedule-range"
            />
            <button
              onClick={() => generateMutation.mutate({ startDate, endDate, agentId: selectedAgent })}
              disabled={generateMutation.isPending}
              className="neo-btn-primary"
              style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "12px", padding: "6px 12px", whiteSpace: "nowrap" }}
            >
              {generateMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              {t("Сгенерировать", "Yaratish")}
            </button>
          </div>
        </>
      )}

      {!selectedAgent && (
        <div style={{ padding: "32px", textAlign: "center", color: COLORS.textSecondary, fontSize: "13px" }}>
          {t("Выберите сотрудника, чтобы настроить расписание", "Jadvalni sozlash uchun xodimni tanlang")}
        </div>
      )}
    </div>
  );
}
