// What the tests do before they write into the source.
import { type Page, expect } from "@playwright/test";

/** Opens the source beside the table. It is closed at the first visit, and a narrow window shows it in place of the table. */
export async function showSource(page: Page) {
  const size = page.viewportSize(), button = page.locator("#sourceBtn");
  if (size && (size.width <= 900 || size.height <= 500)) return;
  await expect(page.locator(".welcome")).toHaveCount(0);
  if (await button.getAttribute("aria-pressed") !== "true") await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
}
