/**
 * Ключ, по которому сервер узнаёт повтор заказа.
 *
 * ── Зачем ───────────────────────────────────────────────────────────────────
 *
 * Заказ дошёл, а ответ потерялся: человек видит «нет связи» и нажимает ещё
 * раз. С тем же ключом сервер отдаёт уже созданный заказ, без ключа заводит
 * второй — магазину везут дважды.
 *
 * ── Почему ключ у содержимого ───────────────────────────────────────────────
 *
 * Мастер держал один ключ, пока открыт. После потерянного ответа человек
 * выбирал другой магазин или правил количество — и сервер молча возвращал
 * первый заказ. Другое содержимое — другой заказ и другой ключ. Вернули как
 * было — ключ прежний: помнятся все неотвеченные, а не последний.
 *
 * ── Почему в браузере, а не в памяти экрана ─────────────────────────────────
 *
 * После обрыва уходят посмотреть «Заказы», закрывают окно, а телефон и вовсе
 * выгружает вкладку. Черновик потом возвращается целиком — и без ключа уехал
 * бы вторым заказом.
 *
 * Пришёл ответ — ключ забыт: точно такой же заказ следом уже новый. Без ответа
 * он живёт полдня: завтрашний такой же заказ — тоже новый.
 */
const KEEP_MS = 12 * 3_600_000;
const KEEP = 30;

type Sent = { of: string; key: string; at: number };

/** Ключ хранилища — на человека: за одним компьютером работают по очереди. */
const place = (userId: number) => `warehouse_pro_sent_orders:${userId}`;
/** Хранилища нет (приватное окно) — помним, пока вкладка жива. */
const memory = new Map<number, Sent[]>();

function stored(userId: number): Sent[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(place(userId)) ?? "[]");
    return Array.isArray(list) ? list as Sent[] : [];
  } catch { return []; }
}

const unanswered = (userId: number) =>
  (memory.get(userId) ?? stored(userId)).filter(s => Date.now() - s.at < KEEP_MS);

function keep(userId: number, list: Sent[]): void {
  try {
    localStorage.setItem(place(userId), JSON.stringify(list));
    memory.delete(userId);
  } catch { memory.set(userId, list); }
}

/** Точно такой же заказ уже отправляли и ответа не было — ключ прежний. */
export function repeatKey(userId: number, order: unknown): string {
  const of = JSON.stringify(order);
  const sent = unanswered(userId);
  const same = sent.find(s => s.of === of);
  if (same) return same.key;
  const key = crypto.randomUUID();
  keep(userId, [...sent, { of, key, at: Date.now() }].slice(-KEEP));
  return key;
}

/** Сервер ответил, или заказ лёг в очередь со своим ключом: дальше такой же — новый. */
export function forgetKey(userId: number, key: string | undefined): void {
  keep(userId, unanswered(userId).filter(s => s.key !== key));
}
