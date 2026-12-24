import { format } from "@/lib/business-time";
import { printDocument } from "@/lib/print";

export interface ActRow { date: string | Date; kind: string; docNumber: string; debit: number; credit: number; balance: number; note?: string | null }
export interface ActBlock { currency: string; opening: number; rows: ActRow[]; turnoverDebit: number; turnoverCredit: number; closing: number }
export interface SupplierAct { supplier?: { name: string; inn?: string | null } | null; from: string | null; to: string | null; byCurrency: (ActBlock | null)[] }

/**
 * Что это за строка акта.
 *
 * Возврат товара гасит долг так же, как деньги, и записан платежом — в акте он
 * и назывался «Оплата». Завод такой оплаты у себя не найдёт, и акты не сходятся.
 */
export function operationOf(row: Pick<ActRow, "kind" | "note">): { ru: string; uz: string } {
  if (row.kind === "supply") return { ru: "Поставка", uz: "Yetkazish" };
  return row.note === "return" ? { ru: "Возврат товара", uz: "Mahsulot qaytarish" } : { ru: "Оплата", uz: "To'lov" };
}

const esc = (s: string | null | undefined) =>
  (s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Акт сверки с поставщиком на бумагу — по-русски, как и остальные документы.
 *
 * Его подписывают обе стороны, и обе должны быть на нём названы. Стояло «От
 * нашей организации» — безымянной строкой над чертой для подписи: по такому
 * акту не видно, с кем сверялись. Реквизиты — оттуда же, откуда у накладных.
 */
export function printReconciliation(act: SupplierAct, seller: { name?: string | null; inn?: string | null }): void {
  const period = act.from || act.to
    ? `за период ${act.from ? format(new Date(act.from), "dd.MM.yyyy") : "начала"} — ${act.to ? format(new Date(act.to), "dd.MM.yyyy") : "сегодня"}`
    : "за всё время";

  const blocks = act.byCurrency.map(block => {
    if (!block) return "";
    const lines = block.rows.map(r => `<tr>
      <td>${format(new Date(r.date), "dd.MM.yyyy")}</td>
      <td>${operationOf(r).ru}</td>
      <td>${esc(r.docNumber)}</td>
      <td class="num">${r.debit ? r.debit.toLocaleString("ru-RU") : ""}</td>
      <td class="num">${r.credit ? r.credit.toLocaleString("ru-RU") : ""}</td>
      <td class="num b">${r.balance.toLocaleString("ru-RU")}</td>
    </tr>`).join("");

    return `<h3>Расчёты в ${block.currency === "UZS" ? "сумах" : block.currency === "USD" ? "долларах США" : esc(block.currency)}</h3>
    <table>
      <thead><tr>
        <th>Дата</th><th>Операция</th><th>Документ</th>
        <th class="num">Долг +</th><th class="num">Погашено −</th><th class="num">Остаток</th>
      </tr></thead>
      <tbody>
        <tr class="opening"><td colspan="5">Входящий остаток</td><td class="num b">${block.opening.toLocaleString("ru-RU")}</td></tr>
        ${lines}
        <tr class="closing">
          <td colspan="3">Обороты за период</td>
          <td class="num">${block.turnoverDebit.toLocaleString("ru-RU")}</td>
          <td class="num">${block.turnoverCredit.toLocaleString("ru-RU")}</td>
          <td class="num b">${block.closing.toLocaleString("ru-RU")}</td>
        </tr>
      </tbody>
    </table>
    <p class="total">Задолженность на конец периода: <b>${block.closing.toLocaleString("ru-RU")} ${block.currency === "UZS" ? "сум" : esc(block.currency)}</b></p>`;
  }).join("");

  printDocument(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
    <title>Акт сверки — ${esc(act.supplier?.name)}</title>
    <style>
      body{font-family:Arial,sans-serif;font-size:12px;color:#111;padding:28px}
      h1{font-size:18px;margin:0 0 4px}
      h3{font-size:13px;margin:22px 0 8px}
      .meta{color:#555;margin-bottom:6px}
      table{width:100%;border-collapse:collapse;margin-bottom:8px}
      th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}
      th{background:#f0f0f0}
      .num{text-align:right;white-space:nowrap}
      .b{font-weight:700}
      .opening td,.closing td{background:#f7f7f7;font-weight:600}
      .total{font-size:13px;margin:0 0 18px}
      .sign{margin-top:36px;display:flex;justify-content:space-between}
      .sign div{width:45%;border-top:1px solid #333;padding-top:6px}
      /* Поля задаёт @page, а не отступ у body: отступ не повторяется на
         второй странице. Размер бумаги не объявлен намеренно — объявленный
         size отключает в Chrome выбор ориентации, а акт сверки за квартал
         печатают альбомом. */
      @page{margin:12mm}
      thead{display:table-header-group}
      tr{break-inside:avoid;page-break-inside:avoid}
      h3{break-after:avoid}
      @media print{
        body{padding:0}
        th,.opening td,.closing td{print-color-adjust:exact;-webkit-print-color-adjust:exact}
      }
    </style></head><body>
    <h1>Акт сверки взаимных расчётов</h1>
    ${seller.name ? `<div class="meta">Организация: <b>${esc(seller.name)}</b>${seller.inn ? ` · ИНН ${esc(seller.inn)}` : ""}</div>` : ""}
    <div class="meta">Контрагент: <b>${esc(act.supplier?.name)}</b>${act.supplier?.inn ? ` · ИНН ${esc(act.supplier.inn)}` : ""}</div>
    <div class="meta">Период: ${period}</div>
    <div class="meta">Составлен: ${format(new Date(), "dd.MM.yyyy")}</div>
    ${blocks || "<p>Движений за период не было.</p>"}
    <div class="sign"><div>${seller.name ? esc(seller.name) : "От нашей организации"}</div><div>${esc(act.supplier?.name) || "От контрагента"}</div></div>
    </body></html>`);
}
