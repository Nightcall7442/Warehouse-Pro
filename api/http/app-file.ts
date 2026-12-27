import { Hono, type Context } from "hono";
import { Readable } from "node:stream";
import { APP_PAGE } from "@contracts/app-page";
import { APP_RELEASE } from "../lib/app-release";
import { env } from "../lib/env";
import { checkRateLimit } from "../lib/rate-limit";
import { APK_TYPE, APP_FILE_NAME, openAppFile, rangeOf, readPass } from "../services/app-file";

/*
  Скачивание приложения по метке со страницы «Приложение» (services/app-file.ts).

  С докачкой: 76 МБ на связи в поле рвутся, и без кусков телефон начинал бы
  каждый раз сначала. ETag — отпечаток файла: вышла новая сборка, пока качали
  старую, — остаток от неё к началу старой не приклеится.
*/
const routes = new Hono();
const ETAG = `"${APP_RELEASE.sha256}"`;

/** Человеку — страница, где ссылка свежая и сказано, что случилось; загрузчику — код ответа. */
function refuse(c: Context, status: 403 | 503, error: string) {
  return (c.req.header("accept") ?? "").includes("text/html") ? c.redirect(APP_PAGE, 302) : c.json({ error }, status);
}

/*
  Сама страница: почему у неё адрес под /api/ — contracts/app-page.ts. Отдаёт её
  та же раздача, что и остальные страницы (lib/vite.ts). В разработке страницы
  собирает Vite, а сюда попадает только /api/, — туда ведёт короткий адрес.
*/
routes.get(APP_PAGE, c => (env.isProduction ? c.notFound() : c.redirect("/app", 302)));

routes.get("/api/app/android/:pass/:name", async c => {
  const userId = readPass(c.req.param("pass"));
  if (userId === null) return refuse(c, 403, "Ссылка устарела. Откройте страницу «Приложение» ещё раз.");
  // Загрузчик докачивает по кускам, и каждый кусок — запрос: сотня в час хватает и на рваной связи.
  if (!(await checkRateLimit(String(userId), { limit: 100, windowMs: 60 * 60_000, namespace: "app-file" }))) {
    return c.json({ error: "Слишком много загрузок подряд. Попробуйте через час." }, 429);
  }

  // Загрузчик Android докачивает с If-Match: файл уже другой — пусть начнёт заново, а не склеит два.
  const ifMatch = c.req.header("if-match");
  if (ifMatch && ifMatch !== "*" && !ifMatch.includes(ETAG)) return c.body(null, 412);

  const size = APP_RELEASE.bytes;
  const ifRange = c.req.header("if-range");
  const range = ifRange && ifRange !== ETAG ? null : rangeOf(c.req.header("range"), size);
  if (range === "bad") return c.body(null, 416, { "Content-Range": `bytes */${size}` });

  const { start, end } = range ?? { start: 0, end: size - 1 };
  const status = range ? 206 : 200;
  const headers = {
    "Content-Type": APK_TYPE,
    "Content-Disposition": `attachment; filename="${APP_FILE_NAME}"`,
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-cache",
    ETag: ETAG,
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  };
  // Загрузчики спрашивают заголовки заранее; Hono отвечает на HEAD тем же обработчиком, и файл бы открылся зря.
  if (c.req.method === "HEAD") return c.body(null, status, headers);

  try {
    const file = await openAppFile();
    return c.body(Readable.toWeb(file.createReadStream({ start, end })) as ReadableStream, status, headers);
  } catch {
    return refuse(c, 503, "Файл сейчас недоступен. Попробуйте через несколько минут.");
  }
});

export default routes;
