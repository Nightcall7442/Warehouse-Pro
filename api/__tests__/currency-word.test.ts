/**
 * «9 000 000 сум» в узбекском уведомлении — русское слово посреди узбекского.
 *
 * Экран это чинил сам (useCurrency), а уведомления о долгах, причина удержания и
 * ответы бота брали слово из настроек как есть. Правило теперь одно на всех —
 * contracts/currency-word.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { currencySymbolFor } from "@contracts/currency-word";
import { holdReasonText, overdueHoldReason } from "@contracts/hold-reason";

describe("слово валюты — на языке читающего", () => {
  it("«сум», как бы его ни записали в настройках", () => {
    for (const own of ["сум", "Сум ", "сўм", "so'm", "soʻm", "so‘m", "so’m", "soʼm", "", null, undefined]) {
      expect([currencySymbolFor(own, "ru"), currencySymbolFor(own, "uz")], String(own)).toEqual(["сум", "so'm"]);
    }
  });

  it("чужие знаки не трогает", () => {
    for (const own of ["$", "€", "₽", "USD"]) expect(currencySymbolFor(own, "uz")).toBe(own);
  });

  it("причина удержания: в базе русская, на узбекском экране — вся узбекская", () => {
    const why = (symbol: string, position: "before" | "after") => holdReasonText(overdueHoldReason({ amount: 1_200_000, oldestDays: 45 }, { symbol, position }), "uz");
    expect(why("сум", "after")).toBe("Muddati o'tgan qarz: 1 200 000 so'm, eng eskisi — 45 kun");
    expect(why("$", "before")).toBe("Muddati o'tgan qarz: $ 1 200 000, eng eskisi — 45 kun");
  });
});

describe("сервер пишет её по тому же правилу", () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(f =>
    f.isDirectory() ? (f.name === "__tests__" ? [] : files(join(dir, f.name))) : f.name.endsWith(".ts") ? [join(dir, f.name).replace(/\\/g, "/")] : []);
  /** Отдают слово как есть и правы: настройки, бумажный чек (он русский), источник для бота и русская причина удержания. */
  const AS_IS = ["api/settings-router.ts", "api/services/receipt.ts", "api/telegram/answers.ts", "api/services/overdue-hold.ts"];

  it("кто берёт валюту из настроек, переводит её", () => {
    const raw = files("api").filter(f => /settings\.currencySymbol|currencyOf\(/.test(readFileSync(f, "utf8")) && !AS_IS.includes(f));
    expect(raw.length).toBeGreaterThan(3);
    expect(raw.filter(f => !readFileSync(f, "utf8").includes("currencySymbolFor("))).toEqual([]);
  });

  it("узбекские строки напоминаний о долге просят узбекскую сумму", () => {
    const uz = readFileSync("api/cron/debt-reminders.ts", "utf8").split("\n").filter(l => /^\s*uz: .*\.money\(/.test(l));
    expect(uz).toHaveLength(2);
    for (const line of uz) expect(line).toContain('reminder.amount, "uz")');
  });
});
