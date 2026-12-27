import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { Info, MapPin, Maximize2, RefreshCw, Store } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { bizToday, format } from "@/lib/business-time";
import { useIsMobile } from "@/hooks/use-mobile";
import { TIER_COLOR, TIER_LABEL, TIER_ORDER } from "@/lib/shop-tier";
import { pathLengthKm } from "@contracts/geo";
import { ActionBar } from "@/components/ActionBar";
import { PageHead } from "@/components/PageHead";
import { AgentDayPanel } from "@/components/tracking/AgentDayPanel";
import { AgentRail } from "@/components/tracking/AgentRail";
import { buildAgentDays } from "@/components/tracking/agent-day";
import { buildRoster, timeAgo, STATE_TINT, type TrackedState } from "@/components/tracking/agent-roster";
import { useTrackingMap } from "@/components/tracking/use-tracking-map";

/**
 * ЧТО ЭТО ЗА ЭКРАН
 *
 * Рабочее место супервайзера: где мои люди сейчас, кто на связи, кого куда
 * послать, какие точки рядом. Всё это — вопросы про КАРТУ, поэтому карта тут
 * не иллюстрация справа, а сама страница; список агентов лежит на ней
 * панелью, а не отбирает треть ширины.
 *
 * Прежняя раскладка отвечала на другие вопросы. Четверть экрана занимали три
 * плитки «ОНЛАЙН 0 · НЕ В СЕТИ 0 · ВСЕГО 0»: три числа, из которых два —
 * разность третьего, и ни одно не говорит, что делать. Треть ширины уходила
 * под колонку, в которой почти всегда пусто, потому что геолокацию агент
 * включает сам и половина смены проходит без неё. Молчание тут не сбой, а
 * обычный день, и экран обязан объяснять именно его.
 */

