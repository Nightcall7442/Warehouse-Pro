import { haversineKm } from "@contracts/geo";

export interface TerritoryCircle {
  id: number;
  centerLat: string | null;
  centerLng: string | null;
  radiusKm: string | null;
}

/**
 * Территория точки: та, в чей круг она попала.
 *
 * Круги соседних районов накладываются почти всегда, и брали первый попавшийся
 * по номеру: магазин в двухстах метрах от центра Чиланзара уходил в
 * Юнусабад, заведённый раньше. Из нескольких — тот, чей центр ближе.
 */
export function territoryAt(lat: number, lng: number, circles: readonly TerritoryCircle[]): number | null {
  let best: { id: number; km: number } | null = null;
  for (const c of circles) {
    if (c.centerLat == null || c.centerLng == null) continue;
    const km = haversineKm(lat, lng, Number(c.centerLat), Number(c.centerLng));
    if (km <= Number(c.radiusKm ?? 10) && (!best || km < best.km)) best = { id: c.id, km };
  }
  return best?.id ?? null;
}
