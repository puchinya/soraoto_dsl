import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { materials, library, offerTools, plugins, recorder, server, session, signInAgain, startSync, studio, tidy } from "./core/page.ts";
import { exampleIn } from "./core/manual.ts";
import { passOn, takePlace } from "./core/sync/login.ts";
import { pairIn } from "../../engine/host/link.ts";
import { pair } from "./components/serverActions.ts";
import { openExample } from "./components/help.ts";
import { i18n } from "./i18n/index.ts";
import { useDesk } from "./stores/desk.ts";
import { listenDoubleTap } from "./components/doubleTap.ts";
import { listenLongPress } from "./components/longPress.ts";
import { startTheme } from "./components/theme.ts";
import "./style.css";

// The window that connects again only passes its answer on.
if (passOn()) await new Promise(() => {});
// The secret of a QR code must not stay in the address, nor in the history.
const found = pairIn(location.hash);
if (location.hash.startsWith("#pair=")) history.replaceState(null, "", location.pathname + location.search);
const pinia = createPinia(), app = createApp(App).use(pinia).use(i18n);
// Before the first wait, so that an agent that looks early knows that there will be tools.
const toolsMayCome = Promise.withResolvers<void>();
void offerTools(toolsMayCome.promise, () => { desk.welcome = false; }).catch((e) => session.log.add("agent.failed", { message: String(e) }));
await studio.start();
await materials.look().catch(() => {});
setTimeout(() => void tidy().catch(() => {}), 10_000);
// The plugins of the player go into `Plugins` by themselves, after the page is there.
setTimeout(() => void plugins.stock().catch((e) => session.log.add("plugins.standard", { reason: String(e) })), 1500);
// Before the page is there, so that nobody loses what they do in it.
// Google would send the page back without the secret.
if (!found && await signInAgain()) await new Promise(() => {});
startTheme();
listenLongPress();
listenDoubleTap();
const desk = useDesk(pinia), { start, view } = library.shelf.settings;
desk.view = view;
app.mount("#root");
const { last, version } = library.shelf.device, place = takePlace();
// Before 0.1.1 no version was kept, so the songs tell that the app was here before.
desk.updated = version ? version !== __PLAYER_VERSION__ : !!last || library.shelf.songs.length > 0;
if (version !== __PLAYER_VERSION__) void library.setDevice({ version: __PLAYER_VERSION__ }).catch((e) => session.log.add("version.kept", { message: String(e) }));
if (place?.sample) { await studio.samplesRead; await studio.openSample(place.sample); }
else if (place?.song && library.song(place.song) && !library.song(place.song)!.gone) await studio.openSong(place.song);
else if (!place && start === "last" && last && library.song(last) && !library.song(last)!.gone) await studio.openSong(last);
desk.welcome = !session.document || !!place?.welcome;
const example = exampleIn(location.hash);
if (example) { history.replaceState(null, "", location.pathname + location.search); await openExample(example, () => { desk.welcome = false; }); }
// Whatever the settings say, an update shows what changed once. The song that opened waits below.
if (desk.updated) desk.welcome = true;
void session.check();
// What a tab that closed had recorded.
void recorder.leftovers().catch((e) => session.log.add("recording.left", { message: String(e) }));
startSync();
void (async () => { if (!found || !await pair(found)) void server.start(); })();
toolsMayCome.resolve();
// Without it the app works the same, but only with a network.
if (import.meta.env.PROD) navigator.serviceWorker?.register("sw.js").catch(() => {});
