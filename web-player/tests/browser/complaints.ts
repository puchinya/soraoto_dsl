import type { ConsoleMessage } from "@playwright/test";

/** What Firefox says about itself, not about the page: that it scrolls in another thread, and that it unpacks a compressed plugin (it warns on every use of `DecompressionStream` in a page, whose result is right). Going to the whole screen ends its own questions about permissions. */
const HARMLESS = ["scroll-linked positioning effect", "The execution of microtasks on this page was reordered", "permission requests should not be issued before entering DOM fullscreen"];
/** What WebKit says when a page is loaded again while a worker still reads a file: the address of the blob, and this. */
const LEFT = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12} due to access control checks\.$/;
/** What Firefox says when a page is loaded again while it plays: it ends the threads of the sound. */
const ENDED = /^\[JavaScript Warning: "Script terminated by timeout at:\s+process@\S+\.js:/;
/** Whether a message of the console is an error or a warning that the page has to answer for. */
export const complains = (m: ConsoleMessage) => ["error", "warning"].includes(m.type()) && !HARMLESS.some((t) => m.text().includes(t)) && !LEFT.test(m.text()) && !ENDED.test(m.text());
