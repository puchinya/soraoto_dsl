import { defineStore } from "pinia";
import { computed, shallowRef } from "vue";
import { server } from "../core/page.ts";

/** The sound server of this computer, and whether its dialog is open. */
export const useServer = defineStore("server", () => {
  const state = shallowRef(server.state), open = shallowRef(false);
  server.listen((next) => { state.value = next; });
  /** Someone who never asked for it does not see it in the line at the bottom. */
  const shown = computed(() => state.value.allowed || state.value.mode !== "off");
  const tone = computed(() => (state.value.mode === "on" ? "good" : state.value.mode === "lost" || state.value.trouble ? "bad" : state.value.mode === "off" ? "" : "wait"));
  return { state, open, shown, tone };
});
