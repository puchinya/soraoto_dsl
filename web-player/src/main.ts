import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { library, session, startSync, studio } from "./core/page.ts";
import { i18n } from "./i18n/index.ts";
import { useDesk } from "./stores/desk.ts";
import "./style.css";

const pinia = createPinia(), app = createApp(App).use(pinia).use(i18n);
await studio.start();
const desk = useDesk(pinia), { start, view } = library.shelf.settings;
desk.view = view;
app.mount("#root");
const { last } = library.shelf.device;
if (start === "last" && last && library.song(last) && !library.song(last)!.gone) await studio.openSong(last);
desk.welcome = !session.document;
void session.check();
startSync();
