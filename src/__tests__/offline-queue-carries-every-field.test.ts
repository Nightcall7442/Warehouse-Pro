import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * Офлайн-очередь обязана довозить ВСЁ, что довозит обычная отправка.
 *
 * ── Почему это отдельный страж ──────────────────────────────────────────────
 *
 * Заказ уходит на сервер двумя путями. Онлайн — order из NewOrder.tsx.
 * Офлайн — та же запись ложится в очередь, а потом queuedOrder
 * (useOfflineSync) перечисляет поля РУКАМИ и отправляет заново.
 *
 * Из-за этого новое поле заказа появляется в одном месте и не появляется в
 * другом, а ошибка не видна ничем: заказ уйдёт, ничего не упадёт, просто
 * обещанный магазину срок (или скидка, или способ оплаты) до системы не
 * доедет. Заметить это можно только у клиента и только потом.
 *
 * Поэтому набор полей сверяется буквально, и добавивший поле обязан пройти
 * оба места.
 */

const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

/** Комментарий с двоеточием — не поле. Убираем их до разбора. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * Ключи объекта, записанные с начала строки: `имя:` и сокращённое `имя,`.
 *
 * Сокращённую запись учитывать обязательно: половина полей в payload
 * записана именно так (`shopId,`, `paymentMethod,`), и без неё страж сверял
 * бы половину набора, считая себя целым.
 */
function topLevelKeys(block: string): string[] {
  return [...stripComments(block).matchAll(/^\s*([A-Za-z_$][\w$]*)\s*(?::|,\s*$)/gm)].map(m => m[1]);
}

/** Кусок текста от открывающей скобки до её пары. */
function blockAfter(src: string, marker: string): string {
  const at = src.indexOf(marker);
  expect(at, `не найдено начало: ${marker}`).toBeGreaterThan(-1);
  let depth = 0;
  for (let i = at + marker.length - 1; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(at, i + 1);
    }
  }
  throw new Error(`не закрыта скобка: ${marker}`);
}

describe("офлайн-очередь довозит то же, что и обычная отправка", () => {
  const PAGE = read("src/pages/NewOrder.tsx");
  const ONLINE = blockAfter(PAGE, "const order = {");
  const SYNC = read("src/hooks/useOfflineSync.ts");
  const OFFLINE = blockAfter(SYNC, "export function queuedOrder(order: Record<string, unknown>, userId: number) {").replace(/^[^\n]*\n/, "");

  it("наборы полей совпадают", () => {
    // Ключ повтора считается по самому заказу и потому добавляется к нему отдельно.
    expect(read("src/hooks/useSendOrder.ts")).toContain("const payload = { ...order, idempotencyKey: repeatKey(user.id, order) };");
    const online = [...topLevelKeys(ONLINE), "idempotencyKey"].sort();
    // Время записи знает только очередь: обычная отправка и есть «сейчас».
    expect(topLevelKeys(OFFLINE), "вечерний заказ станет завтрашним").toContain("recordedAt");
    const offline = topLevelKeys(OFFLINE).filter(k => k !== "recordedAt").sort();

    expect(online.length, "поля онлайн-отправки не разобрались").toBeGreaterThan(4);
    expect(
      offline,
      `офлайн не довозит: ${online.filter(k => !offline.includes(k)).join(", ") || "—"}; ` +
      `лишнее в офлайне: ${offline.filter(k => !online.includes(k)).join(", ") || "—"}`,
    ).toEqual(online);
  });

  it("кнопка «Отправить» и отправка сама по себе берут один список", () => {
    // У кнопки был свой, без обещанного срока и без времени записи.
    expect(SYNC).toContain("mutateAsync(queuedOrder(order, user.id))");
    expect(read("src/pages/OfflineOrders.tsx")).toContain("mutateAsync(queuedOrder(order, user?.id ?? 0))");
  });

  it("обещанный срок среди них", () => {
    // Именно на нём это и поймали: агент называет срок магазину, связь на
    // складе пропадает регулярно, и потерянное обещание выглядит как срыв.
    expect(topLevelKeys(ONLINE)).toContain("promisedDeliveryAt");
    expect(topLevelKeys(OFFLINE)).toContain("promisedDeliveryAt");
  });
});
