import type { ConsoleMessage } from "@playwright/test";

/** What Firefox says about itself, not about the page: that it scrolls in another thread, and that it unpacks a compressed plugin (it warns on every use of `DecompressionStream` in a page, whose result is right). */
const HARMLESS = ["scroll-linked positioning effect", "The execution of microtasks on this page was reordered"];
/** Whether a message of the console is an error or a warning that the page has to answer for. */
export const complains = (m: ConsoleMessage) => ["error", "warning"].includes(m.type()) && !HARMLESS.some((t) => m.text().includes(t));
