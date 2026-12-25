import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Страница не спрашивает у сервера того, в чём он откажет роли, которой она
 * открыта.
 *
 * Такая беда находилась по одной: главная оператора, его же «Магазины», долги
 * мерчендайзера. В съёмке «Справки» 25.12.2026 нашлись ещё: «Склад» → «Прогноз»
 * у оператора отвечал «Не удалось построить прогноз», «Отчёты» → «Долги» —
 * «не загрузилось», и «Повторить» повторял отказ: заявка отклонена не сбоем, а
 * правами. Тест-образец с ролями тут не помогает — он отвечает всем.
 *
 * Поэтому здесь сверяется текст: какие роли пускает маршрут (App.tsx), что
 * зовут страница и всё, что она тянет за собой, и какие роли пускает вид
 * процедуры (middleware.ts). Запрос с `enabled` считается осмотрительным: его
 * условие — дело экрана. Остальное либо открыто роли, либо стоит в списке
 * ниже — вместе с местом, где экран прячет это от неё сам.
 */
const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

/** Спрятано самим экраном: «файл → ручка» — где условие и какими словами. */
const HIDDEN: Record<string, readonly [file: string, words: string]> = {
  "components/kpi/AgentKpiView.tsx → agent.gamification":            ["pages/AgentKpi.tsx", "isCourier ? ("],
  "components/kpi/SalaryConfig.tsx → user.list":                     ["components/kpi/TeamKpiView.tsx", "canConfigureSalary && showSalaryConfig"],
  "components/plans/PlanForecast.tsx → salesTarget.forecast":        ["pages/Reports.tsx", "seesForecast"],
  "components/plans/forecast-data.ts → salesTarget.forecast":        ["pages/AgentKpi.tsx", "isSupervisor ? ("],
  "components/reports/SalesMapPlanModal.tsx → agent.listVisitors":   ["components/reports/SalesMapTab.tsx", "canPlan && <MapAction"],
  "components/reports/SalesMapTab.tsx → reports.salesMap":           ["pages/Reports.tsx", "seesMap ? [{ key: \"map\""],
  "components/reports/NoOrderVisitsTab.tsx → reports.noOrderVisits": ["pages/Reports.tsx", "seesNoOrder ? [{ key: \"noorder\""],
  "components/reports/ProfitTab.tsx → reports.margin":               ["pages/Reports.tsx", "seesProfit ? [{ key: \"profit\""],
  "components/debts/DebtorsPanel.tsx → shop.receivablesAging":       ["pages/Reports.tsx", "seesDebts ? [{ key: \"debts\""],
  "components/debts/DebtJournalPanel.tsx → shop.debtJournal":        ["pages/Reports.tsx", "seesDebtJournal && <div"],
  "components/orders/LoadingListsModal.tsx → order.loadingListLines": ["pages/Orders.tsx", "isOperatorOrCeo"],
  "components/products/CategoryManager.tsx → product.categoryStats": ["pages/Products.tsx", "onManageCategories={canEdit ?"],
  "components/shops/TerritoryFromShops.tsx → territory.previewFromShops": ["components/shops/TerritoryManager.tsx", "canManage && <div className=\"terr-acts\""],
};

const middleware = read("api/middleware.ts");
const rolesOf = new Map<string, string[]>();
for (const m of middleware.matchAll(/export const (\w+Query)\s*=\s*[^;]*?;/g)) {
  const roles = m[0].match(/requireRole\(\[([^\]]*)\]/);
  if (roles) rolesOf.set(m[1], [...roles[1].matchAll(/"(\w+)"/g)].map(r => r[1]));
}

/** «shop.list» → «managementQuery». */
const kindOf = new Map<string, string>();
const mounted = new Map<string, string[]>();
for (const [, key, name] of read("api/router.ts").matchAll(/(\w+)\s*:\s*(\w+Router)\b/g)) {
  mounted.set(name, [...(mounted.get(name) ?? []), key]);
}
for (const file of fs.readdirSync(path.join(root, "api")).filter(f => f.endsWith(".ts"))) {
  const parts = read(`api/${file}`).split(/export const (\w+Router)\s*=\s*createRouter\(\{/);
  for (let i = 1; i < parts.length; i += 2) {
    for (const [, op, kind] of parts[i + 1].matchAll(/^ {2}(\w+)\s*:\s*(\w+Query)\b/gm)) {
      for (const key of mounted.get(parts[i]) ?? []) kindOf.set(`${key}.${op}`, kind);
    }
  }
}

function resolve(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
  if (!base) return null;
  return [".tsx", ".ts", "/index.tsx", "/index.ts", ""].map(e => base + e).find(p => fs.statSync(path.join(root, p), { throwIfNoEntry: false })?.isFile()) ?? null;
}
const texts = new Map<string, string>();
const text = (p: string) => texts.get(p) ?? texts.set(p, read(p)).get(p)!;
function everythingUnder(page: string): Set<string> {
  const seen = new Set<string>(), queue = [page];
  for (let f; (f = queue.pop());) {
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, spec] of text(f).matchAll(/(?:from\s+|import\()\s*"([^"]+)"/g)) {
      const next = resolve(f, spec);
      if (next && /\.tsx?$/.test(next)) queue.push(next);
    }
  }
  return seen;
}
/** Аргументы вызова — до парной скобки: `enabled` соседнего запроса не в счёт. */
function argsAt(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "(") depth++;
    else if (src[i] === ")" && --depth === 0) return src.slice(open, i);
  }
  return src.slice(open);
}

