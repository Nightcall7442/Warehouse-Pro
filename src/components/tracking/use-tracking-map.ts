import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslate } from "@/i18n";
import { cssVar } from "@/lib/css-var";
import { useCurrency } from "@/hooks/useCurrency";
import { format } from "@/lib/business-time";
import { TIER_COLOR, TIER_LABEL, TIER_ORDER, shopPinSvg, PIN_SIZE, PIN_ANCHOR, PIN_ANIMATION_LIMIT, PIN_FOOTPRINT, type ShopTier } from "@/lib/shop-tier";
import { drawTrail } from "@/lib/tracking-motion";
import { YANDEX_MAPS_API_KEY, escapeHtml as esc, followSize, loadYandexMaps } from "@/lib/yandex-maps";
import { visiblePins, boundsOf } from "./map-declutter";
import type { TrackedAgent } from "./agent-roster";

/** Магазин на карте: где стоит, как платит и сколько принёс. */
export interface MapShop {
  name: string; lat: number | null; lng: number | null;
  tier: string; reason: string; ltv: number; orderCount: number; debt: number;
}

/**
 * Куда смотреть, пока не пришло ни одной точки.
 *
 * Ташкент — не выбор дизайнера, а место, где стоят все нынешние арендаторы.
 * Как только приходят координаты — агентов или, если их нет, магазинов, —
 * вид подгоняется под них, и это значение больше ни на что не влияет.
 */
const DEFAULT_CENTER = [41.2995, 69.2401];

