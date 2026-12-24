import fs from "node:fs";
import path from "node:path";

/**
 * Экран показателей целиком: страница и её части из components/kpi.
 *
 * Страница была одним файлом на 1400 строк и разнесена по частям. Проверки
 * смотрят на экран, а не на то, в каком файле лежит строка, — поэтому читают
 * его весь.
 */
export function kpiScreen(): string {
  const root = process.cwd();
  const dir = path.join(root, "src/components/kpi");
  const parts = fs.readdirSync(dir).filter(f => /\.tsx?$/.test(f) && !/\.test\./.test(f)).sort().map(f => path.join(dir, f));
  return [path.join(root, "src/pages/AgentKpi.tsx"), ...parts].map(f => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n")).join("\n");
}
