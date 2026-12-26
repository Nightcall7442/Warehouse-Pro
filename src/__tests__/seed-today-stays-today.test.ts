import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dayAgo, daysAgo, isDayOff } from "../../db/seed-dates";
import { businessDay } from "@contracts/business-time";

/**
 * «Сегодня» засева остаётся сегодня — в любой час прогона.
 *
 * 25.09.2026 съёмка лендинга засеяла базу в 00:15 UTC. Сегодняшние визиты
 * ставились на 8 утра, это «будущее», и откат «сейчас минус до получаса»
 * уводил их во вчера: «Мой день» и «План» на кадрах — «На сегодня визитов
 * нет», при подписи лендинга «Точки на сегодня… Был — отметил».
 *
 * 27.12.2026 то же вышло у справки в 00:50 по Ташкенту: дни засев считал по
 * часам машины, а у GitHub они UTC, где было ещё вчера. Дни — ташкентские.
 *
 * Нарочная поломка: в seed-dates.ts убери Math.max(…полночь…) — падает
 * «сразу после полуночи»; поставь откат вперёд (now + …) — «никогда в
 * будущем»; считай день от Date.now() без сдвига — «до пяти утра»; верни
 * в засев getDay() или planDate: daysAgo( — «засев берёт общие функции»;
 * убери geolocation из контекста мобилки — последний.
 */
/** Момент по ташкентским часам — на любой машине. */
const at = (h: number, m: number, day = "2026-09-25") => Date.parse(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:00`);
/** Число, которое драйвер запишет в колонку DATE: он берёт часы машины. */
const written = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("засев: сегодня — это сегодня", () => {
  it("сразу после полуночи сегодняшнее не уезжает во вчера", () => {
    for (const minute of [0, 1, 5, 14, 29]) {
      const now = at(0, minute);
      for (let i = 0; i < 50; i++) {
        const d = daysAgo(0, 0, now);
        expect(businessDay(d), `00:${minute} → ${d.toString()}`).toBe("2026-09-25");
      }
    }
  });

  it("никогда в будущем — в любой час", () => {
    for (let h = 0; h < 24; h++) {
      const now = at(h, 7);
      for (const off of [0, 3, 9]) expect(daysAgo(0, off, now).getTime()).toBeLessThanOrEqual(now);
    }
  });

  it("днём сегодняшнее — утро этого дня, вчерашнее — утро вчера", () => {
    const now = at(14, 0);
    const today = daysAgo(0, 0, now);
    expect(today.getTime()).toBeGreaterThanOrEqual(at(8, 0));
    expect(today.getTime()).toBeLessThan(at(9, 0));
    const y = daysAgo(1, 0, at(0, 10));
    expect(y.getTime()).toBeGreaterThanOrEqual(at(8, 0, "2026-09-24"));
    expect(y.getTime()).toBeLessThan(at(9, 0, "2026-09-24"));
  });

  it("до пяти утра по Ташкенту — тоже сегодня, хотя по UTC ещё вчера", () => {
    for (const [h, m] of [[0, 0], [0, 50], [4, 59], [5, 0], [23, 59]] as const) {
      const now = at(h, m, "2027-01-01");
      expect(businessDay(daysAgo(0, 0, now)), `${h}:${m}`).toBe("2027-01-01");
      expect(written(dayAgo(0, now)), `${h}:${m}`).toBe("2027-01-01");
      expect(written(dayAgo(1, now)), `${h}:${m}`).toBe("2026-12-31");
      expect(written(dayAgo(-9, now)), `${h}:${m}`).toBe("2027-01-10");
    }
  });

  it("воскресенье — выходной, но не сегодняшнее", () => {
    const now = at(0, 50, "2026-12-27"); // воскресенье
    expect(isDayOff(0, now)).toBe(false);
    expect([1, 2, 3, 4, 5, 6, 7].filter(n => isDayOff(n, now))).toEqual([7]);
  });

  it("засев берёт общие функции, а не часы машины", () => {
    for (const file of ["db/seed.ts", "db/seed-today.ts"]) {
      const seed = readFileSync(join(process.cwd(), file), "utf-8");
      expect(seed, file).toMatch(/import \{[^}]*\bdaysAgo\b[^}]*\} from "\.\/seed-dates"/);
      expect(seed, file).not.toMatch(/function daysAgo/);
      // День недели, число и месяц — только от dayAgo и monthRange.
      expect(seed.replace("dayAgo(0).getDate()", "").match(/\.[gs]et(Day|Date|Month|FullYear|Hours)\(/g), file).toBeNull();
      expect(seed.match(/\b(planDate|arrivalDate|supplyDate|expiresAt): (daysAgo\(|new Date\(Date)/g), file).toBeNull();
    }
  });

  it("съёмка мобилки выдаёт геолокацию", () => {
    const shots = readFileSync(join(process.cwd(), "scripts/screenshots.mjs"), "utf-8");
    const mobileCtx = shots.slice(shots.indexOf("async function shootMobile"));
    expect(mobileCtx).toMatch(/newContext\(\{[\s\S]*?geolocation: \{ latitude: [\d.]+, longitude: [\d.]+ \}, permissions: \["geolocation"\]/);
  });
});
