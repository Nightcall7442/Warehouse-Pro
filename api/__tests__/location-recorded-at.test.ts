import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Время съёмки GPS-точки отделено от времени её получения.
 *
 * Точки копятся в буфере устройства, пока агент вне зоны покрытия, и
 * заливаются пачкой при первом сигнале. Времени съёмки не было, и сервер
 * ставил время вставки: на карте супервайзера агент весь день «стоял» на месте
 * последней связи, а в 17:40 мгновенно проезжал весь маршрут. На вопрос «где ты
 * был в два часа дня» ответить было нечем, хотя точка физически сохранена.
 *
 * Главное здесь — что created_at НЕ заменён. Время съёмки приходит от клиента,
 * а часы на телефоне ставит владелец телефона; строить на нём проверку геозоны
 * значило бы дать возможность задним числом «оказаться» где угодно.
 */

/*
  Приём времени (границы, сбитые часы, негодное значение) и показ на карте —
  поведением, в agent-points.test.ts; след дня — в visit-honest-agent.test.ts.
  Здесь остались два запрета, которые поведением не поймать.
*/
const read = (...p: string[]) => readFileSync(join(process.cwd(), "api", ...p), "utf8").replace(/\r\n/g, "\n");

describe("устройство в проверках безопасности не участвует", () => {
  it("created_at никто не ставит руками", () => {
    // На нём стоит проверка геозоны: присланное время её бы обмануло.
    const points = read("services", "agent-points.ts");
    const insert = points.slice(points.indexOf("export async function savePoints"), points.indexOf("export async function latestPoints"));
    expect(insert).toContain("db.insert(agentLocations)");
    expect(insert, "createdAt задаётся вручную — проверку визита можно будет обмануть").not.toMatch(/createdAt:/);
    expect(read("agent-router.ts")).not.toContain("insert(agentLocations)");
  });

  it("чей это день, проверка визита решает по времени получения", () => {
    // Время съёмки в ней есть — для длительности: точки без связи приезжают
    // пачкой, и час в магазине был «2 мин». Но отбирать точки дня по нему
    // нельзя: задним числом «оказаться» у магазина не должно выходить.
    // Поведение — в visit-honest-agent.test.ts.
    const antifraud = read("services", "anti-fraud.ts");
    expect(antifraud).toMatch(/gte\(agentLocations\.createdAt, dayStart\)/);
    expect(antifraud).toMatch(/gte\(agentLocations\.createdAt, r\.start\)/);
    expect(antifraud, "отбор точек дня перешёл на время от устройства").not.toMatch(/(gte|lte|COALESCE)\([^)]*agentLocations\.recordedAt/);
  });
});
