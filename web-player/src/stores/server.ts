import { defineStore } from "pinia";
import { computed, shallowRef } from "vue";
import { server } from "../core/page.ts";

/** The sound server of this computer, and whether its dialog is open. */
export const useServer = defineStore("server", () => {
  const state = shallowRef(server.state), open = shallowRef(false);
  server.listen((next) => { state.value = next; });
  /** Someone who never asked for it does not see it in the line at the bottom. */
  const shown = computed(() => state.value.allowed || state.value.computers.length > 0 || state.value.mode !== "off");
  const tone = computed(() => (state.value.mode === "on" ? "good" : state.value.mode === "lost" || state.value.trouble ? "bad" : state.value.mode === "off" ? "" : "wait"));
  /** What it is connected to: null for this computer. */
  const name = computed(() => state.value.computers.find((c) => c.room === state.value.via)?.name ?? null);
  return { name, state, open, shown, tone };
});
