import { TRPCError } from "@trpc/server";
import { BUSY_ERROR_TEXT, INTERNAL_ERROR_TEXT, localizeServerMessage, type UiLang } from "@contracts/error-messages";
import { isTemporaryFailure } from "./db-errors";

// ── Что можно показать человеку, а что обязано остаться «внутренней ошибкой» ──
//
// Признаки сбоя, а не разговора с оператором: код драйвера MySQL (ER_DUP_ENTRY),
// сетевой код (ECONNREFUSED), состояние SQL. Такие сообщения умеют содержать
// куски запроса и чужие данные — в том числе по-русски, из самих строк базы, —
// поэтому одной проверки «текст русский» мало.
//
// Сетевые коды — перечнем, а не «E и три большие буквы»: под то правило
// подпадали названия товаров — «EXTRA», «ELITE», — и отказ «EXTRA кола: на
// складе 3, а в заказе 10» агент видел как «Внутреннюю ошибку сервера».
const RUNTIME_FAILURE_MARKERS = /\b(ER_[A-Z_]+|E(?:CONN[A-Z]+|PIPE|TIMEDOUT|NOTFOUND|AI_AGAIN|ACCES|PERM|EXIST|NOENT|MFILE|HOSTUNREACH|NETUNREACH|ADDRINUSE|ADDRNOTAVAIL)|PROTOCOL_[A-Z_]+|SQLSTATE|SELECT|INSERT|UPDATE|DELETE|WHERE|undefined|null|NaN)\b/;

/**
 * Ошибка написана для оператора, а не для разработчика?
 *
 * Бизнес-проверки в сервисах бросают обычный `new Error("Недостаточно товара на
 * складе (доступно: 3, запрошено: 10)")`. tRPC считает любой не-TRPCError
 * внутренним сбоем, и в проде текст подменялся на «Внутренняя ошибка сервера.
 * Попробуйте позже.». Агент в поле из-за этого не понимал, что надо уменьшить
 * количество, и жал повтор — каждая попытка ложилась в error-log как 500.
 *
 * Правильное место для такой проверки — сам бросок (TRPCError с кодом
 * BAD_REQUEST, как в agent-router и order.ts), и он остаётся правильным. Это —
 * подстраховка для мест, где до сих пор стоит голый throw: показать текст,
 * который заведомо написан человеку, и не показать ничего остального.
 *
 * Пропускается только то, что похоже на заготовленное сообщение: ровно класс
 * Error (TypeError и RangeError — это ошибки кода), без полей драйвера, одна
 * короткая строка, по-русски и без технических маркеров. Всё прочее, включая
 * любую ошибку mysql2 с русским значением внутри, по-прежнему маскируется.
 *
 * Отдельно — отказы подключения к 1С (OneCError, BlockedAddressError): их
 * тексты написаны для того, кто настраивает обмен («1С не подключена:
 * заполните подключение в настройках», «1С: неверный логин или пароль»), а
 * экран 1С видел вместо них «Внутреннюю ошибку сервера» (04.10.2026).
 */
const OPERATOR_FACING_CLASSES = new Set(["OneCError", "BlockedAddressError"]);

export function isOperatorFacingError(cause: unknown): boolean {
  if (!(cause instanceof Error)) return false;
  if (OPERATOR_FACING_CLASSES.has(cause.name)) {
    return !!cause.message && cause.message.length <= 300 && !/[\n\r]/.test(cause.message);
  }
  if (cause.constructor !== Error) return false;

  const fields = cause as unknown as Record<string, unknown>;
  if (fields.code !== undefined || fields.errno !== undefined
    || fields.sqlState !== undefined || fields.syscall !== undefined) return false;

  const msg = cause.message;
  if (!msg || /[\n\r]/.test(msg)) return false;
  // Текст из словаря отказов написали мы сами — длинное или латинское название
  // товара внутри него ничего не меняет.
  if (localizeServerMessage(msg, "ru") !== null) return true;
  if (msg.length > 200 || !/[А-Яа-яЁё]/.test(msg)) return false;
  return !RUNTIME_FAILURE_MARKERS.test(msg);
}

/**
 * Причина отказа по ОДНОЙ записи пачки — теми же словами, что у одиночного действия.
 *
 * Массовая смена статуса и массовое завершение складывали в ответ e.message
 * как есть: сбой базы доезжал до экрана текстом «Failed query: update
 * `orders` set …», а узбекский интерфейс получал русский отказ. Одиночное
 * действие через форматтер (middleware.ts) говорило верно — пачка шла мимо него.
 */
export function refusalText(error: unknown, lang: UiLang): string {
  if (isTemporaryFailure(error)) return BUSY_ERROR_TEXT[lang];
  const meant = error instanceof TRPCError ? error.code !== "INTERNAL_SERVER_ERROR" : isOperatorFacingError(error);
  if (!meant) return INTERNAL_ERROR_TEXT[lang];
  const message = (error as Error).message;
  return localizeServerMessage(message, lang) ?? message;
}
