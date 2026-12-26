// The colors of the screen. The style sheet has most of them, and what a canvas draws needs them here.
import { computed, ref, watchEffect } from "vue";
import { library } from "../core/page.ts";

const DARK = {
  roll: "#17191b", ruler: "#26292d", edge: "#0c0d0e", line: "#4a4e54", text: "#c9ccd0", soft: "#b9bdc4", ink: "#f3f3f0", chord: "#f2d28b", high: "#fff", veil: "#ffffff18",
  row: "#2f343a", shut: "#1c1e21", tonic: "#3c454d", tone: "#e9c25a", bar: "#6a7078", beat: "#3f444a", grid: "#32363b",
  cell: "#30343a", other: "#282b2f", name: "#292c30", keyUp: "#d9d9d4", keyDown: "#1b1d1f", on: "#17191b", phrase: "#5f4fa0", again: "#2f6d66", band: "#fff",
};
const LIGHT: typeof DARK = {
  roll: "#eceef0", ruler: "#e2e5e8", edge: "#bfc4c9", line: "#b4bac0", text: "#3b4046", soft: "#4d5359", ink: "#1d2023", chord: "#7a5200", high: "#111315", veil: "#00000014",
  row: "#ffffff", shut: "#dde0e4", tonic: "#d3e4f2", tone: "#d99a00", bar: "#9aa1a8", beat: "#cdd2d7", grid: "#e0e3e7",
  cell: "#ffffff", other: "#f0f2f4", name: "#e7eaed", keyUp: "#ffffff", keyDown: "#3a3e43", on: "#17191b", phrase: "#d5caf6", again: "#bfe3dd", band: "#1d2023",
};
const chosen = ref(library.shelf.settings.theme), bright = matchMedia("(prefers-color-scheme:light)"), system = ref(bright.matches);
bright.addEventListener("change", () => { system.value = bright.matches; });
library.listen(() => { chosen.value = library.shelf.settings.theme; });
const light = computed(() => chosen.value === "light" || (chosen.value === "system" && system.value));
export const look = computed(() => (light.value ? LIGHT : DARK));
/** Sets the colors before the first picture. */
export const startTheme = () => watchEffect(() => {
  document.documentElement.dataset.theme = light.value ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light.value ? "#f6f7f8" : "#1f2124");
});
