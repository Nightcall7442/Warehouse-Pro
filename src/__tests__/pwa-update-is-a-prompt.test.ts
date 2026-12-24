/**
 * Выкладка не перезагружает вкладку оператора посреди работы.
 *
 * autoUpdate + skipWaiting делали window.location.reload() на каждой новой
 * версии — при почти ежедневных выкладках оператор терял набранный приход.
 * Здесь закреплено: режим prompt, skipWaiting выключен, компонент смонтирован
 * в корне, а перезагрузку решают только правила lib/app-update.ts. Сами
 * правила — когда можно, а когда нельзя — проверяет app-update.test.tsx.
 *
 * Нарочная поломка: верни registerType: "autoUpdate" — первая проверка падает.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf-8");
/** Без комментариев: шапка файла описывает прежний reload словами. */
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\r\n]*/g, "");

describe("обновление приложения — не посреди работы", () => {
  it("служебный работник в режиме prompt и без skipWaiting", () => {
    const vite = read("vite.config.ts");
    expect(vite).toMatch(/registerType:\s+"prompt"/);
    expect(vite).toMatch(/skipWaiting:\s+false/);
  });

  it("UpdatePrompt смонтирован в корне, а перезагрузку отдаёт правилам", () => {
    expect(read("src/main.tsx")).toContain("<UpdatePrompt />");
    const cmp = stripComments(read("src/components/UpdatePrompt.tsx"));
    expect(cmp).toContain("useRegisterSW");
    // Библиотека перезагрузила бы разом все вкладки — и ту, где заполняют приход.
    expect(cmp).toContain("onNeedReload: () => {}");
    expect(cmp.match(/location\.reload/g)).toHaveLength(1);
    expect(cmp).toMatch(/createAppUpdate\(\{\s*reload: \(\) => window\.location\.reload\(\),/);
  });
});
