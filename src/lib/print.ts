import { tt } from "@/i18n";
import { notify } from "./toast";

/*
  Печать — одна дверь на все бумаги: накладные, счета, загрузочные листы,
  этикетки, акты сверки, чеки, расходные ордера, отчёты.

  ── Что здесь было ──────────────────────────────────────────────────────────

  Документ писали в новое окно: window.open("") и document.write. Владелец,
  23.12.2026: «при печати накладных пустое окно», в адресе — about:blank#blocked.
  Сломано оказалось в двух местах:

    · вкладку открывает браузер, и связывать её с сайтом он не обязан:
      встроенные браузеры и защита от всплывающих окон отдают пустую. Писать
      накладную некуда, и человек остаётся перед белой страницей;
    · отчёты, список заказов, акты сверки и ордера запускали печать скриптом
      внутри документа, а правила безопасности сайта (script-src без
      'unsafe-inline', api/boot.ts) таких скриптов не выполняют: окно с
      документом открывалось, печать не начиналась. На машине разработчика
      этих правил нет, поэтому там всё печаталось.

  ── Как теперь ──────────────────────────────────────────────────────────────

  Документ ложится в скрытую рамку на этой же странице, и печать запускает
  сама программа, когда рамка загрузилась. Нового окна нет — блокировать и
  терять нечего. На бумагу уходит только документ, а не экран программы.
*/

const FRAME_ID = "print-frame";

/**
 * Сколько ждать картинок документа. Логотип лежит в хранилище, и если оно не
 * отвечает, браузер держит загрузку минутами: «Печать» нажали, и ничего не
 * происходит. Накладная без знака лучше, чем никакой.
 */
const PICTURES_WAIT_MS = 6_000;

/** Напечатать готовый документ — полный HTML со своими стилями. */
export function printDocument(html: string): void {
  /*
    Прошлый документ убирается здесь, а не сразу после печати: на iPhone и
    Android листы готовятся, когда print() уже вернулся, и без рамки на
    бумагу вышел бы пустой лист.
  */
  document.getElementById(FRAME_ID)?.remove();

  const frame = document.createElement("iframe");
  frame.id = FRAME_ID;
  frame.title = tt("Документ для печати", "Chop etiladigan hujjat");
  // Рамка остаётся до следующей печати, но человеку не мешает: клавишей Tab в
  // неё не попасть, поиск по странице (Ctrl+F) не находит в ней номера уже
  // напечатанных заказов. На печать inert, в отличие от visibility, не влияет.
  frame.setAttribute("inert", "");
  // За краем экрана, но с размерами листа: рамку без размеров или с
  // display:none часть браузеров печатает пустой.
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:210mm;height:297mm;border:0";
  /*
    Печать — следующим шагом, а не прямо в load: внутри него рамка для Chrome
    ещё загружается, print() там откладывается и возвращается сразу, и имя
    файла берётся уже от вкладки. Рамки может не быть: «Печать» нажали второй
    раз, и её сменила новая.
  */
  let sent = false;
  const send = () => {
    if (sent || !frame.isConnected) return;
    sent = true;
    sendToPrinter(frame);
  };
  frame.onload = () => { setTimeout(send, 0); };
  frame.srcdoc = html;
  document.body.appendChild(frame);

  setTimeout(() => {
    if (sent || !frame.isConnected) return;
    // Пока рамка грузится, Chrome печать откладывает, — загрузку сначала прервать.
    frame.contentWindow?.stop();
    setTimeout(send, 0);
  }, PICTURES_WAIT_MS);
}

function sendToPrinter(frame: HTMLIFrameElement): void {
  const w = frame.contentWindow;
  if (typeof w?.print !== "function") {
    // Браузер внутри мессенджера: печати в нём нет вовсе. Молчать нельзя —
    // кнопка выглядела бы сломанной.
    notify.error(tt(
      "Этот браузер не умеет печатать. Откройте программу в Chrome или Edge и нажмите ещё раз.",
      "Bu brauzer chop eta olmaydi. Dasturni Chrome yoki Edge'da oching va yana bosing.",
    ));
    return;
  }

  // Имя файла для «Сохранить как PDF» браузер берёт с заголовка всей страницы,
  // а не документа в рамке: на время печати заголовок — от документа.
  const title = document.title;
  document.title = frame.contentDocument?.title || title;
  w.print();
  document.title = title;
}

/**
 * Чек 58 мм: HTML приходит с сервера целиком (services/receipt.ts — один
 * источник для веба, телефона и страницы по QR), сюда — только печать.
 */
export function printReceiptHtml(html: string): void {
  printDocument(html);
}

function sanitizeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function printElement(elementId: string, title: string) {
  const el = document.getElementById(elementId);
  if (!el) return;

  printDocument(`<!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8"/>
      <title>${sanitizeHtml(title)}</title>
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          font-family: "Inter", -apple-system, sans-serif;
          font-size: 12px;
          color: #111;
          background: #fff;
          padding: 20mm 15mm;
        }
        h1 { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
        h2 { font-size: 14px; font-weight: 600; margin: 16px 0 8px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
        .meta { display: flex; gap: 32px; margin-bottom: 16px; font-size: 12px; color: #555; }
        .meta span b { color: #111; }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; }
        th { background: #f5f5f5; text-align: left; padding: 8px 10px; font-size: 11px; font-weight: 600; text-transform: uppercase; border: 1px solid #e0e0e0; }
        td { padding: 7px 10px; border: 1px solid #e0e0e0; font-size: 12px; }
        tr:nth-child(even) td { background: #fafafa; }
        .text-right { text-align: right; }
        .total-row td { font-weight: 700; background: #f0f0f0; border-top: 2px solid #aaa; }
        .badge { display: inline-block; padding: 2px 8px; border-radius: 3px; font-size: 10px; font-weight: 600; text-transform: uppercase; }
        .badge-new        { background: #dbeafe; color: #1e40af; }
        .badge-processing { background: #fef3c7; color: #92400e; }
        .badge-completed  { background: #d1fae5; color: #065f46; }
        .badge-cancelled  { background: #fee2e2; color: #991b1b; }
        .badge-pending    { background: #fef3c7; color: #92400e; }
        .badge-unloading  { background: #dbeafe; color: #1e40af; }
        .signature-block { margin-top: 40px; display: flex; justify-content: space-between; }
        .signature-line  { width: 200px; border-top: 1px solid #000; padding-top: 4px; font-size: 11px; color: #555; }
        .footer { margin-top: 32px; font-size: 10px; color: #999; text-align: center; border-top: 1px solid #eee; padding-top: 8px; }
        /*
          Поля задаёт @page, а не отступ у body: отступ применяется к потоку
          один раз и на второй странице не повторяется — верхнее поле там
          пропадало. Размер бумаги намеренно не объявлен: объявленный size
          отключает в Chrome выбор ориентации, а этот бланк печатают и
          альбомом.
        */
        @page { margin: 10mm; }
        thead { display: table-header-group; }
        tfoot { display: table-footer-group; }
        tr { break-inside: avoid; page-break-inside: avoid; }
        @media print {
          body { padding: 0; }
          /* Заливки состояний и итоговой строки несут смысл: без них бланк
             печатается плоской сеткой. Браузер фоны сам не печатает. */
          th, .total-row td, .badge {
            print-color-adjust: exact; -webkit-print-color-adjust: exact;
          }
        }
      </style>
    </head>
    <body>
      <div id="print-content">${el.outerHTML}</div>
    </body>
    </html>`);
}

/**
 * Напечатать простую таблицу: заголовок, подзаголовок, шапка и строки.
 *
 * ── Зачем отдельно от printElement ──────────────────────────────────────────
 *
 * printElement переносит на бумагу кусок экрана как есть — со всеми его
 * кнопками, отступами и цветами интерфейса. Для списка должников нужно
 * другое: те же строки, что уходят в файл, и ничего лишнего. Два способа
 * забрать один ответ не должны показывать разное.
 *
 * Стили берутся те же, что у printElement выше: одно правило страницы, одна
 * шапка, повторяющаяся на каждом листе. Дублировать их незачем — функция
 * собирает разметку и отдаёт её той же printDocument.
 */
export function printSimpleReport(opts: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  /** С какого столбца числа: они выравниваются по правому краю. */
  numericFrom?: number;
}) {
  const { title, subtitle, headers, rows, numericFrom = 1 } = opts;

  const right = (i: number) => (i >= numericFrom ? ' class="text-right"' : "");
  const head = headers.map((h, i) => `<th${right(i)}>${sanitizeHtml(h)}</th>`).join("");
  const body = rows
    .map(r => `<tr>${r.map((c, i) => `<td${right(i)}>${sanitizeHtml(c)}</td>`).join("")}</tr>`)
    .join("");

  printDocument(`<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"/>
    <title>${sanitizeHtml(title)}</title>
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: "Inter", -apple-system, sans-serif; font-size: 12px; color: #111; background: #fff; }
      h1 { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
      .meta { font-size: 12px; color: #555; margin-bottom: 14px; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; }
      th { background: #f5f5f5; text-align: left; padding: 8px 10px; font-size: 11px; font-weight: 600; text-transform: uppercase; border: 1px solid #e0e0e0; }
      td { padding: 7px 10px; border: 1px solid #e0e0e0; font-size: 12px; }
      .text-right { text-align: right; white-space: nowrap; }
      /* Размер бумаги не объявлен намеренно: объявленный size отключает в
         Chrome выбор ориентации, а список должников печатают и альбомом. */
      @page { margin: 12mm; }
      thead { display: table-header-group; }
      tr { break-inside: avoid; page-break-inside: avoid; }
      @media print { th { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
    </style></head><body>
    <h1>${sanitizeHtml(title)}</h1>
    ${subtitle ? `<div class="meta">${sanitizeHtml(subtitle)}</div>` : ""}
    <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
    </body></html>`);
}
