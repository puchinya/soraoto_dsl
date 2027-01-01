// Gets a key without a window: the page goes to Google and comes back. At the start this needs no click, as a window would.
// The app on the Home Screen of an iPhone or iPad signs in this way, too, because a window there cannot give it the key.
import type { Held } from "./key.ts";
import { SCOPES } from "./drive.ts";

const PLACE = "soraoto-login";
/** These are in `localStorage`: a page that comes back may see an old `sessionStorage`, with the question before this one. */
const ASKED = "soraoto.signin", WINDOW = "soraoto.window", BACK = "soraoto.back", HOUR = 3600_000;
/** Whether to sign in on the same screen. Only the app on the Home Screen of an iPhone or iPad does. */
export const sameScreen = () => (navigator as { standalone?: boolean }).standalone === true && navigator.maxTouchPoints > 1;
/** The page of Google. A silent one answers at once: with a key, or that it has to ask the user. */
export const askUrl = (client: string, back: string, state: string, mail: string, silent = true) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: client, redirect_uri: back, response_type: "token", scope: SCOPES, state, ...(silent && { prompt: "none" }), ...(mail && { login_hint: mail }) })}`;
/** The key in the address that Google came back to. Only the answer to our own question counts. */
export function keyIn(hash: string, state: string | null, now = Date.now()): Held | null {
  const a = new URLSearchParams(hash.replace(/^#/, "")), token = a.get("access_token"), seconds = Number(a.get("expires_in")), given = (a.get("scope") ?? "").split(" ");
  if (!token || !state || a.get("state") !== state || !(seconds > 60) || !SCOPES.split(" ").every((s) => given.includes(s))) return null;
  // A little before the end, so that no request runs into it.
  return { token, until: now + (seconds - 60) * 1000 };
}
export type Trouble = "failed" | "scopes";
/** Google answers so to a silent question when it has to ask the user. Nothing has failed then. */
const ASKS = new Set(["interaction_required", "login_required", "consent_required", "account_selection_required"]);
/** `trouble` tells why the user, who asked for it, got no key. It is empty when Google only wants to ask the user. */
export interface Answer { held: Held | null; asked: boolean; trouble: Trouble | "" }
export const troubleIn = (a: URLSearchParams): Trouble | "" => (a.has("access_token") ? "scopes" : ASKS.has(a.get("error") ?? "") ? "" : "failed");
/** Takes the answer out of the address, so that no history and no reload has it. */
export function takeAnswer(): Answer | null {
  if (!/[#&]state=/.test(location.hash)) return null;
  const { hash } = location, a = new URLSearchParams(hash.slice(1)), mine = localStorage.getItem(ASKED), asked = !!mine && a.get("state") === mine;
  const held = keyIn(hash, asked ? mine : sessionStorage.getItem(PLACE));
  history.replaceState(null, "", location.pathname + location.search);
  if (asked) localStorage.removeItem(ASKED);
  if (held) sessionStorage.removeItem(PLACE);
  return { held, asked, trouble: troubleIn(a) };
}
/** Where the user was before the page went away to sign in. */
export interface Place { song: string | null; sample: string | null; welcome: boolean }
export const keepPlace = (place: Place) => localStorage.setItem(BACK, JSON.stringify({ ...place, at: Date.now() }));
/** A place from a sign-in that the user left long ago does not count. */
export function takePlace(now = Date.now()): Place | null {
  const kept = localStorage.getItem(BACK), place = kept ? JSON.parse(kept) as Place & { at: number } : null;
  localStorage.removeItem(BACK);
  return place && now - place.at < HOUR ? place : null;
}
/** Without Google, the browser would show its own error in the place of the app. */
async function reached() {
  try { await fetch("https://www.googleapis.com/discovery/v1/apis/drive/v3/rest?fields=id", { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(2000) }); return true; } catch { return false; }
}
/** The page that signs in, for a new question. The app itself keeps the question. */
export function signInPage(why: Trouble | "" = ""): string {
  const state = crypto.randomUUID();
  localStorage.setItem(ASKED, state);
  return `signin.html#${new URLSearchParams({ ask: state, why })}`;
}
/** Leaves the page that signs in for Google, which asks the user and answers to the app. False when it stays. */
export async function leaveToAsk(client: string, state: string): Promise<boolean> {
  if (!navigator.onLine || !await reached()) return false;
  location.assign(askUrl(client, new URL("./", location.href).href, state, "", false));
  return true;
}
/** Connects again on the same screen, without the page that signs in. False when it stays. */
export async function leaveAgain(client: string, mail: string): Promise<boolean> {
  if (!navigator.onLine || !await reached()) return false;
  const state = crypto.randomUUID();
  localStorage.setItem(ASKED, state);
  location.assign(askUrl(client, new URL("./", location.href).href, state, mail));
  return true;
}
/** The window that signs in, or connects again when there is a `mail`. It closes by itself, unless Google has to ask the user. With a `pick` it goes on to the files of Google Drive. */
export const windowPage = (mail: string, pick = "") => { const q = new URLSearchParams({ ...(mail && { again: mail }), ...(pick && { pick }) }).toString(); return q ? `signin.html#${q}` : "signin.html"; };
/** The window that shows the files. */
export const pickPage = (pick: string) => `pick.html#${new URLSearchParams({ pick })}`;
/** The window leaves for Google. It keeps no page to go back to, because a browser closes only a window without a history. */
/** `pick` comes back with the answer. */
export async function leaveWindow(client: string, mail: string, pick = ""): Promise<boolean> {
  if (!navigator.onLine || !await reached()) return false;
  const state = [crypto.randomUUID(), pick].filter(Boolean).join(".");
  localStorage.setItem(WINDOW, state);
  location.replace(askUrl(client, new URL("./", location.href).href, state, mail));
  return true;
}
/** Google answers to the address of the app only. An answer to the window goes on to the page that signs in. True when it does. */
export function passOn(): boolean {
  const state = localStorage.getItem(WINDOW);
  if (!state || new URLSearchParams(location.hash.slice(1)).get("state") !== state) return false;
  location.replace(`signin.html${location.hash}`);
  return true;
}
/** The answer that the window got, taken out of its address. */
export function takeWindowAnswer(): { held: Held | null; trouble: Trouble | ""; pick: string } | null {
  const { hash } = location, a = new URLSearchParams(hash.slice(1)), state = localStorage.getItem(WINDOW);
  if (!a.has("state")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  if (!state || a.get("state") !== state) return null;
  localStorage.removeItem(WINDOW);
  return { held: keyIn(hash, state), trouble: troubleIn(a), pick: state.split(".")[1] ?? "" };
}
/** Leaves the page for Google. False when it stays, as without a network. A tab whose question failed does not ask again. */
export async function leaveForKey(client: string, mail: string): Promise<boolean> {
  if (sessionStorage.getItem(PLACE) || !navigator.onLine) return false;
  if (!await reached()) return false;
  const state = crypto.randomUUID();
  sessionStorage.setItem(PLACE, state);
  // Back from a page of Google that could not answer, the browser may show this page as it was left.
  window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });
  location.assign(askUrl(client, new URL("./", location.href).href, state, mail));
  return true;
}
