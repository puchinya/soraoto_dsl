import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";

export const exportButton = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Export", exact: true });
export async function openExport(page: Page, name = "Export audio") {
  await page.getByRole("button", { name: "Save and export" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  await exportButton(page).waitFor();
  return page.getByRole("dialog", { name });
}
/** What the click gives to the user. */
export async function downloaded(page: Page, click: () => Promise<void>, timeout?: number) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout }), click()]);
  return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) };
}
/** Exports the whole song, with choices by their labels. */
export async function exported(page: Page, choices: Record<string, string> = {}, timeout?: number) {
  const box = await openExport(page);
  for (const [label, value] of Object.entries(choices)) await box.getByLabel(label).selectOption(value);
  return downloaded(page, () => exportButton(page).click(), timeout);
}
