// The window that signs in to Google. The editor is isolated for shared memory, so it can neither load the script of
// Google safely nor talk to the window that Google opens. This page can, and gives the key to the open tabs.
// The app on the Home Screen of an iPhone or iPad shows it on the same screen instead. Then Google answers to the app.
import { CLIENT, KEYS } from "./core/sync/client.ts";
import { SCOPES } from "./core/sync/drive.ts";
import { leaveToAsk, sameScreen } from "./core/sync/login.ts";
import { i18n } from "./i18n/index.ts";

interface Answer { access_token?: string; expires_in?: number | string; error?: string }
interface OAuth { initTokenClient(o: { client_id: string; scope: string; prompt: string; callback(a: Answer): void; error_callback(e: { type: string }): void }): { requestAccessToken(): void }; hasGrantedAllScopes(a: Answer, ...scopes: string[]): boolean }
const { t } = i18n.global, at = (id: string) => document.getElementById(id)!, button = at("go") as HTMLButtonElement;
at("title").textContent = t("signin.title");
at("about").textContent = t("signin.about");
button.textContent = t("signin.go");
const say = (text: string) => { at("state").textContent = text; };

/** The app sends the user back here with the reason when Google gave no key. */
function here() {
  const cancel = at("cancel") as HTMLButtonElement, given = new URLSearchParams(location.hash.slice(1)), state = given.get("ask"), why = given.get("why");
  if (!state) { location.replace("./"); return; }
  if (why === "failed" || why === "scopes") say(t(`signin.${why}`));
  cancel.textContent = t("ask.cancel");
  cancel.onclick = () => location.replace("./");
  cancel.hidden = false;
  button.onclick = async () => { button.disabled = true; say(""); if (!await leaveToAsk(CLIENT, state)) { button.disabled = false; say(t("signin.noScript")); } };
  // Back from Google, the browser may show this page as it was left.
  window.addEventListener("pageshow", (e) => { if (e.persisted) button.disabled = false; });
  button.disabled = false;
  button.focus();
}

const script = document.createElement("script");
script.src = "https://accounts.google.com/gsi/client";
script.onerror = () => say(t("signin.noScript"));
script.onload = () => {
  const { oauth2 } = (globalThis as unknown as { google: { accounts: { oauth2: OAuth } } }).google.accounts;
  const client = oauth2.initTokenClient({
    client_id: CLIENT, scope: SCOPES, prompt: "",
    callback(answer) {
      button.disabled = false;
      if (!answer.access_token || !oauth2.hasGrantedAllScopes(answer, ...SCOPES.split(" "))) { say(t(answer.error || !answer.access_token ? "signin.failed" : "signin.scopes")); return; }
      const channel = new BroadcastChannel(KEYS);
      // A little before the end, so that no request runs into it.
      channel.postMessage({ key: { token: answer.access_token, until: Date.now() + (Number(answer.expires_in) - 60) * 1000 } });
      say(t("signin.done"));
      setTimeout(() => window.close(), 300);
    },
    error_callback(e) { button.disabled = false; say(t(e.type === "popup_failed_to_open" ? "signin.popup" : "signin.failed")); },
  });
  button.onclick = () => { button.disabled = true; say(""); client.requestAccessToken(); };
  button.disabled = false;
  button.focus();
};
if (!CLIENT) say(t("sync.unready")); else if (sameScreen()) here(); else document.head.append(script);
