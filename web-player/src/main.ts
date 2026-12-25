import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { session } from "./core/page.ts";
import { i18n } from "./i18n/index.ts";
import "./style.css";

createApp(App).use(createPinia()).use(i18n).mount("#root");
void session.start();
