/**
 * Подсказки на главной: что требует внимания прямо сейчас.
 *
 * Показывают первые четыре (сайт, телефон), поэтому порядок и число строк
 * одного вида — часть ответа, а не дело экрана. Раньше строки шли как
 * считались: пять заканчивающихся товаров занимали все места, и ни долг, ни
 * просрочка, ни новые заказы до экрана не доходили.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { dailyPlans, orders, settings, shops, stockBatches } from "@db/schema";
import { DEBT_NOTIFICATION_THRESHOLD } from "../lib/constants";
import { onDate } from "../lib/date-range";
import { lowStockRows } from "./reorder";
import { seesCost } from "./expiry-plan";
import { plural } from "./org-health";
import { moneyWithSymbol } from "@contracts/hold-reason";
import { currencySymbolFor } from "@contracts/currency-word";
import { BUSINESS_OFFSET_MS, businessToday } from "@contracts/business-time";

type Db = ReturnType<typeof import("../queries/connection").getDb>;

export interface SmartAlert {
  type: "expired_stock" | "expiring_stock" | "low_stock" | "pending_orders" | "plan_summary" | "high_debt";
  title: string;
  message: string;
  severity: "info" | "warning" | "danger";
  /** Только low_stock: сколько товаров и самые срочные из них. */
  count?: number;
  names?: string[];
}

/**
 * Подсказка о просрочке: сумма по закупке — только тому, кто видит закупку.
 *
 * Подсказки приходят всем, кто открыл главную (директору, супервайзеру,
 * оператору), а закупку и маржу видит только директор — то же правило, что
 * у «Сроков» и «Прибыли» (expiry-plan.seesCost). Сумма «по себестоимости»
 * в подсказке обходила это правило: супервайзер узнавал закупку через
 * главную, хотя на экране сроков её не видел.
 */
export function expiredStockMessage(expiredValue: number, role: string, T: (ru: string, uz: string) => string): string {
  if (expiredValue > 0 && seesCost(role)) {
    return T(`На ${expiredValue.toLocaleString("ru")} по себестоимости — списать`, `Tannarx bo'yicha ${expiredValue.toLocaleString("ru")} — hisobdan chiqarish`);
  }
  return T("Списать, в отгрузку не уйдут", "Hisobdan chiqarish, jo'natishga chiqmaydi");
}

/** Сколько должников называть: третий и дальше — на экране «Долги». */
const DEBTORS = 2;
/** Сколько товаров назвать по имени. */
const NAMES = 3;
const RANK = { danger: 0, warning: 1, info: 2 } as const;

/** Рабочий день полевых, часы по Ташкенту. */
const DAY = { from: 9, to: 18 };

/**
 * Отстаёт ли план — с оглядкой на час.
 *
 * Сравнивалось с полным днём, и каждое утро главная встречала красным «План:
 * 0/40 (0 %)». Теперь — с той долей дня, что уже прошла.
 */
export function planSeverity(done: number, total: number, now: Date): SmartAlert["severity"] {
  const at = new Date(now.getTime() + BUSINESS_OFFSET_MS);
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  const passed = Math.max(0, Math.min(1, (hour - DAY.from) / (DAY.to - DAY.from)));
  const behind = passed - done / total;
  return behind > 0.5 ? "danger" : behind > 0.25 ? "warning" : "info";
}

