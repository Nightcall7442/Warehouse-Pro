/**
 * Отчёт мерчандайзера по плану — один.
 *
 * Отчёт с чек-листом на сотни строк шёл с телефона с таймаутом 15 с: на
 * слабой связи в магазине ответ рвался после того, как сервер уже вставил
 * строку, мерчандайзер жал «повторить» — и по одному визиту выходило два
 * отчёта в контроле. Повтор возвращает первый отчёт — и дополняет его: ответа
 * человек не видел и мог доснять полку. Визит закрывается вместе с отчётом.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as t from "@db/schema";
import { MerchandiserService } from "../services/merchandiser";
import { everyTable, memoryDb } from "./helpers/memory-db";

let mem: ReturnType<typeof memoryDb>;
const send = (over: Record<string, unknown> = {}, userId = 10) =>
  MerchandiserService.submitReport(mem.db, 1, userId, { planId: 5, shopId: 3, photos: ["https://s3/visits/1.jpg"], checklist: [], ...over });
const reports = () => mem.rows(t.visitReports);
const visit = () => { const [p] = mem.rows(t.dailyPlans); return `${p.status} ${p.visited_at}`; };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-24T09:00:00Z"), toFake: ["Date"] });
  mem = memoryDb(everyTable());
  mem.put(t.dailyPlans, { id: 5, tenantId: 1, agentId: 10, shopId: 3, planDate: "2026-12-24", status: "planned" });
});
afterEach(() => { vi.useRealTimers(); });

describe("merchandiser.submitReport", () => {
  it("повтор по тому же плану возвращает первый отчёт, второй строки нет", async () => {
    const first = await send();
    expect(first).toEqual({ success: true, reportId: expect.any(Number) });
    expect(await send()).toEqual({ ...first, duplicate: true });
    expect(reports()).toHaveLength(1);
    expect(visit()).toBe("visited 2026-12-24 09:00:00");
  });

  it("досняли полку и отправили снова — новые снимки и заметка не выброшены", async () => {
    await send({ checklist: [{ productId: 1, productName: "Кола", present: true }] });
    await send({ photos: ["https://s3/visits/1.jpg", "https://s3/visits/2.jpg"], competitorNotes: "Пепси по 9 000" });
    expect(reports()).toMatchObject([{
      photos: ["https://s3/visits/1.jpg", "https://s3/visits/2.jpg"], competitor_notes: "Пепси по 9 000",
      checklist: [{ productId: 1, productName: "Кола", present: true }],
    }]);
  });

  it("отчёт лёг раньше, а визит остался открытым — повтор его закрывает", async () => {
    mem.put(t.visitReports, { id: 1, tenantId: 1, shopId: 3, userId: 10, planId: 5, photos: "[]", checklist: "[]" });
    await send();
    expect(visit()).toBe("visited 2026-12-24 09:00:00");
  });

  it("время визита — когда отчёт собрали, и повтором оно не сдвигается", async () => {
    await send({ recordedAt: "2026-12-24T06:30:00.000Z" });
    vi.setSystemTime(new Date("2026-12-24T12:00:00Z"));
    await send();
    expect(visit()).toBe("visited 2026-12-24 06:30:00");
  });

  it("чужой план — отказ, как и раньше", async () => {
    await expect(send({}, 11)).rejects.toThrow("другому сотруднику");
    expect(reports()).toHaveLength(0);
  });

  it("отчёт по другому магазину на чужой план визита — отказ", async () => {
    await expect(send({ shopId: 4 })).rejects.toThrow("по магазину этого плана");
    expect(reports()).toHaveLength(0);
  });
});