const app = read("src/App.tsx");
const pageFile = new Map<string, string>();
for (const [, name, spec] of app.matchAll(/const (\w+)\s*=\s*lazy\w*\(\s*\(\)\s*=>\s*import\("([^"]+)"\)/g)) pageFile.set(name, resolve("src/App.tsx", spec)!);
for (const [, name, spec] of app.matchAll(/import\s+(\w+)\s+from\s+"([^"]+)"/g)) { const f = resolve("src/App.tsx", spec); if (f) pageFile.set(name, f); }

const pages = [...app.matchAll(/<Route path="([^"]+)"\s+element=\{<RoleGuard roles=\{\[([^\]]*)\]\}>\s*<(\w+)/g)]
  .map(([, url, roles, name]) => ({ url, roles: [...roles.matchAll(/"(\w+)"/g)].map(r => r[1]), file: pageFile.get(name) }));

/** «файл → ручка» → на каких страницах и кому откажут. */
const refused = new Map<string, string[]>();
for (const page of pages) {
  if (!page.file) continue;
  for (const file of everythingUnder(page.file)) {
    const src = text(file);
    for (const m of src.matchAll(/trpc\.(\w+)\.(\w+)\.use(?:Infinite)?Query\(/g)) {
      const allowed = rolesOf.get(kindOf.get(`${m[1]}.${m[2]}`) ?? "");
      const closed = allowed ? page.roles.filter(r => !allowed.includes(r)) : [];
      if (closed.length === 0 || /\benabled\b/.test(argsAt(src, m.index + m[0].length - 1))) continue;
      const key = `${file.replace(/^src\//, "")} → ${m[1]}.${m[2]}`;
      refused.set(key, [...(refused.get(key) ?? []), `${page.url}: ${closed.join(", ")}`]);
    }
  }
}

describe("страница спрашивает только то, что роли отдадут", () => {
  it("разбор видит страницы, роли и ручки", () => {
    // Пустой разбор прошёл бы молча: сторож, который ничего не видит, хуже никакого.
    expect(pages.length).toBeGreaterThan(40);
    expect(pages.filter(p => !p.file).map(p => p.url)).toEqual([]);
    expect(kindOf.size).toBeGreaterThan(350);
    expect(rolesOf.get("managementQuery")).toEqual(["ceo", "operator", "supervisor"]);
  });

  it("ни одного запроса, на который роль получит отказ, — кроме спрятанных экраном", () => {
    const unexpected = [...refused].filter(([key]) => !HIDDEN[key]).map(([key, where]) => `${key}   ${where.join("; ")}`);
    expect(unexpected, "откройте ручку роли или спрячьте раздел от неё").toEqual([]);
  });

  it("список спрятанного не устарел: запрос ещё есть, и условие на месте", () => {
    for (const [key, [file, words]] of Object.entries(HIDDEN)) {
      expect(refused.has(key), `${key}: такого запроса больше нет — уберите строку`).toBe(true);
      expect(read(`src/${file}`), `${file}: пропало условие, которое прятало ${key}`).toContain(words);
    }
  });
});

describe("оператор на складе", () => {
  it("прогноз открыт тем, кому открыта вкладка", () => {
    for (const op of ["stockoutPrediction", "reorderRecommendation", "trendingProducts", "demandForecast"]) {
      expect(rolesOf.get(kindOf.get(`forecast.${op}`)!), op).toContain("operator");
    }
  });

  it("«Провести» старое перемещение — по тому же праву, что и новое", () => {
    const src = read("api/warehouse-multi-router.ts");
    const guard = (op: string) => src.match(new RegExp(`^ {2}${op}: ([^\\n]+)$`, "m"))?.[1];
    expect(guard("completeTransfer")).toBe(guard("createTransfer"));
  });
});
