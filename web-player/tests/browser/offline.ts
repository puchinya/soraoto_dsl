import { type Page, expect } from "@playwright/test";

/** Opens the page, waits until it is kept, and opens it again without a network. */
export async function openOffline(page: Page) {
  await page.goto("./");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const shared = await page.evaluate(() => crossOriginIsolated);
  await page.context().setOffline(true);
  await page.reload();
  expect(await page.evaluate(() => [navigator.onLine, !!navigator.serviceWorker.controller, crossOriginIsolated])).toEqual([false, true, shared]);
}
