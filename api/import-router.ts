import { z } from "zod";
import { parseUiLang } from "@contracts/error-messages";
import { IMPORT_MAX_BASE64 } from "@contracts/import-limits";
import { cache } from "./lib/cache";
import { badRequest } from "./lib/errors";
import { columnLabel, numberKind } from "./lib/import-columns";
import { cellText, type FileRow } from "./lib/import-file";
import { parseImportNumber } from "./lib/import-number";
import { numberStyle, bothIn, type OpenSheet } from "./lib/import-row";
import { buildTemplate } from "./lib/import-template";
import { invalidateReports } from "./lib/report-cache";
import { can, createRouter, operatorQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { auditActor, recordAudit } from "./services/audit-log";
import { openImport, readProducts, readShops, type Reading } from "./services/import-read";
import { planNote, roomForProducts, writeProducts, writeShops } from "./services/import-write";

/*
  Загрузка товаров и магазинов из Excel.

  Чтение файла — lib/import-file, узнавание столбцов — lib/import-columns, что
  загрузится и что нет — services/import-read, запись — services/import-write.
*/

const fileInput = z.object({
  type: z.enum(["products", "shops"]),
  base64: z.string().max(IMPORT_MAX_BASE64),
  filename: z.string(),
});

const langOf = (req: Request) => parseUiLang(req.headers.get("x-lang"));

/** Из двадцати тысяч одинаковых ошибок хватает первых: чинят файл, а не список. */
const LISTED = 300;
const lists = ({ errors, skipped, notes }: Pick<Reading<unknown>, "errors" | "skipped" | "notes">) => ({
  errors: errors.slice(0, LISTED), errorCount: errors.length,
  skipped: skipped.slice(0, LISTED), skippedCount: skipped.length,
  notes,
});

/** Ячейка так, как её поняла программа: «1 200,50» — уже число. */
function shown(row: FileRow, index: number, field: string, sheet: OpenSheet): string {
  const text = cellText(row.cells[index]);
  if (!numberKind(sheet.type, field)) return text;
  const n = parseImportNumber(text, numberStyle(sheet, field));
  return typeof n === "number" ? String(n) : text;
}

/**
 * Чья загрузка идёт прямо сейчас.
 *
 * Связь оборвалась, человек нажал «Повторить», а первая загрузка ещё пишет:
 * вторая не видит её строк и заводит те же магазины по второму разу.
 */
const running = new Set<string>();
async function oneAtATime<T>(turn: string, work: () => Promise<T>): Promise<T> {
  if (running.has(turn)) throw badRequest("Файл ещё загружается. Подождите минуту и повторите: уже заведённое не удвоится");
  running.add(turn);
  try { return await work(); } finally { running.delete(turn); }
}

export const importRouter = createRouter({
  /** Шаблон Excel: пустая таблица, правила заполнения и пример. */
  downloadTemplate: operatorQuery
    .input(z.object({ type: z.enum(["products", "shops"]) }))
    .query(({ input, ctx }) => buildTemplate(input.type, langOf(ctx.req))),

  /** Что загрузится, а что нет. Ничего не записывает. */
  previewImport: operatorQuery
    .input(fileInput)
    .mutation(async ({ input, ctx }) => {
      const db = getDb(), tenantId = ctx.tenant.id;
      const sheet = await openImport(input.type, input.base64, langOf(ctx.req));
      const reading = input.type === "products" ? await readProducts(db, tenantId, sheet) : await readShops(db, tenantId, sheet);
      let ready = reading.ready.length;
      if (input.type === "products") {
        const { room, limit } = await roomForProducts(db, tenantId);
        if (ready > room) { reading.notes.unshift(planNote(sheet.both, ready - room, limit)); ready = room; }
      }
      return {
        headers: sheet.table.headers,
        totalRows: sheet.table.rows.length,
        ready,
        columns: sheet.columns.map(c => ({ field: c.field, title: c.title, label: columnLabel(input.type, c.field, sheet.lang), kind: numberKind(input.type, c.field) ?? "text" })),
        ignored: sheet.ignored,
        preview: sheet.table.rows.slice(0, 5).map(row => Object.fromEntries(sheet.columns.map(c => [c.field, shown(row, c.index, c.field, sheet)]))),
        ...lists(reading),
      };
    }),

  executeImport: operatorQuery.use(can("import.run"))
    .input(fileInput)
    .mutation(({ input, ctx }) => oneAtATime(`${ctx.tenant.id}:${input.type}`, async () => {
      const db = getDb(), tenantId = ctx.tenant.id, lang = langOf(ctx.req);
      const sheet = await openImport(input.type, input.base64, lang);
      const run = { tenantId, userId: ctx.user.id, lang, both: bothIn(lang) };
      const goods = input.type === "products" ? await readProducts(db, tenantId, sheet) : null;
      const points = goods ? null : await readShops(db, tenantId, sheet);
      const out: Reading<unknown> = goods ?? points!;
      const success = goods
        ? await writeProducts(db, goods.ready, { ...run, out })
        : await writeShops(db, points!.ready, { ...run, out });

      for (const list of ["products", "product_cats", "shops", "shop_cities", "shop_districts", "warehouse", "warehouse_valuation"]) {
        cache.invalidatePrefix(`${list}:${tenantId}`);
      }
      if (success > 0) {
        await invalidateReports(tenantId, "import");
        // Две сотни магазинов с долгами появились разом — в журнале должно быть видно, чьей рукой.
        await recordAudit(db, {
          ...auditActor(ctx),
          action: goods ? "product.imported" : "shop.imported",
          targetType: goods ? "product" : "shop",
          targetLabel: input.filename,
          meta: { added: success, repeated: out.skipped.length, failed: out.errors.length },
        });
      }
      return { success, total: sheet.table.rows.length, ...lists(out) };
    })),
});
