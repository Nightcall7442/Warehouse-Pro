import { useMemo, useState } from "react";
import { Check, Loader2, Play, Plus, Search } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionNotice } from "@/components/SectionNotice";
import { useShopSearch } from "@/hooks/useShopSearch";
import { useIsMobile } from "@/hooks/use-mobile";
import { errorText } from "@/lib/error-text";
import { visitorOptions } from "./visitors";
import { DateRangePicker } from "@/components/DateRangePicker";
import { shiftDay } from "@/lib/date-range";
import { bizToday } from "@/lib/business-time";

const DAY_NAMES_RU = ["ВС", "ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"];
const DAY_NAMES_UZ = ["Yak", "Dush", "Sesh", "Chor", "Pay", "Jum", "Shan"];
/** Неделя с понедельника, как в «Месяце»; число — день недели на сервере, воскресенье — ноль. */
const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** Строк в таблице расписания: дальше — уточнять поиск. */
const SHOPS_SHOWN = 50;

export function ScheduleManager({ lang }: { lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const dayNames = lang === "uz" ? DAY_NAMES_UZ : DAY_NAMES_RU;
  const utils = trpc.useUtils();
  const phone = useIsMobile();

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
  const { shops: found, more, isLoading: shopsWaiting, failed: shopsFailed, retry: askShops } = useShopSearch(shopQuery, { enabled: !!selectedAgent, limit: SHOPS_SHOWN });

  const { data: schedules = [], isLoading, isLoadingError, refetch } = trpc.schedule.list.useQuery(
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

  const isOn = (shopId: number, day: number) => schedules.some((s: { shopId: number; dayOfWeek: number }) => s.shopId === shopId && s.dayOfWeek === day);
  const dayButton = (shop: { id: number; name: string }, day: number, word: boolean) => {
    const on = isOn(shop.id, day);
    return (
      <button key={day} type="button" onClick={() => toggleSchedule(shop.id, day)} aria-pressed={on} aria-label={`${shop.name}, ${dayNames[day]}`}
        data-testid={`schedule-${shop.id}-${day}`} className="day-toggle">
        {word ? dayNames[day] : on ? <Check size={16} strokeWidth={3} /> : <Plus size={15} />}
      </button>
    );
  };

  return (
    <div className="flex flex-col" style={{ gap: 14 }}>
      <PremiumSelect
        value={selectedAgent != null ? String(selectedAgent) : ""}
        onChange={v => setSelectedAgent(v ? Number(v) : undefined)}
        width="100%"
        placeholder={t("Выберите сотрудника", "Xodimni tanlang")}
        aria-label={t("Сотрудник", "Xodim")}
        options={visitorOptions(agents, lang)}
      />

      {!selectedAgent ? (
        <p className="quiet-line">{t("Выберите сотрудника, чтобы настроить расписание", "Jadvalni sozlash uchun xodimni tanlang")}</p>
      ) : (
        <>
          <div className="flex items-center flex-wrap" style={{ gap: "8px 14px" }}>
            <div className="relative" style={{ flex: "1 1 220px", minWidth: 0 }}>
              <Search size={17} style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
              <input className="tool-search" placeholder={t("Поиск магазина…", "Do'kon qidirish…")} data-hotkey-search=""
                aria-label={t("Поиск магазина", "Do'kon qidirish")} value={shopQuery} onChange={e => setShopQuery(e.target.value)} />
            </div>
            <span className="quiet-line">
              {shopsWaiting || shopsFailed ? null : more
                ? t(`Показаны первые ${SHOPS_SHOWN} — уточните поиск`, `Dastlabki ${SHOPS_SHOWN} tasi ko'rsatildi — qidiruvni aniqlashtiring`)
                : t(`Магазинов: ${shops.length}`, `Do'konlar: ${shops.length}`)}
            </span>
          </div>

          {isLoadingError || shopsFailed ? (
            // Не пустая сетка: по ней расписание составили бы заново поверх нынешнего.
            <SectionNotice kind="error" message={t("Расписание не загрузилось", "Jadval yuklanmadi")} onRetry={() => { void refetch(); void askShops(); }} />
          ) : isLoading ? (
            <div className="flex justify-center" style={{ padding: 24 }}><Loader2 size={22} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>
          ) : phone ? (
            /* Семь колонок рядом с именем на телефон не входят: имя — строкой, под ним неделя во всю ширину. */
            <div>
              {shops.map((shop: { id: number; name: string }) => (
                <div key={shop.id} className="week-row">
                  <b>{shop.name}</b>
                  <div>{WEEK.map(day => dayButton(shop, day, true))}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="inner-table">
              <table className="orders-table" data-tight="">
                <thead>
                  <tr>
                    <th>{t("Магазин", "Do'kon")}</th>
                    {WEEK.map(day => <th key={day} style={{ textAlign: "center" }}>{dayNames[day]}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shops.map((shop: { id: number; name: string }) => (
                    <tr key={shop.id} style={{ cursor: "default" }}>
                      <td data-col="shopName"><b className="cell-name">{shop.name}</b></td>
                      {WEEK.map(day => <td key={day} className="day-cell">{dayButton(shop, day, false)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="recalc">
            <p>{t("Развернуть расписание в планы визитов за период", "Jadvalni davr uchun tashrif rejalariga yoyish")}</p>
            {/* Планы строятся и на будущее — потолка у календаря здесь нет. */}
            <DateRangePicker
              from={startDate}
              to={endDate}
              onChange={(f, tt) => { setStartDate(f); setEndDate(tt); }}
              align="start"
              aria-label={t("Период", "Davr")}
              testId="schedule-range"
            />
            <button type="button" onClick={() => generateMutation.mutate({ startDate, endDate, agentId: selectedAgent })} disabled={generateMutation.isPending}
              className="neo-btn-primary flex items-center justify-center gap-2">
              {generateMutation.isPending ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
              {t("Сгенерировать", "Yaratish")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
