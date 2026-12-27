import { authedQuery, createRouter } from "./middleware";
import { APP_RELEASE } from "./lib/app-release";
import { appFileAvailable, appFileUrl } from "./services/app-file";

/** Приложение для телефона — страница «Приложение» (/api/app). Открыто каждому, кто вошёл. */
export const mobileAppRouter = createRouter({
  release: authedQuery.query(({ ctx }) => ({
    version: APP_RELEASE.version,
    bytes: APP_RELEASE.bytes,
    android: APP_RELEASE.android,
    available: appFileAvailable(),
    url: appFileUrl(ctx.user.id),
  })),
});
