import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslate } from "@/i18n";
import { cssVar } from "@/lib/css-var";
import { escapeHtml, followSize, loadYandexMaps } from "@/lib/yandex-maps";
import type { Delivery } from "./DeliveryCard";

const TASHKENT = [41.2995, 69.2401];

/*
  Цвет читается из темы значением, а не переменной: SVG метки уходит в
  data:-адрес, отдельным документом, и var(--…) там не разбирается — метка
  выходила чёрной независимо от состояния доставки.
*/
const pinColor = (status: string | null) =>
  status === "out_for_delivery" ? cssVar("--color-warning-text", "darkorange")
  : status === "delivered" ? cssVar("--color-success-text", "seagreen")
  : cssVar("--color-primary-text", "slategray");

/**
 * Точки доставок на карте (планшет и компьютер).
 *
 * Скрипт карт эта страница не грузила: он был только у того, кто раньше
 * открывал карту слежения, — у курьера вместо карты стояла пустая карточка.
 * Не загрузился (нет связи) — карты нет, «На карте» остаётся в каждой строке.
 */
export function DeliveryMap({ deliveries }: { deliveries: Delivery[] | undefined }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<YandexMap | null>(null);
  const [failed, setFailed] = useState(false);

  const points = useMemo(() => (deliveries ?? [])
    .filter(d => d.shopGpsLat && d.shopGpsLng)
    .map(d => ({ at: [Number(d.shopGpsLat), Number(d.shopGpsLng)], name: d.shopName ?? t("Магазин", "Do'kon"), status: d.deliveryStatus })),
  [deliveries, t]);
  const any = points.length > 0;

  useEffect(() => {
    if (!any) return;
    let gone = false;
    loadYandexMaps()
      .then(ymaps => ymaps.ready(() => {
        if (gone || !box.current) return;
        setMap(new ymaps.Map(box.current, { center: TASHKENT, zoom: 12, controls: ["zoomControl", "fullscreenControl"] }));
      }))
      .catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [any]);

  useEffect(() => (map && box.current ? followSize(map, box.current) : undefined), [map]);

  useEffect(() => {
    const ymaps = window.ymaps;
    if (!map || !ymaps) return;
    const pins = points.map(p => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" fill="${pinColor(p.status)}" stroke="white" stroke-width="3"/></svg>`;
      const pin = new ymaps.Placemark(p.at, { balloonContentHeader: escapeHtml(p.name), hintContent: escapeHtml(p.name) }, {
        iconLayout: "default#image",
        iconImageHref: `data:image/svg+xml,${encodeURIComponent(svg)}`,
        iconImageSize: [32, 32],
        iconImageOffset: [-16, -16],
      });
      map.geoObjects.add(pin);
      return pin;
    });
    const bounds = points.length > 1 ? map.geoObjects.getBounds() : null;
    if (bounds) map.setBounds(bounds, { checkZoomRange: true, zoomMargin: 40 });
    else if (points[0]) map.setCenter(points[0].at, 14);
    return () => pins.forEach(pin => map.geoObjects.remove(pin));
  }, [map, points]);

  if (!any || failed) return null;
  // Карта — во вложенном блоке: пустой прямой потомок .page-stack спрятан, и карта в нём создалась бы нулевого размера.
  return (
    <section className="delivery-map" aria-label={t("Точки доставок на карте", "Yetkazish nuqtalari xaritada")}>
      <div ref={box} className="w-full h-full" />
    </section>
  );
}
