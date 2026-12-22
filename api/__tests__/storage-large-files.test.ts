/**
 * Файл тяжелее 2 МБ доходит до хранилища, а зависшее хранилище не держит работу.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Ночная копия падала с «A timeout occurred while trying to lock a resource,
 * please reduce your request rate» — в каждой попытке каждого повтора (13.09 и
 * 23.12.2026). Слова про замок и частоту запросов сбивали: хранилище не было
 * занято, оно не дождалось самого файла.
 *
 * Тело от 2 МБ SDK по умолчанию не отправляет, а просит разрешения заголовком
 * «Expect: 100-continue» и ждёт его до requestTimeout — у нас две минуты.
 * Посредник Railway разрешение не передаёт, MinIO столько молчания не терпит.
 * Пока копия была легче двух мегабайт, она проходила.
 *
 * ── Что проверяется ─────────────────────────────────────────────────────────
 *
 * Настоящий клиент против настоящего сервера, который ведёт себя как MinIO за
 * таким посредником: разрешения не даёт, тишину дольше срока обрывает теми же
 * словами. Подменённый S3Client здесь бесполезен: поломка жила внутри него.
 *
 * Нарочные поломки: убери `expectContinueHeader: false` из lib/s3.ts — обе
 * загрузки получат тот самый отказ; убери `throwOnRequestTimeout` — последняя
 * проверка повиснет.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { PutObjectCommand } from "@aws-sdk/client-s3";

const env: Record<string, unknown> = {
  s3Bucket: "photos", s3Region: "auto", s3AccessKey: "test", s3SecretKey: "test", s3PublicUrl: "", s3ForcePathStyle: true,
  backupS3Region: "auto", backupS3AccessKey: "test", backupS3SecretKey: "test", backupS3ForcePathStyle: true,
};
vi.mock("../lib/env", () => ({ env }));

const { s3Client, offsiteBackupClient } = await import("../lib/s3");

const PATIENCE_MS = 300; // у MinIO — тридцать секунд
const REFUSAL = `<?xml version="1.0"?><Error><Code>RequestTimeout</Code><Message>A timeout occurred while trying to lock a resource, please reduce your request rate</Message></Error>`;

let server: Server;
let received: number[] = [];
let silent = false;

function storage(req: IncomingMessage, res: ServerResponse): void {
  let bytes = 0;
  const giveUp = () => { res.writeHead(503, { "content-type": "application/xml", connection: "close" }); res.end(REFUSAL); };
  let patience = silent ? undefined : setTimeout(giveUp, PATIENCE_MS);
  req.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (silent) return;
    clearTimeout(patience);
    patience = setTimeout(giveUp, PATIENCE_MS);
  });
  req.on("end", () => {
    if (silent) return;
    clearTimeout(patience);
    received.push(bytes);
    res.writeHead(200, { etag: '"ok"' });
    res.end();
  });
}

beforeAll(async () => {
  server = createServer(storage);
  // Просьбу о разрешении посредник не передаёт: без этого обработчика Node разрешил бы сам.
  server.on("checkContinue", storage);
  await new Promise<void>(ready => { server.listen(0, "127.0.0.1", ready); });
  const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  env.s3Endpoint = endpoint;
  env.backupS3Endpoint = endpoint;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise(done => { server.close(done); });
});
beforeEach(() => { received = []; silent = false; });

const THREE_MB = 3 * 1024 * 1024;
const bigFile = () => new PutObjectCommand({ Bucket: "backups", Key: "k", Body: Buffer.alloc(THREE_MB, 7) });

describe("большой файл и хранилище за посредником", () => {
  it.each([
    ["основное хранилище", s3Client],
    ["зеркало", offsiteBackupClient],
  ])("%s: 3 МБ доходят целиком и с первого раза", async (_name, client) => {
    await (await client()).send(bigFile());
    expect(received).toEqual([THREE_MB]);
  });

  it("хранилище приняло файл и молчит — запрос обрывается по пределу, а не висит", async () => {
    silent = true;
    const client = await s3Client();
    await expect(client.send(bigFile(), { requestTimeout: 100 })).rejects.toMatchObject({ name: "TimeoutError" });
  }, 10_000);
});
