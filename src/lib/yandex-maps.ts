/**
 * Скрипт Яндекс.Карт — один на страницу, один загрузчик на все экраны.
 *
 * Жил внутри карты супервайзера. Карте продаж в «Отчётах» нужен тот же
 * скрипт, и вторая копия загрузчика — это ровно та беда, от которой его
 * чинили: «api is already enabled on this page with same namespace», когда
 * второй тег добавляют, пока первый ещё грузится (прогон 20.09.2026). Теперь
 * загрузчик общий: сначала ищет уже добавленный тег и ждёт его, свой —
 * помечает, а одновременные вызовы получают одно и то же обещание.
 */

/**
 * Ключ Яндекс.Карт.
 *
 * Значение в коде — запасное, на случай сборки без переменной: локально, из
 * форка, в тесте. Секретом оно не является — ключ карт уходит в браузер
 * вместе с бандлом при любом способе хранения, и ограничен на стороне
 * Яндекса списком доменов, а не тайной.
 *
 * Переменную читать всё равно нужно: у разных сред разные списки доменов, и
 * ключ иногда меняют.
 */
export const YANDEX_MAPS_API_KEY: string = import.meta.env.VITE_YANDEX_MAPS_API_KEY || "dd072e98-24e7-4b2e-b328-2989bd981fa5";

let loading: Promise<YandexMaps> | null = null;

/** Скрипт загружен — window.ymaps; отказ — сеть или ключ, тогда следующий вызов попробует заново. */
export function loadYandexMaps(): Promise<YandexMaps> {
  if (window.ymaps) return Promise.resolve(window.ymaps);
  if (loading) return loading;
  loading = new Promise<YandexMaps>((resolve, reject) => {
    const done = () => (window.ymaps ? resolve(window.ymaps) : fail());
    const fail = () => { loading = null; reject(new Error("Яндекс.Карты не загрузились")); };

    const existing = document.querySelector<HTMLScriptElement>("script[data-ymaps]");
    if (existing) {
      existing.addEventListener("load", done, { once: true });
      existing.addEventListener("error", () => { existing.remove(); fail(); }, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.dataset.ymaps = "1";
    script.src = `https://api-maps.yandex.ru/2.1/?apikey=${YANDEX_MAPS_API_KEY}&lang=ru_RU`;
    script.onload = done;
    // Тег с отказом убирается: иначе повторная попытка нашла бы его и ждала
    // события, которое уже не придёт.
    script.onerror = () => { script.remove(); fail(); };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * Карта держит размер своего блока.
 *
 * Сама она меряет блок один раз, при создании: планшет повернули или окно
 * сузили — и сбоку оставалась пустая полоса.
 */
export function followSize(map: YandexMap, box: HTMLElement): () => void {
  const watch = new ResizeObserver(() => map.container.fitToViewport());
  watch.observe(box);
  return () => watch.disconnect();
}

/**
 * Подписи в подсказках карты собираются строкой и уходят в innerHTML самой
 * карты. Имя магазина и имя сотрудника вводит человек, и кавычка в названии
 * («Магазин "Меркурий"») ломала бы разметку подсказки, а угловая скобка — не
 * только её.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, c =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;");
}

/** Описание Яндекс.Карт — только то, что приложение зовёт на самом деле. */
declare global {
  interface YandexPlacemark {
    balloon: { open(): void };
    geometry: { setCoordinates(coords: number[]): void };
    options: { set(name: string, value: unknown): void };
    properties: { set(name: string, value: unknown): void };
  }

  /** Пересчёт координат в пиксели — из него и растёт разведение меток. */
  interface YandexProjection {
    toGlobalPixels(coords: number[], zoom: number): number[];
  }

  interface YandexMap {
    geoObjects: {
      add(object: YandexPlacemark | YandexPolyline): void;
      remove(object: YandexPlacemark | YandexPolyline): void;
      /** null, пока на карте нет ни одного объекта. Нужен CourierDeliveries:
          описание карты здесь общее для всех страниц, и убирать из него метод,
          которым пользуется соседняя, нельзя. */
      getBounds(): number[][] | null;
    };
    controls: {
      get(name: string): {
        options: { set(options: { position: { left?: number; right?: number; top?: number; bottom?: number } }): void };
      } | undefined;
    };
    setBounds(bounds: number[][], options?: { checkZoomRange?: boolean; zoomMargin?: number }): void;
    setCenter(center: number[], zoom?: number): void;
    getZoom(): number;
    container: { getSize(): number[]; fitToViewport(): void };
    converter: { globalToPage(globalPixels: number[]): number[] };
    options: { get(name: "projection"): YandexProjection };
    events: {
      add(type: string, handler: () => void): void;
      remove(type: string, handler: () => void): void;
    };
  }

  /** Ломаная маршрута: геометрия перестраивается по мере прорисовки. */
  interface YandexPolyline {
    geometry: { setCoordinates(coords: number[][]): void };
  }

  interface YandexMaps {
    ready(callback: () => void): void;
    Map: new (element: HTMLElement, options: { center: number[]; zoom: number; controls?: string[] }) => YandexMap;
    Placemark: new (
      geometry: number[],
      properties: { balloonContentHeader?: string; balloonContentBody?: string; hintContent?: string },
      options: {
        iconLayout?: string;
        iconImageHref?: string;
        iconImageSize?: number[];
        iconImageOffset?: number[];
        balloonPanelMaxMapArea?: number;
        /** Метки магазинов уводятся под метки агентов: люди важнее точек. */
        zIndex?: number;
      },
    ) => YandexPlacemark;
    Polyline: new (
      geometry: number[][],
      properties: Record<string, unknown>,
      options: {
        strokeColor?: string;
        strokeWidth?: number;
        strokeOpacity?: number;
        zIndex?: number;
      },
    ) => YandexPolyline;
  }

  interface Window {
    // Absent until the api-maps.yandex.ru script has loaded.
    ymaps?: YandexMaps;
  }
}