/** Карта слежения: люди, магазины, маршрут выбранного и подгон вида под них. */
export function useTrackingMap({ agentPoints, placedShops, showShops, selected, trailPoints }: {
  agentPoints: TrackedAgent[]; placedShops: MapShop[]; showShops: boolean;
  selected: number | null; trailPoints: Array<[number, number]>;
}) {
  const t = useTranslate();
  const { fmt } = useCurrency();

  /** Сколько меток магазинов сейчас правда нарисовано. */
  const [shownShops, setShownShops] = useState(0);
  /**
   * Готовность карты — состоянием, а не только ссылкой.
   *
   * ЗДЕСЬ И БЫЛО «видно 0 из 73». Карта создаётся внутри ymaps.ready, то есть
   * через сотни миллисекунд после монтирования, а эффекты, рисующие метки,
   * зависели только от данных. Ответы tRPC приходят раньше загрузки скрипта
   * Яндекса почти всегда: эффект просыпался, видел mapRef.current === null,
   * выходил — и больше не просыпался, потому что ref не вызывает перерисовку.
   *
   * У агентов это лечилось само: getLocations перезапрашивается каждые 30
   * секунд, и вторая попытка заставала карту готовой. У магазинов
   * перезапроса нет вовсе (staleTime пять минут), поэтому их метки не
   * появлялись НИКОГДА, а подпись под легендой честно докладывала «видно 0».
   * Совет «приблизьте карту» при этом был невыполним: приближать было нечего.
   */
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<null | "no-key" | "script">(YANDEX_MAPS_API_KEY ? null : "no-key");

  const mapRef        = useRef<YandexMap | null>(null);
  const mapDivRef     = useRef<HTMLDivElement>(null);
  const markersMapRef = useRef<Map<number, YandexPlacemark>>(new Map());
  const shopMarkersRef = useRef<Array<{ pm: YandexPlacemark; coords: number[]; visible: boolean }>>([]);
  const declutterRef  = useRef<(() => void) | null>(null);

  // ── Карта ─────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!YANDEX_MAPS_API_KEY) return;
    let cancelled = false;
    let stopFollowing: (() => void) | undefined;

    const start = () => {
      const ymaps = window.ymaps;
      if (!ymaps) return;
      ymaps.ready(() => {
        const div = mapDivRef.current;
        if (cancelled || !div || mapRef.current) return;
        const map = new ymaps.Map(div, {
          center: DEFAULT_CENTER,
          zoom: 11,
          controls: ["zoomControl", "fullscreenControl", "geolocationControl"],
        });
        map.controls.get("zoomControl")?.options.set({ position: { right: 10, top: 10 } });
        map.controls.get("fullscreenControl")?.options.set({ position: { right: 10, top: 50 } });
        mapRef.current = map;
        stopFollowing = followSize(map, div);
        setMapReady(true);
      });
    };

    /*
      Скрипт грузится один раз на страницу (lib/yandex-maps.ts): второй
      <script> с тем же API — «api is already enabled on this page with same
      namespace». Отказ загрузки и ненастроенный ключ — разные беды с разным
      лечением, поэтому и сообщения у них разные.
    */
    loadYandexMaps().then(
      () => { if (!cancelled) start(); },
      () => { if (!cancelled) setMapError("script"); },
    );
    return () => { cancelled = true; stopFollowing?.(); };
  }, []);

  /**
   * Подгон вида под то, что на карте есть.
   *
   * Прежде карта открывалась над Ташкентом на одиннадцатом масштабе и
   * подгонялась только под агентов. Агентов на этом экране обычно нет — и
   * вид оставался умозрительным: у организации из другого города в кадре не
   * было ни одной её точки, а человеку предлагали «приблизить карту».
   *
   * Люди важнее: если хоть кто-то делится, вид строится по ним. Магазины —
   * запасной ориентир, чтобы обзорный вид не оказался пустым полем.
   */
  const fitAll = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const source = agentPoints.length
      ? agentPoints.map(a => [a.lat as number, a.lng as number])
      : showShops ? placedShops.map(s => [s.lat as number, s.lng as number]) : [];
    const fit = boundsOf(source);
    if (!fit) return;
    if ("center" in fit) map.setCenter(fit.center, 14);
    else map.setBounds(fit.bounds, { checkZoomRange: true, zoomMargin: 48 });
  }, [agentPoints, placedShops, showShops]);

  /**
   * Подгон при открытии — и дальше только по кнопке.
   *
   * Подгон на каждом обновлении данных возвращал бы карту к общему виду
   * каждые тридцать секунд, отменяя всё, что человек только что приблизил.
   *
   * Исключение одно: магазины и люди приезжают разными запросами, и магазины
   * почти всегда первыми. Вид, построенный по магазинам, — временный; как
   * только появился хоть один агент, он строится заново по людям. Обратно
   * переигрывать нельзя: это уже отняло бы у человека вид, который он
   * смотрит.
   */
  const fittedRef = useRef<"none" | "shops" | "agents">("none");
  useEffect(() => {
    if (!mapReady || fittedRef.current === "agents") return;
    const want = agentPoints.length ? "agents" : placedShops.length ? "shops" : "none";
    if (want === "none" || want === fittedRef.current) return;
    fittedRef.current = want;
    fitAll();
  }, [mapReady, agentPoints, placedShops, fitAll]);

  // Метки агентов.
  useEffect(() => {
    const ymaps = window.ymaps;
    const map = mapRef.current;
    if (!ymaps || !map || !mapReady) return;

    ymaps.ready(() => {
      markersMapRef.current.forEach(m => map.geoObjects.remove(m));
      markersMapRef.current = new Map();

      agentPoints.forEach((agent) => {
        const name = agent.name ?? t("Агент", "Agent");
        // Значением, а не переменной: метка рисуется в data:-адресе, где
        // var(--…) не работает и кружок выходит чёрным — в сети агент или нет,
        // на карте выглядело одинаково.
        const color = agent.state === "online"
          ? cssVar("--color-success-text", "#157a45")
          : cssVar("--color-text-tertiary", "#6b6760");
        const initial = esc(name[0].toUpperCase());

        const placemark = new ymaps.Placemark(
          [agent.lat as number, agent.lng as number],
          {
            balloonContentHeader: `<b style="font-family:Manrope,sans-serif;font-size:14px">${esc(name)}</b>`,
            balloonContentBody: `
              <div style="font-family:Manrope,sans-serif;font-size:12px;color:#666;padding:4px 0">
                ${agent.state === "online" ? t("На связи", "Aloqada") : t("Был здесь", "Shu yerda edi")}
                ${agent.at ? ` — ${esc(format(agent.at, "dd.MM HH:mm"))}` : ""}
                ${agent.batteryLevel != null ? `<br/>${t("Заряд", "Quvvat")}: ${agent.batteryLevel}%` : ""}
              </div>
            `,
            hintContent: esc(name),
          },
          {
            iconLayout: "default#imageWithContent",
            iconImageHref: `data:image/svg+xml,${encodeURIComponent(`
              <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
                <circle cx="20" cy="20" r="18" fill="${color}" stroke="white" stroke-width="3"/>
                <circle cx="20" cy="20" r="18" fill="none" stroke="${color}" stroke-width="1" opacity="0.3">
                  <animate attributeName="r" from="18" to="24" dur="2s" repeatCount="indefinite"/>
                  <animate attributeName="opacity" from="0.3" to="0" dur="2s" repeatCount="indefinite"/>
                </circle>
                <text x="20" y="25" text-anchor="middle" fill="white" font-family="Manrope,sans-serif" font-weight="700" font-size="15">${initial}</text>
              </svg>
            `)}`,
            iconImageSize: [40, 40],
            iconImageOffset: [-20, -20],
            balloonPanelMaxMapArea: 0,
          },
        );

        map.geoObjects.add(placemark);
        markersMapRef.current.set(agent.id, placemark);
      });
    });
  }, [agentPoints, mapReady, t]);

  // Магазины отдельным эффектом: они меняются раз в пять минут, а метки
  // агентов — каждые тридцать секунд. В одном эффекте пришлось бы
  // перерисовывать всё вместе, и карта дёргалась бы на каждом опросе.
  useEffect(() => {
    const ymaps = window.ymaps;
    const map = mapRef.current;
    if (!ymaps || !map || !mapReady) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Снять метки магазинов и отписаться от карты. */
    const clear = () => {
      clearTimeout(timer);
      if (declutterRef.current) {
        map.events.remove("boundschange", declutterRef.current);
        declutterRef.current = null;
      }
      shopMarkersRef.current.forEach(m => map.geoObjects.remove(m.pm));
      shopMarkersRef.current = [];
    };

    ymaps.ready(() => {
      clear();
      if (!showShops || placedShops.length === 0) {
        setShownShops(0);
        return;
      }

      // Анимация — только пока меток немного: каждая метка отдельная картинка,
      // и её SMIL браузер считает сам.
      const animated = placedShops.length <= PIN_ANIMATION_LIMIT;

      // Порядок решает, кто останется на экране, когда места мало: сначала
      // «долго не платят», потом «есть долг» и так далее. Проблемный магазин
      // не должен быть тем, кого заслонили.
      const ordered = [...placedShops].sort((a, b) => {
        const ta: ShopTier = a.tier in TIER_COLOR ? (a.tier as ShopTier) : "new";
        const tb: ShopTier = b.tier in TIER_COLOR ? (b.tier as ShopTier) : "new";
        return TIER_ORDER.indexOf(ta) - TIER_ORDER.indexOf(tb);
      });

      const markers = ordered.map((shop) => {
        // Незнакомый разряд с сервера — как «заказов не было»: серая метка
        // честнее пустого значка и падения на выборе подписи.
        const tier: ShopTier = shop.tier in TIER_COLOR ? (shop.tier as ShopTier) : "new";
        const color = TIER_COLOR[tier];
        const pm = new ymaps.Placemark(
          [shop.lat as number, shop.lng as number],
          {
            balloonContentHeader: `<b style="font-family:Manrope,sans-serif;font-size:14px">${esc(shop.name)}</b>`,
            balloonContentBody: `
              <div style="font-family:Manrope,sans-serif;font-size:12px;color:#666;padding:4px 0;line-height:1.6">
                <div><b style="color:${color}">${esc(t(TIER_LABEL[tier].ru, TIER_LABEL[tier].uz))}</b> — ${esc(shop.reason)}</div>
                <div>${esc(t("Принёс за всё время", "Butun davr uchun keltirgan"))}: <b>${esc(fmt(shop.ltv))}</b></div>
                <div>${esc(t("Заказов", "Buyurtmalar"))}: ${shop.orderCount}${shop.debt > 0 ? ` · ${esc(t("долг", "qarz"))} ${esc(fmt(shop.debt))}` : ""}</div>
              </div>
            `,
            hintContent: `${esc(shop.name)} — ${esc(fmt(shop.ltv, true))}`,
          },
          {
            // Булавка со значком лавки, а не круг: круги на этой карте заняты
            // агентами, и две роли не должны выглядеть одинаково.
            iconLayout: "default#imageWithContent",
            iconImageHref: `data:image/svg+xml,${encodeURIComponent(shopPinSvg(color, animated))}`,
            iconImageSize: PIN_SIZE,
            // Привязка к острию: метка стоит на своём адресе, а не парит над
            // ним центром картинки.
            iconImageOffset: PIN_ANCHOR,
            balloonPanelMaxMapArea: 0,
            // Ниже меток агентов: люди важнее точек, их метка не должна
            // оказаться под магазином.
            zIndex: 100,
          },
        );
        map.geoObjects.add(pm);
        return { pm, coords: [shop.lat as number, shop.lng as number], visible: true };
      });
      shopMarkersRef.current = markers;

      const declutter = () => {
        const div = mapDivRef.current;
        if (!div) return;
        const projection = map.options.get("projection");
        const zoom = map.getZoom();
        // Окно карты в координатах СТРАНИЦЫ — ровно в тех, что отдаёт
        // globalToPage. Раньше здесь стоял container.getSize(), то есть
        // размер контейнера от его собственного угла, и метки правее и ниже
        // середины карты объявлялись «за краем экрана» и пропадали.
        const rect = div.getBoundingClientRect();
        const view = {
          left:   rect.left + window.scrollX,
          top:    rect.top  + window.scrollY,
          width:  rect.width,
          height: rect.height,
        };
        const points = markers.map((m) => {
          const [x, y] = map.converter.globalToPage(projection.toGlobalPixels(m.coords, zoom));
          return { x, y };
        });

        const visible = visiblePins(points, view, PIN_FOOTPRINT);
        let shown = 0;
        visible.forEach((v, i) => {
          if (v) shown++;
          // Трогаем метку, только если её состояние правда меняется: карта
          // перерисовывает объект на каждый set, и лишние вызовы дёргают её
          // при обычном перетаскивании.
          if (v !== markers[i].visible) {
            markers[i].visible = v;
            markers[i].pm.options.set("visible", v);
          }
        });
        setShownShops(shown);
      };

      // Пересчёт после того, как карта остановилась: во время перетаскивания
      // boundschange приходит на каждый кадр.
      const onBoundsChange = () => {
        clearTimeout(timer);
        timer = setTimeout(declutter, 120);
      };
      map.events.add("boundschange", onBoundsChange);
      declutterRef.current = onBoundsChange;
      declutter();
    });

    // Уход со страницы: карта живёт дольше эффекта, и подписка на неё без
    // этого пережила бы компонент.
    return clear;
  }, [placedShops, showShops, mapReady, fmt, t]);

  /*
    Линия маршрута на карте, прочерчивается от начала дня к текущей точке.

    Рисуется одним объектом, который перестраивается по мере прорисовки:
    добавлять по точке отдельными объектами значило бы класть на карту
    несколько сотен геообъектов и ронять её на телефоне.

    Прорисовка останавливается при смене выбора: иначе две анимации по
    очереди перестраивали бы один и тот же объект.
  */
  const trailRef = useRef<YandexPolyline | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const clear = () => {
      if (trailRef.current) {
        map.geoObjects.remove(trailRef.current);
        trailRef.current = null;
      }
    };
    clear();
    if (selected == null || trailPoints.length < 2) return;

    const ymaps = window.ymaps;
    if (!ymaps) return;

    const line = new ymaps.Polyline([], {}, {
      strokeColor: cssVar("--color-primary", "#3b6ea5"),
      strokeWidth: 4,
      strokeOpacity: 0.75,
      // Линия уходит под метки: маршрут — это фон для точек, а не наоборот.
      zIndex: 100,
    });
    map.geoObjects.add(line);
    trailRef.current = line;

    const anim = drawTrail(progress => {
      const upto = Math.max(2, Math.round(trailPoints.length * progress));
      line.geometry.setCoordinates(trailPoints.slice(0, upto));
    });

    return () => { anim.cancel(); clear(); };
  }, [selected, trailPoints, mapReady]);

  // Центрирование на выбранном агенте — только при смене выбора. Метки
  // приходят каждые тридцать секунд; зависи эффект от них, карта
  // возвращалась бы к агенту на каждом опросе, пока человек её двигает.
  // Поэтому свежие координаты читаются через ref, а не из зависимостей.
  const pointsRef = useRef(agentPoints);
  useEffect(() => { pointsRef.current = agentPoints; }, [agentPoints]);

  useEffect(() => {
    const map = mapRef.current;
    if (selected == null || !map || !mapReady) return;
    const agent = pointsRef.current.find(a => a.id === selected);
    if (!agent) return;
    map.setCenter([agent.lat as number, agent.lng as number], 15);
    markersMapRef.current.get(selected)?.balloon.open();
  }, [selected, mapReady]);

  return { mapDivRef, mapReady, mapError, shownShops, fitAll };
}
