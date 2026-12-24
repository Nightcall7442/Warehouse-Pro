import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Лента вкладок на телефоне шире экрана (hooks/useChosenInView).
 *
 * «Склад» по ссылке на «Машины» открывался с вкладкой за правым краем: вкладки
 * машин и складов приходят с сервера позже, а лента подъезжала один раз, до
 * них. У агента так же терялись «Доставлены». Поведение проверяет
 * agent-orders-screen; здесь — что правилу следуют все страницы с такой лентой.
 */
const dir = join(process.cwd(), "src/pages");
const pages = readdirSync(dir).filter(f => f.endsWith(".tsx")).map(f => ({ f, src: readFileSync(join(dir, f), "utf8") }));

describe("выбранная вкладка на виду", () => {
  it("вкладка живёт в адресе — страница ставит её в видимую часть ленты", () => {
    const strips = pages.filter(p => /className="(?:[\w-]+ )?(?:tabs-strip|goods-chips)"/.test(p.src) && /useUrlState[<(]|useSearchParams\(/.test(p.src));
    expect(strips.map(p => p.f).sort()).toEqual(expect.arrayContaining(["AgentOrders.tsx", "Reports.tsx", "Settings.tsx", "Warehouse.tsx"]));
    expect(strips.filter(p => !/ref=\{strip\}/.test(p.src) || !p.src.includes("useChosenInView")).map(p => p.f)).toEqual([]);
  });

  it("складу известно число вкладок: «Машины» и «Перемещения» приходят позже", () => {
    expect(pages.find(p => p.f === "Warehouse.tsx")!.src).toContain("useChosenInView(activeTab, tabs.length)");
  });

  it("ленту крутят саму, а не страницу вместе с ней", () => {
    const own = pages.filter(p => /(?:strip|tabsRef)\.current[^;]*scrollIntoView/.test(p.src)).map(p => p.f);
    expect(own).toEqual([]);
  });
});
