// @vitest-environment jsdom
/**
 * Метки людей на карте двигаются, а не рисуются заново каждые полминуты.
 *
 * Было: опрос снимал все метки и ставил снова — открытая подсказка закрывалась,
 * пока её читали.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncAgentMarks, type AgentMark } from "./agent-marks";
import type { TrackedAgent } from "./agent-roster";

const log: string[] = [];
const ymaps = { Placemark: vi.fn(function (this: Record<string, unknown>, coords: number[], says: { balloonContentHeader: string; balloonContentBody: string }) {
  log.push(`новая ${coords.join()}`);
  Object.assign(this, {
    says, geometry: { setCoordinates: (c: number[]) => log.push(`место ${c.join()}`) },
    options: { set: (name: string) => log.push(`вид ${name}`) }, properties: { set: (_n: string, v: string) => log.push(`слова ${v.replace(/<[^>]+>/g, " ").trim()}`) },
  });
}) } as unknown as YandexMaps;
const map = { geoObjects: { add: () => {}, remove: () => log.push("снята") } } as unknown as YandexMap;
const agent = (id: number, over: Partial<TrackedAgent> = {}): TrackedAgent =>
  ({ id, name: `Агент ${id}`, state: "online", at: new Date("2026-12-24T06:00:00Z"), lat: 41.3, lng: 69.2, batteryLevel: 80, accuracy: 10, mocked: false, ...over });

let marks: Map<number, AgentMark>;
const sync = (...agents: TrackedAgent[]) => { log.length = 0; syncAgentMarks(ymaps, map, marks, agents, ru => ru); return [...log]; };
beforeEach(() => { marks = new Map(); });

describe("метки людей", () => {
  it("ничего не изменилось — карту не трогаем", () => {
    expect(sync(agent(1), agent(2))).toEqual(["новая 41.3,69.2", "новая 41.3,69.2"]);
    expect(sync(agent(1), agent(2))).toEqual([]);
  });

  it("поехал — метка передвинута, та же самая: открытая подсказка не закрывается", () => {
    sync(agent(1));
    const before = marks.get(1)!.pm;
    expect(sync(agent(1, { lat: 41.4 }))).toEqual(["место 41.4,69.2"]);
    expect(marks.get(1)!.pm).toBe(before);
  });

  it("пропал со связи — меняются цвет и слова; ушёл из списка — снимается один он", () => {
    sync(agent(1), agent(2));
    expect(sync(agent(1), agent(2, { state: "stale" }))).toEqual(["вид iconImageHref", "слова Сигнал был — 24.12 11:00 Заряд телефона: 80%"]);
    expect(sync(agent(1))).toEqual(["снята"]);
    expect([...marks.keys()]).toEqual([1]);
  });

  it("подменённая точка названа; имя с угловой скобкой остаётся именем", () => {
    sync(agent(1, { mocked: true, name: "<img src=x>" }));
    const says = (marks.get(1)!.pm as unknown as { says: { balloonContentHeader: string; balloonContentBody: string } }).says;
    expect(says.balloonContentBody).toContain("Точка подменена");
    expect(says.balloonContentHeader).toContain("&lt;img src=x&gt;");
  });
});
