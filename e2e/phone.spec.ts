import { test, expect, type Page } from "@playwright/test";
import { login, trpcQuery } from "./harness";

/**
 * Телефон: 390×844, как iPhone у директора.
 *
 * Три жалобы владельца 19–20.09.2026 жили только в узкой раскладке и на
 * настольном стенде не воспроизводились: «настройки открываются снизу»,
 * кольцо прибыли за краем карточки на главной, сумма заказа в две строки.
 * Здесь они проверяются там, где были видны, — на ширине телефона.
 *
 * Нарочная поломка: в ScrollToTop замени `type !== "PUSH"` на сравнение
 * pathname — упадёт «пункт меню повторно»; верни директору шесть вкладок —
 * упадёт «главная директора»; поставь .stat на телефоне подпись под значок — упадут
 * «плитки показателей».
 */
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

/** На сколько страница шире экрана; горизонтальной прокрутки на телефоне быть не должно. */
function sidewaysOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test.describe("телефон", () => {
  test("главная директора — как в мобилке: не шире экрана, четыре вкладки", async ({ page }) => {
    /*
      С 25.09.2026 на телефоне у директора главная мобилки v8 (SupervisorHome:
      подсказки, долги, динамика, статусы, «Трекинг»), а внизу — её вкладки:
      Главная, Карта, Планы, Магазины. Кольца прибыли здесь больше нет — оно
      осталось на главной большого экрана.
    */
    await login(page, "ceo");
    await page.goto("/");
    await expect(page.getByTestId("oversight-home")).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Трекинг|Kuzatuv)$/ })).toBeVisible();
    expect(await sidewaysOverflow(page), "главная шире экрана").toBeLessThanOrEqual(0);
    const tabs = page.locator("nav.bottom-nav-premium button");
    await expect(tabs).toHaveCount(4);
    await expect(tabs.first()).toHaveAttribute("aria-current", "page");
  });

  test("агент: главная и корзина каталога — как в мобилке", async ({ page }) => {
    await login(page, "agent");
    await page.goto("/agent");
    await expect(page.getByRole("button", { name: /^(Новый заказ|Yangi buyurtma)$/ })).toBeVisible();
    await expect(page.getByTestId("agent-hero")).toBeVisible();
    expect(await sidewaysOverflow(page), "главная агента шире экрана").toBeLessThanOrEqual(0);
    await expect(page.locator("nav.bottom-nav-premium button")).toHaveCount(5);

    // Корзина: кнопка на карточке → плашка «В заказе» → мастер заказа с этими товарами.
    await page.goto("/catalog");
    await page.locator("[data-testid^='catalog-add-']").first().click();
    await expect(page.getByTestId("catalog-cart-bar")).toBeVisible();
    await page.getByTestId("catalog-checkout").click();
    await expect(page).toHaveURL(/\/orders\/new\?fromCart=1/);
  });

  /*
    Весь путь заказа пальцем, от первой кнопки главной до строки на сервере.
    Владелец 25.12.2026: «агенты не могут брать заказы» — и директор тоже.
    Мастер проверялся только на большом экране и сразу с выбранным магазином.
  */
  for (const [role, button] of [["agent", "agent-new-order"], ["ceo", "oversight-new-order"]] as const) {
    test(`заказ с главной телефона: ${role}`, async ({ page }) => {
      await login(page, role);
      const newest = async () => (await trpcQuery<{ data: Array<{ id: number }> }>(page, "order.list", { page: 1, pageSize: 1 })).data[0]?.id ?? 0;
      const [me, before] = [await trpcQuery<{ id: number }>(page, "auth.me"), await newest()];
      const next = page.getByTestId("order-next");

      await page.getByTestId(button).tap();
      const shop = page.locator(".shop-pick").first();
      const name = await shop.locator("b").innerText();
      await shop.tap();
      await next.tap(); // магазин → товары
      await page.getByTestId(/^product-add-\d+$/).and(page.locator(":enabled")).first().tap();
      await next.tap(); // товары → проверка
      expect(await sidewaysOverflow(page), "проверка заказа шире экрана").toBeLessThanOrEqual(0);
      await next.tap(); // подтвердить
      await page.waitForURL(url => !url.pathname.startsWith("/orders/new"), { timeout: 20_000 });

      const id = await newest();
      expect(id, "заказ до сервера не дошёл").toBeGreaterThan(before);
      const order = await trpcQuery<{ agentId: number; shop?: { name: string }; shopName?: string; items: unknown[] }>(page, "order.getById", { id });
      expect(order.agentId, "продажа не за тем, кто оформил").toBe(me.id);
      expect(order.shop?.name ?? order.shopName).toBe(name);
      expect(order.items).toHaveLength(1);
    });
  }

  test("шапка лендинга: «Ру/Uz» и меню — цели в 44 точки и нажимаются", async ({ page }) => {
    // 25.09.2026: «в браузере телефона эти кнопки не нажимаются, особенно в
    // айфонах». Строку состояния iPhone здесь не воспроизвести (у Chromium
    // нет safe-area), её стережёт landing-header-tappable; здесь — размер и
    // то, что по центру кнопки лежит сама кнопка, а не чужой слой.
    await page.goto("/");
    const uz = page.locator("nav button:visible", { hasText: /^uz$/i });
    const menu = page.locator("nav button:visible[aria-label]");
    for (const b of [uz, menu]) {
      const box = (await b.boundingBox())!;
      expect(box.height, "цель касания ниже 44 точек").toBeGreaterThanOrEqual(44);
      expect(box.width, "цель касания уже 44 точек").toBeGreaterThanOrEqual(44);
      const onTop = await b.evaluate(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
      expect(onTop, "кнопку накрывает другой слой").toBe(true);
    }
    await uz.tap();
    await expect(uz).toHaveAttribute("aria-pressed", "true");
    await menu.tap();
    await expect(page.locator("nav button:visible", { hasText: /^(Войти|Kirish)$/ })).toBeVisible();
  });

  test("заказы: сумма в карточке одной строкой и на экране", async ({ page }) => {
    await login(page, "ceo");
    await page.goto("/orders");
    const amount = page.getByTestId("order-card-total").first();
    await expect(amount).toBeVisible();
    const r = await amount.evaluate(el => { const b = el.getBoundingClientRect(); return { h: b.height, right: b.right, screen: window.innerWidth }; });
    expect(r.h, "сумма переносится на вторую строку").toBeLessThan(28);
    expect(r.right, "сумма за краем экрана").toBeLessThanOrEqual(r.screen);
    expect(await sidewaysOverflow(page), "заказы шире экрана").toBeLessThanOrEqual(0);
  });

  test("товары: плитки показателей на телефоне компактные", async ({ page }) => {
    await login(page, "ceo");
    await page.goto("/products");
    const tiles = page.locator("main .stat");
    await expect(tiles).toHaveCount(3);
    const heights = await tiles.evaluateAll(els => els.map(e => e.getBoundingClientRect().height));
    for (const h of heights) expect(h, "плитка показателя во весь рост").toBeLessThan(110);
  });

  test("пункт меню повторно открывает настройки с начала", async ({ page }) => {
    await login(page, "ceo");
    await page.goto("/settings?section=invoices");
    await expect(page.getByTestId("invoice-preview")).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const before = await page.evaluate(() => window.scrollY);
    expect(before, "страница накладных не прокрутилась — проверка не о чём").toBeGreaterThan(200);
    await page.getByRole("button", { name: /^(Меню|Menyu)$/ }).click();
    // Меню есть и настольное (скрыто), и в шторке — нажимаем видимое.
    await page.locator(".sidebar-nav-item:visible", { hasText: /^(Настройки|Sozlamalar)$/ }).first().click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: "настройки открылись не с начала" }).toBe(0);
  });

  test("таблицы на телефоне — карточками: все колонки на экране, ничего не режется справа", async ({ page }) => {
    await login(page, "ceo");
    for (const path of ["/users", "/arrivals", "/agent/kpi", "/control", "/pnl"]) {
      await page.goto(path);
      const cards = page.locator(".row-card");
      await expect(cards.first(), `${path}: таблица не стала карточками`).toBeVisible();
      expect(await sidewaysOverflow(page), `${path} шире экрана`).toBeLessThanOrEqual(0);
      // Ни одна ячейка и ни одна строка карточки не уходит за правый край экрана.
      const over = await page.evaluate(() => Array.from(document.querySelectorAll(".row-card, .row-card-body > *")).filter(el => el.getBoundingClientRect().right > window.innerWidth + 1).length);
      expect(over, `${path}: за краем экрана — ${over}`).toBe(0);
    }
  });

  test("страницы директора не шире экрана", async ({ page }) => {
    await login(page, "ceo");
    for (const path of ["/shops", "/warehouse", "/settings", "/reports", "/agent/kpi"]) {
      await page.goto(path);
      await page.waitForLoadState("load");
      expect(await sidewaysOverflow(page), `${path} шире экрана`).toBeLessThanOrEqual(0);
    }
  });
});