export async function smartAlerts(db: Db, tenantId: number, lang: "ru" | "uz" = "ru", role = "", now = new Date()): Promise<SmartAlert[]> {
  // Подсказки — экран, не бумага: строятся на языке интерфейса, который
  // прислал клиент. Кэш у вызывающего — по языку.
  const T = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const today = businessToday(now);

  const [low, [fresh], [plan], debtors, [exp], [cfg]] = await Promise.all([
    lowStockRows(db, tenantId),

    // Удалённый заказ статуса не меняет: без deleted_at он навсегда оставался «новым».
    db.select({ n: sql<number>`count(*)` }).from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.status, "new"), isNull(orders.deletedAt))),

    db.select({
      total: sql<number>`count(*)`,
      visited: sql<number>`count(CASE WHEN ${dailyPlans.status} = 'visited' THEN 1 END)`,
    }).from(dailyPlans)
      .where(and(eq(dailyPlans.tenantId, tenantId), onDate(dailyPlans.planDate, today))),

    db.select({ shopName: shops.name, debt: shops.debt }).from(shops)
      .where(and(eq(shops.tenantId, tenantId), sql`${shops.debt} > ${DEBT_NOTIFICATION_THRESHOLD}`))
      .orderBy(desc(shops.debt))
      .limit(DEBTORS),

    /*
      Что сгорает. Сервер это уже считал (warehouseReports.expiringSummary),
      но директор узнавал о просрочке, только дойдя до двенадцатого пункта
      меню и прокрутив. Один из его пяти ежедневных вопросов — без ответа
      на первом экране. Стоимость — по цене партии; где её нет, считаем ноль
      и говорим только число.
    */
    db.select({
      expired: sql<number>`COUNT(CASE WHEN ${stockBatches.expiresAt} < ${today} THEN 1 END)`,
      expiredValue: sql<string>`COALESCE(SUM(CASE WHEN ${stockBatches.expiresAt} < ${today} THEN ${stockBatches.quantity} * COALESCE(${stockBatches.costPrice}, 0) ELSE 0 END), 0)`,
      urgent: sql<number>`COUNT(CASE WHEN ${stockBatches.expiresAt} >= ${today} AND DATEDIFF(${stockBatches.expiresAt}, ${today}) <= 7 THEN 1 END)`,
    }).from(stockBatches)
      .where(and(eq(stockBatches.tenantId, tenantId), sql`${stockBatches.quantity} > 0`, sql`${stockBatches.expiresAt} IS NOT NULL`)),

    // Валюта — своя у организации: «сум» был вписан и для той, что считает в долларах.
    db.select({ symbol: settings.currencySymbol, position: settings.symbolPosition }).from(settings).where(eq(settings.tenantId, tenantId)).limit(1),
  ]);

  const alerts: SmartAlert[] = [];

  const expired = Number(exp?.expired ?? 0), urgent = Number(exp?.urgent ?? 0);
  if (expired > 0) {
    alerts.push({
      type: "expired_stock",
      title: T(`Просрочено партий: ${expired}`, `Muddati o'tgan partiyalar: ${expired}`),
      message: expiredStockMessage(Number(exp?.expiredValue ?? 0), role, T),
      severity: "danger",
    });
  } else if (urgent > 0) {
    alerts.push({
      type: "expiring_stock",
      title: T(`Сгорает за неделю: ${urgent} парт.`, `Bir haftada tugaydi: ${urgent} partiya`),
      message: T("Продать первыми — FEFO уже отдаёт их первыми", "Birinchi sotish — FEFO ularni birinchi beradi"),
      severity: "warning",
    });
  }

  for (const s of debtors) {
    alerts.push({
      type: "high_debt",
      title: T(`Долг: ${s.shopName}`, `Qarz: ${s.shopName}`),
      message: moneyWithSymbol(Number(s.debt ?? 0), { symbol: currencySymbolFor(cfg?.symbol, lang), position: cfg?.position ?? "after" }),
      severity: "danger",
    });
  }

  if (low.length > 0) {
    const [first] = low, names = low.slice(0, NAMES).map(p => p.productName), rest = low.length - names.length;
    alerts.push({
      type: "low_stock",
      ...(low.length === 1 ? {
        title: T(`Низкий остаток: ${first.productName}`, `Kam qoldiq: ${first.productName}`),
        message: T(`Осталось ${Number(first.available ?? 0).toFixed(1)} (порог: ${Number(first.reorderPoint ?? 0).toFixed(0)})`, `Qoldi ${Number(first.available ?? 0).toFixed(1)} (chegara: ${Number(first.reorderPoint ?? 0).toFixed(0)})`),
      } : {
        title: T(`Низкий остаток: ${plural(low.length, ["товар", "товара", "товаров"])}`, `Kam qoldiq: ${low.length} ta tovar`),
        message: names.join(", ") + (rest > 0 ? T(` и ещё ${rest}`, ` va yana ${rest} ta`) : ""),
      }),
      severity: "warning",
      count: low.length,
      names,
    });
  }

  const total = Number(plan?.total ?? 0), visited = Number(plan?.visited ?? 0);
  if (total > 0) {
    const pct = Math.round((visited / total) * 100), left = total - visited;
    alerts.push({
      type: "plan_summary",
      title: T(`План: ${visited}/${total} (${pct}%)`, `Reja: ${visited}/${total} (${pct}%)`),
      message: left === 0
        ? T("Все визиты выполнены!", "Barcha tashriflar bajarildi!")
        : T(`Осталось ${plural(left, ["визит", "визита", "визитов"])}`, `${left} ta tashrif qoldi`),
      severity: planSeverity(visited, total, now),
    });
  }

  const pending = Number(fresh?.n ?? 0);
  if (pending > 0) {
    alerts.push({
      type: "pending_orders",
      title: T(plural(pending, ["новый заказ", "новых заказа", "новых заказов"]), `${pending} ta yangi buyurtma`),
      message: T(pending % 10 === 1 && pending % 100 !== 11 ? "Ожидает обработки" : "Ожидают обработки", "Ishlov berishni kutmoqda"),
      severity: "info",
    });
  }

  // Сортировка устойчивая: внутри одной важности порядок — как выше.
  return alerts.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}