export default function SupervisorTracking() {
  const { lang } = useLang();
  const t = useTranslate();
  const phone = useIsMobile();

  const locationsQuery = trpc.agent.getLocations.useQuery(undefined, { refetchInterval: 30_000 });
  const { data: locations, isLoading, refetch, dataUpdatedAt } = locationsQuery;
  /**
   * Отказ без данных и отказ поверх данных — разные вещи, и путать их нельзя.
   *
   * `failed` — показывать нечего, и это именно сбой связи, а не молчание
   * агентов: экран обязан сказать это словами, иначе отказ выглядит ровно как
   * «никто не делится», и человек идёт трясти агентов вместо связиста.
   *
   * `stalled` — данные с прошлого опроса на экране остались, а очередной не
   * прошёл. Стирать их нельзя (карта нужна), но и молчать нельзя: точки на
   * ней стареют, а «прямой эфир» продолжал бы мигать как ни в чём не бывало.
   */
  const failed  = locationsQuery.isLoadingError;
  // Без связи опрос не проваливается, а откладывается — «Прямой эфир» горел бы весь обрыв.
  const stalled = !!locations && (locationsQuery.isError || locationsQuery.isPaused);

  /**
   * Справочник агентов — вторым запросом, и это главная прибавка экрана.
   *
   * getLocations отдаёт только тех, кто прислал точку. Агент с выключенной
   * геолокацией в ответе отсутствует, то есть на прежнем экране его не было
   * вовсе — ни строки, ни объяснения. Справочник даёт вторую половину
   * ответа: кто ещё есть и от кого сигнала нет.
   *
   * listAgents открыт супервайзеру (reportsQuery) и отдаёт только id и имя —
   * лишнего в ответе нет, кэш на пять минут, состав агентов за смену не
   * меняется.
   */
  const rosterQuery = trpc.agent.listAgents.useQuery(undefined, { staleTime: 5 * 60_000 });

  const shopsQuery = trpc.shop.scores.useQuery({ limit: 1000 }, {
    // Оценка меняется от оплат и заказов, то есть медленно: чаще раза в пять
    // минут её перечитывать незачем, а карта обновляется каждые 30 секунд.
    staleTime: 5 * 60_000,
  });
  const shopScores = shopsQuery.data;

  /*
    День агентов: визиты, снимки и нормы.

    Один запрос на всех — getPlans без agentId отдаёт планы всей организации
    за дату, вместе с agentId, статусом, временем визита и ссылкой на
    фотоотчёт. Спрашивать по агенту значило бы десяток запросов на открытие
    экрана, который и так опрашивается каждые тридцать секунд.

    Обновляется реже карты: план на день составляют утром, и визит отмечают
    руками — минуты здесь достаточно, а точки нужны каждые полминуты.
  */
  const today = bizToday();
  const plansQuery = trpc.agent.getPlans.useQuery({ date: today }, { refetchInterval: 60_000 });
  const normsQuery = trpc.salesTarget.summary.useQuery(undefined, { staleTime: 5 * 60_000 });

  const [showShops, setShowShops] = useState(true);
  const [filter, setFilter] = useState<TrackedState | "all">("all");
  /**
   * Панель агентов сворачивается до заголовка.
   *
   * Она лежит НА карте и закрывает её левый край. Постоянно — плохо: карта
   * тут главное, и человеку нужен способ убрать с неё всё лишнее, не уходя
   * со страницы. Заголовок при этом остаётся на месте, иначе панель некуда
   * было бы вернуть.
   */
  const [railOpen, setRailOpen] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const lastUpdate = dataUpdatedAt ? new Date(dataUpdatedAt) : null;

  /**
   * «Сейчас» — момент последнего успешного ответа, а не момент отрисовки.
   *
   * Так честнее (данные именно на это время) и заодно чинит замирание:
   * react-query возвращает ТУ ЖЕ ссылку на данные, когда ответ не изменился,
   * и memo, зависящий только от неё, у стоящего на месте агента больше не
   * пересчитывался бы никогда — «на связи» висело бы вечно.
   *
   * Ноль (успешного ответа ещё не было) отдаётся как undefined: время тогда
   * ставит сам buildRoster. Своё Date.now() здесь звать нельзя — отрисовка
   * обязана быть повторяемой, за этим следит react-hooks/purity.
   */
  const roster = useMemo(
    () => buildRoster(rosterQuery.data ?? [], locations ?? [], dataUpdatedAt || undefined),
    [rosterQuery.data, locations, dataUpdatedAt],
  );

  const agentPoints = useMemo(
    () => roster.rows.filter(r => r.lat != null && r.lng != null),
    [roster],
  );
  /** Магазины, которые вообще могут оказаться на карте. */
  const placedShops = useMemo(
    () => (shopScores ?? []).filter(s => s.lat != null && s.lng != null),
    [shopScores],
  );
  /**
   * Магазины без координат считаются отдельно.
   *
   * Знаменатель «видно 0 из 73» брался из всего ответа, а в него входят и
   * точки, у которых координат нет вовсе. Такой магазин на карте не появится
   * ни при каком приближении, и сравнивать с ним нарисованные метки — значит
   * обещать то, чего нет. Их теперь называют своим именем и отдельной
   * строкой: это не «карта не догрузилась», это «в справочнике не заполнено».
   */
  const shopsWithoutGps = (shopScores?.length ?? 0) - placedShops.length;

  const visibleRows = useMemo(
    () => filter === "all" ? roster.rows : roster.rows.filter(r => r.state === filter),
    [roster, filter],
  );

  /**
   * День каждого агента — из планов, по одному разу на приход данных.
   *
   * Сама сборка вынесена в agent-day.ts: это единственное место экрана, где
   * что-то считается, а не рисуется, и проверять её на странице целиком
   * значило бы поднимать tRPC, карту и Яндекс ради одного цикла.
   */
  const dayByAgent = useMemo(
    () => buildAgentDays(plansQuery.data, t("Магазин", "Do'kon")),
    [plansQuery.data, t],
  );

  const normByAgent = useMemo(() => {
    const map = new Map<number, number>();
    for (const row of normsQuery.data ?? []) map.set(row.userId, row.revenueCompletion);
    return map;
  }, [normsQuery.data]);

  /** То же, что нужно строке списка: обход и норма без снимков. */
  const railDay = useMemo(() => {
    const map = new Map<number, { visited: number; planned: number; normPct: number | null }>();
    // И те, у кого на сегодня плана нет: норма месяца у них всё равно идёт.
    for (const agentId of new Set([...dayByAgent.keys(), ...normByAgent.keys()])) {
      const d = dayByAgent.get(agentId);
      map.set(agentId, { visited: d?.visited ?? 0, planned: d?.planned ?? 0, normPct: normByAgent.get(agentId) ?? null });
    }
    return map;
  }, [dayByAgent, normByAgent]);

  /*
    Маршрут выбранного агента за сегодня.

    Запрашивается только когда кого-то выбрали: точек за день у одного
    человека несколько сотен, и тянуть их на всех разом незачем — линия
    рисуется по одному.
  */
  const trailQuery = trpc.agent.getTrail.useQuery(
    { agentId: selected ?? 0, date: today },
    { enabled: selected != null, refetchInterval: 60_000 },
  );

  /** Точки маршрута в том виде, в каком их принимает карта. */
  const trailPoints = useMemo(() => {
    return (trailQuery.data ?? [])
      .map(p => [Number(p.lat), Number(p.lng)] as [number, number])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
  }, [trailQuery.data]);

  // Пройдено за день — по тем же точкам, что рисуют линию, и той же формулой,
  // что считает расстояние сервер: иначе на одну поездку вышло бы два разных
  // километража.
  const trailKm = useMemo(() => pathLengthKm(trailPoints), [trailPoints]);

  const { mapDivRef, mapReady, mapError, shownShops, fitAll } = useTrackingMap({ agentPoints, placedShops, showShops, selected, trailPoints });

  // ── Разметка ──────────────────────────────────────────────────────────────

  const { counts } = roster;

  /**
   * Фильтр вместо трёх плиток.
   *
   * Плитки «ОНЛАЙН / НЕ В СЕТИ / ВСЕГО» занимали четверть экрана и ничего не
   * предлагали сделать. Те же числа стоят здесь строкой и одновременно
   * работают переключателем списка: «покажи мне тех, кто на связи» — это и
   * есть вопрос, с которым сюда приходят.
   */
  const buckets: Array<{ key: TrackedState | "all"; label: string; count: number; tint?: TrackedState }> = [
    { key: "all",    label: t("Все", "Hammasi"),           count: counts.total },
    { key: "online", label: t("На связи", "Aloqada"),      count: counts.online, tint: "online" },
    { key: "stale",  label: t("Были раньше", "Avvalroq"),  count: counts.stale,  tint: "stale" },
    { key: "silent", label: t("Без сигнала", "Signalsiz"), count: counts.silent, tint: "silent" },
  ];

  const freshness = failed
    ? t("Связь с сервером потеряна", "Server bilan aloqa uzildi")
    : lastUpdate
      ? `${t("Обновлено", "Yangilangan")} ${format(lastUpdate, "HH:mm:ss")}`
        + (stalled ? t(" · последний опрос не прошёл", " · so'nggi so'rov o'tmadi") : "")
      : t("Загружаем…", "Yuklanmoqda…");
  const live = !failed && !stalled && (
    <span className="state-pill" style={{ "--pill": "var(--color-success-text)" } as CSSProperties}>
      {t("Прямой эфир · 30 сек", "Jonli · 30 sek")}
    </span>
  );
  const refreshLabel = t("Обновить", "Yangilash");
  // Из всего списка: под отбором «На связи» выбранный мог уйти в «Были
  // раньше», и вместо имени вставало «Агент #12».
  const chosen = selected != null ? roster.rows.find(r => r.id === selected) : undefined;

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Карта", "Xarita")} badge={!phone && live}
        subtitle={<span style={{ color: failed ? "var(--color-danger-text)" : stalled ? "var(--color-warning-text)" : undefined }}>{freshness}</span>}
        actions={!phone && <ActionBar actions={[{ icon: RefreshCw, label: refreshLabel, onClick: () => refetch(), busy: locationsQuery.isRefetching }]} />} />

      {/* На телефоне подпись под именем не показывается, а давность данных здесь — главное. */}
      {phone && (
        <div className="live-line">
          <span style={{ color: failed ? "var(--color-danger-text)" : stalled ? "var(--color-warning-text)" : undefined }}>{freshness}</span>
          {live}
          <button type="button" onClick={() => refetch()} className="tool-btn" aria-label={refreshLabel}><RefreshCw size={18} /></button>
        </div>
      )}

      {/* Строка состояния — она же фильтр списка. */}
      {failed ? (
        <p className="form-hint" style={{ color: "var(--color-danger-text)" }}>
          {t("Местоположения не загрузились — это сбой связи, а не молчание агентов.",
             "Joylashuvlar yuklanmadi — bu aloqa uzilishi, agentlar sukuti emas.")}
        </p>
      ) : counts.total === 0 && !isLoading && !rosterQuery.isLoading ? (
        <p className="form-hint">{t("В организации нет активных агентов", "Tashkilotda faol agent yo'q")}</p>
      ) : (
        <div className="state-line">
          <div className={"status-strip" + (phone ? " status-strip-scroll" : "")}>
            {buckets.map(b => (
              <button key={b.key} type="button" className="status-chip" aria-pressed={filter === b.key} onClick={() => setFilter(b.key)}>
                {b.tint && <span className="tint-dot" style={{ background: `var(${STATE_TINT[b.tint][0]})` }} />}
                {b.label} <b>{b.count}</b>
              </button>
            ))}
          </div>
          <span className="quiet-line">
            {roster.lastSignalAt
              ? `${t("Последний сигнал", "Oxirgi signal")}: ${timeAgo(roster.lastSignalAt, lang)}`
              : t("За сутки ни одного сигнала", "Sutka davomida signal yo'q")}
          </span>
        </div>
      )}

      <div className="section-card map-card">
        <div className="map-tools">
          <div className="map-tools-buttons">
            <button type="button" onClick={fitAll} className="tool-btn tool-btn-wide"
              disabled={!mapReady || (agentPoints.length === 0 && placedShops.length === 0)}>
              <Maximize2 size={16} />{t("Показать всех", "Hammasini ko'rsatish")}
            </button>
            <button type="button" onClick={() => setShowShops(v => !v)} className="tool-btn tool-btn-wide" aria-pressed={showShops}>
              <Store size={16} />{t("Магазины", "Do'konlar")}
            </button>
          </div>

          {/* Цвет без подписи — ребус: красная точка на карте может означать
              что угодно, от долга до отсутствия связи. */}
          {showShops && placedShops.length > 0 && (
            <div className="map-legend">
              {TIER_ORDER.map(tier => {
                // Легенда считает то, что НА КАРТЕ. Прежде она складывала весь
                // ответ сервера, включая магазины без координат: «Есть долг 4»
                // стояло рядом с картой, на которой не было ни одной метки.
                const count = placedShops.filter(s => s.tier === tier).length;
                if (count === 0) return null;
                return (
                  <span key={tier}>
                    <i style={{ background: TIER_COLOR[tier] }} />
                    {t(TIER_LABEL[tier].ru, TIER_LABEL[tier].uz)}
                    <b>{count}</b>
                  </span>
                );
              })}
            </div>
          )}

          {showShops && (
            <div className="map-note">
              {shopsQuery.isError ? (
                <>
                  <span style={{ color: "var(--color-danger-text)" }}>{t("Магазины не загрузились", "Do'konlar yuklanmadi")}</span>
                  <button type="button" onClick={() => shopsQuery.refetch()} className="row-btn row-btn-tall">{t("Повторить", "Qayta urinish")}</button>
                </>
              ) : shopsQuery.isLoading ? t("Магазины загружаются…", "Do'konlar yuklanmoqda…")
                /* Пока карты нет, счётчик нарисованных меток равен нулю по
                   совершенно другой причине — и «видно 0 из 73» снова обещало
                   бы, что дело в приближении. */
                : !mapReady ? null
                : shownShops < placedShops.length ? (
                  /* Метки не пропали — просто не поместились. Без этой строки
                     «показано 70 из 500» выглядело бы как потерянные магазины. */
                  t(`Видно ${shownShops} из ${placedShops.length} — приблизьте карту`,
                    `${placedShops.length} tadan ${shownShops} ta ko'rinadi — yaqinlashtiring`)
                ) : placedShops.length > 0 ? (
                  t(`Все ${placedShops.length} на карте`, `Hammasi xaritada: ${placedShops.length}`)
                ) : null}
              {shopsWithoutGps > 0 && !shopsQuery.isError && (
                <span title={t("Координаты магазина заполняются в его карточке", "Koordinatalar do'kon kartochkasida to'ldiriladi")}>
                  <Info size={14} />
                  {t(`${shopsWithoutGps} без координат`, `${shopsWithoutGps} ta koordinatasiz`)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="map-stage">
          {mapError ? (
            <div className="map-canvas map-empty">
              <MapPin size={34} strokeWidth={1.6} />
              <p>
                {mapError === "no-key"
                  ? t("Ключ карты не настроен", "Xarita kaliti sozlanmagan")
                  : t("Карта не загрузилась", "Xarita yuklanmadi")}
              </p>
              <small>
                {mapError === "no-key"
                  ? "VITE_YANDEX_MAPS_API_KEY"
                  : t("Проверьте подключение к интернету и обновите страницу",
                      "Internet aloqasini tekshiring va sahifani yangilang")}
              </small>
            </div>
          ) : (
            /* zIndex: 0 запирает слои Яндекса внутри карты: её собственные
               панели идут с z-index в сотни, и без своего контекста они
               накрыли бы панель агентов, лежащую сверху. */
            <div ref={mapDivRef} className="map-canvas" />
          )}

          {/*
            День выбранного агента — правым нижним углом карты.

            Справа, а не слева: слева уже лежит список, и две панели по одному
            краю сложились бы в колонку, отобрав у карты половину. Внизу, а не
            вверху: сверху над картой идёт строка отбора и легенда.
          */}
          {selected != null && (
            <div className="map-panel map-day">
              <AgentDayPanel
                name={chosen?.name ?? `${t("Агент", "Agent")} #${selected}`}
                loading={plansQuery.isLoading}
                onRetry={() => { void plansQuery.refetch(); void normsQuery.refetch(); }}
                onPhotoOpen={url => window.open(url, "_blank", "noopener,noreferrer")}
                t={t}
                day={{
                  visited: dayByAgent.get(selected)?.visited ?? 0,
                  planned: dayByAgent.get(selected)?.planned ?? 0,
                  photos: dayByAgent.get(selected)?.photos ?? [],
                  normPct: normByAgent.get(selected) ?? null,
                  plansFailed: plansQuery.isError && !plansQuery.data,
                  normFailed: normsQuery.isError && !normsQuery.data,
                  battery: chosen?.batteryLevel ?? null,
                  distanceKm: trailKm,
                }}
              />
            </div>
          )}

          {/* Список агентов лежит НА карте, а не отбирает у неё треть ширины.
              На узком экране он уходит под карту обычным блоком. */}
          <AgentRail
            rows={visibleRows}
            day={railDay}
            silentCount={counts.silent}
            filtered={filter !== "all"}
            onResetFilter={() => setFilter("all")}
            title={filter === "all"
              ? t("Агенты", "Agentlar")
              : buckets.find(b => b.key === filter)?.label ?? ""}
            open={railOpen}
            onToggle={() => setRailOpen(v => !v)}
            failed={failed}
            loading={isLoading || rosterQuery.isLoading}
            onRetry={() => refetch()}
            selected={selected}
            onSelect={setSelected}
            lang={lang}
            t={t}
          />
        </div>
      </div>
    </div>
  );
}
