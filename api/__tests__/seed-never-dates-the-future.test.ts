import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { hoursAfter } from "../../db/seed-dates";
import { roadOf } from "../../db/seed-roads";
import { cleanTrack, staysNear, visitStay } from "../services/visit-stay";
import { GEOFENCE_RADIUS, MIN_VISIT_DURATION } from "../services/anti-fraud";
import { pathLengthKm } from "@contracts/geo";

/**
 * Засев — история, а не план: ни одна дата в нём не в будущем.
 *
 * daysAgo отсчитывал часы от восьми утра, а заказы просили ещё «8 +» сверху:
 * сегодняшние ложились на 16:00–01:00 следующего дня. При утреннем прогоне
 * CI (12:46 UTC, 21.09.2026) они стояли в списке выше только что оформленного
 * заказа, e2e «жизнь заказа» не находила свой заказ на первой странице, и
 * упали оба открытых PR — ни один из них список не трогал. Вечерний прогон
 * накануне проходил.
 *
 * Сам daysAgo проверяется поведением в src/__tests__/seed-today-stays-today.test.ts.
 * Засев зовёт базу при импорте, поэтому вызовы в нём — по тексту.
 * Нарочная поломка: верни «8 +» в вызов — падает «от восьми утра»; верни
 * доставке «createdAt.getTime() + …» или убери Math.min из hoursAfter —
 * падает «доставка и слово магазина».
 */
const seed = fs.readFileSync(path.resolve(process.cwd(), "db/seed.ts"), "utf8").replace(/\r\n/g, "\n");

describe("засев не датирует будущим", () => {
  it("часы заказов — от восьми утра один раз, а не дважды", () => {
    expect(seed).toContain("const createdAt = daysAgo(daysBack, Math.floor(rnd() * 10));");
    expect(seed).not.toContain("daysAgo(daysBack, 8 +");
  });

  /*
    Сегодняшний доставленный заказ в 12:20 получал «доставлен» в 17:20 и
    «подтверждён магазином» в 21:20 — «Контроль» и курьер показывали то,
    чего ещё не было (26.09.2026).
  */
  it("доставка и слово магазина — не позже «сейчас»", () => {
    const now = new Date(2026, 8, 25, 12, 46).getTime();
    const created = new Date(2026, 8, 25, 12, 20);
    expect(hoursAfter(created, 5, now).getTime()).toBe(now);
    expect(hoursAfter(created, 9, now).getTime()).toBe(now);
    // Вчерашнее событие остаётся на своём часе — ограничитель трогает только будущее.
    expect(hoursAfter(new Date(2026, 8, 24, 9, 0), 9, now)).toEqual(new Date(2026, 8, 24, 18, 0));

    for (const field of ["deliveredAt", "shopConfirmedAt", "shopDisputedAt"]) {
      expect(seed, field).toMatch(new RegExp(`\\b${field}: [^\\n]*\\? hoursAfter\\(createdAt, `));
    }
    expect(seed, "метка времени снова считается от createdAt без ограничителя").not.toMatch(/createdAt\.getTime\(\) \+/);
  });
});

/**
 * Дорога сегодняшнего обхода: по ней карта рисует линию и считает километры, а
 * KPI судит визиты — образцовый агент не должен выйти обманщиком.
 *
 * Нарочная поломка в roadOf: точки от start с шагом за end, «part * 0.8 : 1»
 * (в магазин — скачком), отметка в начале отрезка, WALK = 1 — падает своё.
 */
describe("засев: дорога обхода", () => {
  const stops = [{ lat: 41.5581, lng: 60.6227 }, { lat: 41.5312, lng: 60.6089 }, { lat: 41.5442, lng: 60.6537 }];
  const at = (time: string) => Date.parse(`2026-12-27T${time}:00+05:00`);

  it.each([["днём", "10:00", "13:00", 0.4], ["ночью, через час после полуночи", "00:00", "00:50", 1.2]])("%s: линия без скачков, от начала до «сейчас»", (_, from, to, step) => {
    const { points, marks } = roadOf(stops, at(from), at(to));
    const times = points.map(p => p.at.getTime());
    expect(times.at(-1)).toBe(at(to));
    expect(times[0]).toBeGreaterThanOrEqual(at(from));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(cleanTrack(points)).toHaveLength(points.length);
    const line = points.map(p => [p.lat, p.lng] as const);
    expect(pathLengthKm(line)).toBeGreaterThan(6);
    expect(Math.max(...line.slice(1).map((p, i) => pathLengthKm([line[i], p])!))).toBeLessThan(step);
    // Отметка на каждый пройденный магазин, а в последний он ещё идёт.
    expect(marks).toHaveLength(stops.length - 1);
    expect(staysNear(points, stops[2], GEOFENCE_RADIUS)).toEqual([]);
  });

  it.each([["10:00", "13:00"], ["00:00", "00:50"]])("%s–%s: на отметке стоял у магазина и пробыл сколько нужно", (from, to) => {
    const { points, marks } = roadOf(stops, at(from), at(to));
    for (const [i, mark] of marks.entries()) {
      const stay = visitStay(staysNear(points, stops[i], GEOFENCE_RADIUS), mark)!;
      expect(stay.from.getTime()).toBeLessThanOrEqual(mark.getTime());
      expect(stay.to.getTime()).toBeGreaterThanOrEqual(mark.getTime() - 120_000);
      expect(stay.minutes).toBeGreaterThanOrEqual(MIN_VISIT_DURATION);
    }
  });
});
