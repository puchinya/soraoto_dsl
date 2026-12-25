import { defineStore } from "pinia";
import { computed, shallowRef } from "vue";
import { session } from "../core/page.ts";

/** The state of the session for the components. They change it only through `session`. */
export const useSession = defineStore("session", () => {
  const state = shallowRef(session.state);
  session.listen((next) => { state.value = next; });
  const playing = computed(() => state.value.mode === "playing"), idle = computed(() => state.value.mode === "idle");
  return {
    state, playing, idle,
    busy: computed(() => !playing.value && !idle.value),
    canPlay: computed(() => idle.value && state.value.cannotPlay === null),
  };
});
