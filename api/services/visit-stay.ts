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

       minutes — от первой точки внутри до последней, вместе с отлучками короче
                 десяти минут;
       atMost  — не больше этого: от последней точки снаружи перед заходом
                 до первой снаружи после. Не хватает точки с любой из сторон —
                 верхней границы нет (null): мы не знаем.

   Обвинить в слишком коротком визите можно только по второму.

   ── Почему отлучка — ещё не уход ────────────────────────────────────────────

   Заход закрывала первая же точка снаружи. А телефон в помещении берёт место
   по соседним Wi-Fi, и роутер, переехавший с другой улицы, уводит его на
   километр — на одну точку. Сорок минут у магазина рассыпались на два захода,
   и ближний к отметке был «не дольше 4 мин»: подозрение, минус к «Честности»
   и предложение удержать из зарплаты. То же у магазина, отмеченного на карте в
   полукилометре от дверей: след сам скачет через границу зоны.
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

/**
 * Быстрее этого между двумя точками человек не ездит.
 *
 * Одиночный выброс GPS уводит точку на десятки километров и возвращает
 * обратно. В пробеге это даёт лишние полсотни километров на ровном месте, и
 * именно так дневной пробег превращается в число, которому никто не верит.
 * 150 км/ч — с запасом на трассу; всё, что выше, — прыжок приёмника.
 */
const MAX_SPEED_KMH = 150;

/** Сколько следующих точек решают, кто соврал: прежняя точка или новая. */
const WITNESSES = 10;

/** Молчал дольше — телефон был выключен, а не стоял на месте: заход окончен. */
const MAX_SILENCE_MS = 3 * 3_600_000;

/**
 * Вернулся раньше — не уходил. Столько живёт ошибка места: на ходу телефон пишет
 * точку раз в две минуты, на месте — раз в десять. Дольше — это уже поездка:
 * проехавший мимо туда и обратно в магазине не был.
 */
const BRIEF_AWAY_MS = 10 * 60_000;

export const minutesBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));

/**
 * Очистка следа.
 *
 * Два шага и оба нужны: сначала выбрасываем заведомо неточные точки, потом —
 * прыжки, до которых доехать было невозможно. Порядок важен: неточная точка
 * часто и есть прыжок, и убрав её первой, мы не оборвём нормальный след.
 */
export function cleanTrack<T extends TimedPoint & { accuracy?: number | null }>(raw: readonly T[]): T[] {
  const byTime = [...raw].sort((a, b) => a.at.getTime() - b.at.getTime());
  const accurate = byTime.filter(p => isAccurate(p.accuracy));

  const out: T[] = [];
  for (let i = 0; i < accurate.length; i++) {
    const p = accurate[i];
    const prev = out[out.length - 1];
    if (!prev || reachable(prev, p)) { out.push(p); continue; }
    /*
      Прыжок. Раньше виноватой всегда считалась новая точка — и если кривой
      была ПЕРВАЯ (телефон проснулся с последним местом из другого города), за
      ней выбрасывался весь день: одна точка из сотни. Кто соврал, говорят
      следующие точки: с кем из двух они сходятся.
    */
    const next = accurate.slice(i + 1, i + 1 + WITNESSES);
    if (next.filter(q => reachable(p, q)).length <= next.filter(q => reachable(prev, q)).length) continue;
    // Прежних — одна-две, и дальше след идёт не от них: это они кривые. Больше
    // — дорога (поезд быстрее 150 км/ч), её начало остаётся.
    if (out.length <= 2) out.length = 0;
    out.push(p);
  }
  return out;
}

/** Мог ли человек доехать от одной точки до другой. Две точки одной секундой — частая запись, а не прыжок. */
function reachable(a: TimedPoint, b: TimedPoint): boolean {
  const hours = (b.at.getTime() - a.at.getTime()) / 3_600_000;
  return hours <= 0 || haversineKm(a.lat, a.lng, b.lat, b.lng) / hours <= MAX_SPEED_KMH;
}

/** Заходы в зону магазина. След — по времени. */
export function staysNear(track: readonly TimedPoint[], shop: { lat: number; lng: number }, radiusM: number): Stay[] {
  const stays: Stay[] = [];
  /** Последняя точка снаружи. */
  let outside: Date | null = null;
  /** Идущий заход: последняя точка снаружи до него и первая — после. */
  let stay: { from: Date; to: Date; before: Date | null; left: Date | null } | null = null;
  const close = (s: NonNullable<typeof stay>) => {
    stays.push({ from: s.from, to: s.to, minutes: minutesBetween(s.from, s.to), atMost: s.before && s.left ? minutesBetween(s.before, s.left) : null });
  };

  for (const p of track) {
    if (haversineKm(shop.lat, shop.lng, p.lat, p.lng) * 1000 > radiusM) {
      if (stay) stay.left ??= p.at;
      outside = p.at;
      continue;
    }
    const since = (then: Date) => p.at.getTime() - then.getTime();
    if (stay && (since(stay.to) > MAX_SILENCE_MS || (stay.left && since(stay.left) > BRIEF_AWAY_MS))) {
      close(stay);
      stay = null;
    }
    stay ??= { from: p.at, to: p.at, before: outside, left: null };
    stay.to = p.at;
    stay.left = null;
  }
  if (stay) close(stay);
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
