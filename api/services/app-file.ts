import { createHash, createHmac } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebStream } from "node:stream/web";
import { env } from "../lib/env";
import { APP_RELEASE } from "../lib/app-release";
import { rootMessage } from "../lib/db-errors";
import { logger } from "../lib/logger";
import { safeEqual } from "../lib/safe-compare";
import { isS3Configured, s3Client, serverSideEncryption } from "../lib/s3";

/*
  APK приложения — у себя, а не по чужой ссылке.

  Ссылка сборки Expo живёт две недели, и агент, которому её переслали позже,
  упирался бы в пустую страницу. Поэтому сервер забирает файл один раз и кладёт
  в хранилище — в закрытый бакет, рядом с копиями базы: общий открыт на чтение
  всем, а приложение раздаём вошедшим (/api/app).

  Отдаётся не из хранилища, а с диска: 76 МБ на слабой связи идут минут десять,
  и каждый такой телефон держал бы соединение с хранилищем. Диск у контейнера
  свой до следующей выкладки — новый процесс приносит файл заново.

  Откуда бы файл ни взялся, до телефона он доходит только с тем отпечатком,
  который записан в коде (lib/app-release.ts). Подменить его в хранилище или по
  ссылке мало: чужой APK сервер не отдаст.
*/

export const APK_TYPE = "application/vnd.android.package-archive";
export const APP_FILE_NAME = `Warehouse-Pro-${APP_RELEASE.version}.apk`;

const DIR = join(tmpdir(), "warehouse-pro-app");
const PATH = join(DIR, `${APP_RELEASE.sha256}.apk`);
const KEY = `app/${APP_RELEASE.sha256.slice(0, 12)}/${APP_FILE_NAME}`;
const bucket = () => (process.env.S3_BACKUP_BUCKET ?? "").trim() || env.s3Bucket;

let bringing: Promise<string> | null = null;
let failedAt = 0;

/** Есть ли что скачивать. Последняя попытка принести файл сорвалась — заодно пробуем снова, не чаще раза в минуту. */
export function appFileAvailable(): boolean {
  if (failedAt && Date.now() - failedAt > 60_000) void appFile().catch(() => { /* причина уже в журнале */ });
  return !failedAt;
}

/** Путь к проверенному файлу на диске. Просят сразу несколько — несём один раз. */
export function appFile(): Promise<string> {
  bringing ??= bring().then(
    path => { failedAt = 0; return path; },
    e => { bringing = null; failedAt = Date.now(); logger.warn("app file unavailable", { version: APP_RELEASE.version, error: rootMessage(e) }); throw e; },
  );
  return bringing;
}

/** Открыть файл на чтение. Диск почистили, пока процесс работал, — приносим заново. */
export async function openAppFile(): Promise<FileHandle> {
  try {
    return await open(await appFile());
  } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") throw e;
    bringing = null;
    return open(await appFile());
  }
}

/**
 * При запуске и раз в сутки: файл на диске и в хранилище.
 *
 * Не ждём первого скачивания: придёт оно после того, как ссылка сборки умрёт, —
 * взять файл будет негде. Пропал из хранилища — кладём обратно с диска.
 */
export async function prepareAppFile(): Promise<{ version: string; stored: boolean }> {
  const { version, bytes } = APP_RELEASE;
  if (!isS3Configured()) return { version, stored: false };
  const path = await appFile();
  if (!(await inStorage())) {
    await keep(path);
    logger.info("app file stored", { version, bytes, key: KEY });
  }
  return { version, stored: true };
}

async function bring(): Promise<string> {
  if (await isOurs(PATH)) return PATH;
  await mkdir(DIR, { recursive: true });
  const reasons: string[] = [];
  for (const [place, take] of [["хранилище", fromStorage], ["ссылка сборки", fromSource]] as const) {
    try {
      const body = await take();
      if (!body) { reasons.push(`${place}: файла нет`); continue; }
      await save(body);
      return PATH;
    } catch (e) {
      reasons.push(`${place}: ${rootMessage(e)}`);
    }
  }
  throw new Error(`APK ${APP_RELEASE.version} взять негде — ${reasons.join("; ")}`);
}

