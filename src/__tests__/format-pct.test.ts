/**
 * Процент печатается одинаково везде: «26,4%», «−15%», «+13,6%».
 *
 * Каждый экран собирал его сам, и на одной странице стояли «75.0%» и «26,4%»,
 * а минус был то дефисом, то минусом.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { formatPct } from "@/lib/format";

describe("formatPct", () => {
  it("запятая, без лишнего «,0», настоящий минус", () => {
    expect([formatPct(26.44), formatPct("75.00"), formatPct(-15), formatPct(0), formatPct(1234.5)].map(x => x.replace(/\s/g, " ")))
      .toEqual(["26,4%", "75%", "−15%", "0%", "1 234,5%"]);
    expect([formatPct(12.345, { digits: 2 }), formatPct(99.6, { digits: 0 })]).toEqual(["12,35%", "100%"]);
  });

  it("знак — только у настоящего роста; числа нет — прочерк", () => {
    const signed = (v: number | null) => formatPct(v, { signed: true });
    expect([signed(13.6), signed(-4), signed(0), signed(0.01)]).toEqual(["+13,6%", "−4%", "0%", "0%"]);
    expect([formatPct(null), formatPct(undefined), formatPct(""), formatPct("нет"), formatPct(Infinity)]).toEqual(["—", "—", "—", "—", "—"]);
  });

  it("экраны не собирают дробный процент сами", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
      const at = join(dir, name);
      return statSync(at).isDirectory() ? (name === "__tests__" ? [] : files(at)) : /\.tsx?$/.test(name) && !name.includes(".test.") ? [at] : [];
    });
    const own = /(\.toFixed\([^)]*\)|toLocaleString\([^)]*\)|\.replace\("\.", ","\))\}?\s*%/;
    const offenders = files("src").flatMap(f => readFileSync(f, "utf8").split("\n")
      .flatMap((line, i) => own.test(line) && !/width:|left:/.test(line) ? [`${f}:${i + 1}`] : []));
    expect(offenders, "печатайте процент через formatPct из lib/format").toEqual([]);
  });
});
