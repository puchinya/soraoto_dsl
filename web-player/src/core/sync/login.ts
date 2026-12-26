// Gets a key at the start without a click. The page goes to Google and comes right back, because a window needs a click.
import type { Held } from "./key.ts";
import { SCOPES } from "./drive.ts";

const PLACE = "soraoto-login";
/** The page of Google that answers at once: with a key, or that it has to ask the user. */
export const askUrl = (client: string, back: string, state: string, mail: string) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: client, redirect_uri: back, response_type: "token", scope: SCOPES, state, prompt: "none", ...(mail && { login_hint: mail }) })}`;
/** The key in the address that Google came back to. Only the answer to our own question counts. */
export function keyIn(hash: string, state: string | null, now = Date.now()): Held | null {
  const a = new URLSearchParams(hash.replace(/^#/, "")), token = a.get("access_token"), seconds = Number(a.get("expires_in")), given = (a.get("scope") ?? "").split(" ");
  if (!token || !state || a.get("state") !== state || !(seconds > 60) || !SCOPES.split(" ").every((s) => given.includes(s))) return null;
  // A little before the end, so that no request runs into it.
  return { token, until: now + (seconds - 60) * 1000 };
}
/** Takes the answer out of the address, so that no history and no reload has it. */
export function takeAnswer(): Held | null {
  if (!/[#&]state=/.test(location.hash)) return null;
  const held = keyIn(location.hash, sessionStorage.getItem(PLACE));
  history.replaceState(null, "", location.pathname + location.search);
  if (held) sessionStorage.removeItem(PLACE);
  return held;
}
/** Leaves the page for Google. False when it stays, as without a network. A tab whose question failed does not ask again. */
export async function leaveForKey(client: string, mail: string): Promise<boolean> {
  if (sessionStorage.getItem(PLACE) || !navigator.onLine) return false;
  // Without Google, the browser would show its own error in the place of the app.
  try { await fetch("https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id", { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(2000) }); } catch { return false; }
  const state = crypto.randomUUID();
  sessionStorage.setItem(PLACE, state);
  // Back from a page of Google that could not answer, the browser may show this page as it was left.
  window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
  location.assign(askUrl(client, new URL("./", location.href).href, state, mail));
  return true;
}