const isMissing = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;

async function fromStorage(): Promise<Readable | null> {
  if (!isS3Configured()) return null;
  const { GetObjectCommand } = await import("@aws-sdk/client-s3");
  try {
    const r = await (await s3Client()).send(new GetObjectCommand({ Bucket: bucket(), Key: KEY }));
    return (r.Body as Readable | undefined) ?? null;
  } catch (e) {
    if (isMissing(e)) return null;
    throw e;
  }
}

async function fromSource(): Promise<Readable | null> {
  const r = await fetch(APP_RELEASE.source, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`ответ ${r.status}`);
  return Readable.fromWeb(r.body as NodeWebStream);
}

async function inStorage(): Promise<boolean> {
  const { HeadObjectCommand } = await import("@aws-sdk/client-s3");
  try {
    const r = await (await s3Client()).send(new HeadObjectCommand({ Bucket: bucket(), Key: KEY }));
    return r.ContentLength === APP_RELEASE.bytes;
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

async function keep(path: string): Promise<void> {
  const { PutObjectCommand } = await import("@aws-sdk/client-s3");
  await (await s3Client()).send(new PutObjectCommand({
    Bucket: bucket(), Key: KEY, Body: await readFile(path), ContentType: APK_TYPE, ...serverSideEncryption(),
  }), { requestTimeout: 5 * 60_000 });
}

/** На диск — через черновик: недокачанный или чужой файл под своим именем не окажется никогда. Замолчавший поток обрываем сами. */
async function save(body: Readable): Promise<void> {
  const draft = `${PATH}.${process.pid}.part`;
  const hash = createHash("sha256");
  let bytes = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      hash.update(chunk);
      if (bytes > APP_RELEASE.bytes) done(new Error("файл больше, чем должен быть"));
      else done(null, chunk);
    },
  });
  try {
    await pipeline(body, check, createWriteStream(draft), { signal: AbortSignal.timeout(10 * 60_000) });
    if (bytes !== APP_RELEASE.bytes || hash.digest("hex") !== APP_RELEASE.sha256) throw new Error("это не тот файл — отпечаток не сходится");
    await rename(draft, PATH);
  } finally {
    await rm(draft, { force: true });
  }
}

async function isOurs(path: string): Promise<boolean> {
  const size = await stat(path).then(s => s.size, () => -1);
  if (size !== APP_RELEASE.bytes) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex") === APP_RELEASE.sha256;
}

/* ── Ссылка на скачивание ────────────────────────────────────────────────────
   Подписана и живёт сутки. По одной куке не обойтись: многие телефоны отдают
   скачивание своему загрузчику, а тот приходит без куки браузера и получал бы
   отказ. Открывает метка один этот файл и больше ничего. */
const PASS_MS = 24 * 60 * 60_000;
const sign = (what: string) => createHmac("sha256", env.appSecret).update(`app-file:${what}`).digest("base64url").slice(0, 22);

export function appFileUrl(userId: number, now = Date.now()): string {
  const what = `${userId}.${Math.floor((now + PASS_MS) / 1000)}`;
  return `/api/app/android/${what}.${sign(what)}/${APP_FILE_NAME}`;
}

/** Кому выдана метка. Просрочена или подделана — null. */
export function readPass(pass: string, now = Date.now()): number | null {
  const m = /^((\d{1,12})\.(\d{10}))\.([\w-]{22})$/.exec(pass);
  if (!m || !safeEqual(m[4], sign(m[1])) || Number(m[3]) * 1000 < now) return null;
  return Number(m[2]);
}

/** Какой кусок просят. null — весь файл, "bad" — такого куска нет. */
export function rangeOf(header: string | undefined, size: number): { start: number; end: number } | "bad" | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end ? "bad" : { start, end };
}
