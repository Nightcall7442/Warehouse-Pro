import { useCallback, useState } from "react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import type { OrdersViewState } from "@/hooks/useOrdersView";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { exportTitle } from "@/lib/orders-query";
import { exportToExcel, formatOrdersForExport } from "@/lib/excel";
import { exportToPDF, escapeHtml } from "@/lib/export";
import { ORDER_STATUS_LABEL, labelled } from "@/lib/entity-labels";

/** Больше заказов сервер одним ответом не отдаёт. */
const LIMIT = 5000;

/**
 * Выгрузки «Заказов» — те же условия, что у таблицы, и только по нажатию.
 *
 * Раньше отдельный запрос на 5000 строк знал лишь два поля дат: файл уносил
 * месяц, пока таблица показывала «Сегодня», «Ждут расчёта» или одного агента.
 *
 * Отказ сервера здесь был немым: нажали «Excel», связь пропала — ни файла, ни
 * слова, и кнопка выглядела сломанной. А за пять тысяч строк файл просто
 * обрывался, и заметить это можно было, только пересчитав строки.
 */
export function useOrdersExport({ view, q }: Pick<OrdersViewState, "view" | "q">) {
  const t = useTranslate();
  const { symbol } = useCurrency();
  const utils = trpc.useUtils();
  const [busy, setBusy] = useState<"excel" | "pdf" | "selected" | null>(null);

  // Удалённые заказы в архиве видны строкой-призраком, но в бумагу не идут:
  // итог по ним — выдумка.
  const fetchShown = async () => {
    const r = await utils.client.order.list.query({ ...q.list, page: 1, pageSize: LIMIT });
    if (r.total > LIMIT) {
      const all = r.total.toLocaleString("ru-RU");
      notify.info(t(`В файле первые ${LIMIT.toLocaleString("ru-RU")} заказов из ${all}. Выберите период короче, чтобы вошли все.`,
        `Faylda ${all} ta buyurtmadan birinchi ${LIMIT.toLocaleString("ru-RU")} tasi. Hammasi sig'ishi uchun qisqaroq davr tanlang.`));
    }
    return r.data.filter(o => !o.deletedAt);
  };

  /*
    Отмеченные галочками — по номерам, где бы они ни были: на другой странице,
    за другим периодом. Порядок — как у таблицы: отмеченные с разных страниц
    идут в файл так, как стоят на экране, а не по дате создания.
  */
  const fetchSelected = useCallback(async (ids: number[]) => {
    const r = await utils.client.order.list.query({
      ids, page: 1, pageSize: Math.min(ids.length, LIMIT), sortBy: q.list.sortBy, sortDir: q.list.sortDir,
    });
    return r.data;
  }, [utils, q.list.sortBy, q.list.sortDir]);

  const run = async (what: NonNullable<typeof busy>, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what);
    try { await work(); }
    catch (e) { notify.error(errorText(e, t("Файл не собрался. Повторите", "Fayl yig'ilmadi. Qayta urinib ko'ring"))); }
    finally { setBusy(null); }
  };

  /*
    Итог файла — по правилу итога на экране (order.stats): отменённые в сумму не
    входят, если их не просили отдельно. Строки остаются в таблице, а подпись
    говорит, что в числе их нет.
  */
  const cancelled = labelled(ORDER_STATUS_LABEL, "cancelled");
  const withoutCancelled = { apart: { row: (r: Record<string, unknown>) => r["Статус"] === cancelled, label: "ИТОГО без отменённых" } };

  const excel = () => run("excel", async () => {
    const rows = await fetchShown();
    // Пустой набор уходит в выгрузку, а не отсекается здесь: она называет его
    // отказом словами, а тихий выход неотличим от сломанной кнопки.
    await exportToExcel(formatOrdersForExport(rows), `orders-${q.shown.dateFrom || "all"}-${q.shown.dateTo || "now"}`, "Заказы", exportTitle(view, q.list, rows),
      q.list.status ? {} : withoutCancelled);
  });

  const selected = (ids: number[]) => run("selected", async () => {
    if (ids.length === 0) return;
    await exportToExcel(formatOrdersForExport(await fetchSelected(ids)), "orders-selected", "Заказы", "Выбранные заказы", withoutCancelled);
  });

  const pdf = () => run("pdf", async () => {
    const rows = await fetchShown();
    const title = exportTitle(view, q.list, rows);
    const num = (n: number) => n.toLocaleString("ru");
    /*
      Статус печатался значением колонки: «new», «processing» посреди русского
      отчёта. Названия магазинов и имена заводят руками и подставлялись как
      есть: скобка в названии ломала разметку. Валюта — из настроек
      организации и стоит в заголовке колонки, а не у каждого числа.
    */
    const cur = escapeHtml(symbol);
    const lines = rows.map(o => `<tr><td>${escapeHtml(o.orderNumber)}</td><td>${o.createdAt ? format(new Date(o.createdAt), "dd.MM.yyyy") : "—"}</td><td>${escapeHtml(o.shopName ?? "—")}</td><td>${escapeHtml(o.agentName ?? "—")}</td><td>${escapeHtml(labelled(ORDER_STATUS_LABEL, o.status))}</td><td class="right">${num(Number(o.total ?? 0))}</td></tr>`).join("");
    /*
      Итог бумаги — по правилу итога на экране (order.stats): отменённые в сумму
      не входят, если их не просили отдельно. Складывались все строки подряд, и
      архив за месяц на бумаге стоил больше, чем над таблицей.
    */
    const counted = q.list.status ? rows : rows.filter(o => o.status !== "cancelled");
    const skipped = rows.length - counted.length;
    const total = counted.reduce((s, o) => s + Number(o.total ?? 0), 0);
    const html = `<div class="section"><h2>${escapeHtml(title)}</h2>
      <table><thead><tr><th>№</th><th>Дата</th><th>Магазин</th><th>Агент</th><th>Статус</th><th class="right">Сумма, ${cur}</th></tr></thead><tbody>${lines}</tbody></table></div>
      <div style="margin-top:16px;text-align:right;font-size:14px;font-weight:700">Итого: ${num(total)} ${cur} · ${rows.length} ${plural(rows.length, "заказ", "заказа", "заказов")}${skipped > 0 ? ` · отменённые (${skipped}) в сумму не входят` : ""}</div>`;
    exportToPDF(title, html);
  });

  return { busy, excel, pdf, selected, fetchSelected };
}
export type OrdersExport = ReturnType<typeof useOrdersExport>;
