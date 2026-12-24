import { haversineKm } from "@contracts/geo";

/* ═══════════════════════════════════════════════════════════════════════════
   Сколько человек пробыл у магазина — по точкам следа.

   ── Что было ────────────────────────────────────────────────────────────────

   И разбор дня, и проверка визита брали первую и последнюю точку в зоне за
   ВЕСЬ день. Проехал мимо в девять утра и в четыре — «семь часов в магазине».
   Два магазина через дорогу — время обоих складывалось дважды. А короткий
   промежуток между двумя точками, наоборот, читался как короткий визит: «был
   три минуты», подозрение, минус к KPI. Хотя стоящий телефон точек не шлёт
   вовсе — новая появляется, только когда человек прошёл полсотни метров.

   ── Что теперь ──────────────────────────────────────────────────────────────

   Заход — непрерывный отрезок следа внутри зоны, и у него два ответа:

       minutes — не меньше этого: от первой точки внутри до последней;
       atMost  — не больше этого: от последней точки снаружи перед заходом
                 до первой снаружи после. Не хватает точки с любой из сторон —
                 верхней границы нет (null): мы не знаем.

   Обвинить в слишком коротком визите можно только по второму.
   ═══════════════════════════════════════════════════════════════════════════ */

export interface TimedPoint {
  lat: number;
  lng: number;
  at: Date;
}

export interface Stay {
  from: Date;
  to: Date;
  minutes: number;
  atMost: number | null;
}

/**
 * Точность хуже этой — точку не считаем.
 *
 * Телефон в подвале отдаёт координату с погрешностью в километры, а
 * «приблизительное местоположение» Android 12+ сдвигает её до двух нарочно.
 * Такая точка не сообщает, где человек был, зато добавляет к пробегу пару
 * километров, а в проверке визита читалась как «агент был в полутора
 * километрах от магазина».
 */
export const MAX_ACCURACY_M = 200;

/** Точность не сообщили (старые сборки) — точку берём; меньше нуля — приёмник сам места не знает. */
export const isAccurate = (metres: number | string | null | undefined): boolean =>
  metres == null || (Number(metres) >= 0 && Number(metres) <= MAX_ACCURACY_M);

/** Молчал дольше — телефон был выключен, а не стоял на месте: заход окончен. */
const MAX_SILENCE_MS = 3 * 3_600_000;

export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

/** Заходы в зону магазина. След — по времени. */
export function staysNear(track: readonly TimedPoint[], shop: { lat: number; lng: number }, radiusM: number): Stay[] {
  const stays: Stay[] = [];
  let outside: Date | null = null;
  let from: Date | null = null;
  let to: Date | null = null;
  const close = (next: Date | null) => {
    if (from && to) stays.push({ from, to, minutes: minutesBetween(from, to), atMost: outside && next ? minutesBetween(outside, next) : null });
    from = null;
    to = null;
  };

  for (const p of track) {
    if (haversineKm(shop.lat, shop.lng, p.lat, p.lng) * 1000 > radiusM) {
      close(p.at);
      outside = p.at;
      continue;
    }
    if (to && p.at.getTime() - (to as Date).getTime() > MAX_SILENCE_MS) {
      close(null);
      outside = null;
    }
    from ??= p.at;
    to = p.at;
  }
  close(null);
  return stays;
}

/** Какой из заходов — этот визит: ближайший к отметке, а без неё самый долгий. */
export function visitStay(stays: readonly Stay[], visitedAt: Date | null | undefined): Stay | null {
  if (stays.length === 0) return null;
  const mark = visitedAt?.getTime();
  const away = (s: Stay) => (mark === undefined ? 0 : Math.max(0, s.from.getTime() - mark, mark - s.to.getTime()));
  return stays.reduce((best, s) => {
    const d = away(s) - away(best);
    return d < 0 || (d === 0 && s.minutes > best.minutes) ? s : best;
  });
}

/** Минуты в магазинах без двойного счёта: зоны соседних точек накладываются. */
export function minutesTogether(stays: readonly Stay[]): number {
  const byStart = [...stays].sort((a, b) => a.from.getTime() - b.from.getTime());
  let total = 0;
  let end = -Infinity;
  for (const s of byStart) {
    total += Math.max(0, s.to.getTime() - Math.max(s.from.getTime(), end));
    end = Math.max(end, s.to.getTime());
  }
  return Math.round(total / 60_000);
}

const VISIT_HOUR_MS = 3_600_000;

/**
 * Молчал ли телефон в час визита.
 *
 * Китайские прошивки гасят слежение среди дня, в подвале место не
 * определяется. Утренние точки есть, у магазина — ни одной, и честный агент
 * выглядел «в пяти километрах от магазина», а выключивший GPS на весь день —
 * чистым. Нет точек рядом с визитом — это «проверить нечем», как и пустой день.
 */
export function silentAt(track: readonly TimedPoint[], visitedAt: Date | null | undefined): boolean {
  if (!visitedAt) return false;
  const mark = visitedAt.getTime();
  return !track.some(p => Math.abs(p.at.getTime() - mark) <= VISIT_HOUR_MS);
}
