import { defineStore } from "pinia";
import { computed, shallowRef } from "vue";
import type { Span } from "../../../engine/compiler/ast.ts";
import { session } from "../core/page.ts";

/** The state of the session for the components. They change it only through `session`. */
export const useSession = defineStore("session", () => {
  const state = shallowRef(session.state), document = shallowRef(session.document), chosen = shallowRef<readonly Span[]>([]);
  let unlisten = () => {};
  session.listen((next) => {
    if (document.value !== session.document) {
      unlisten();
      document.value = session.document;
      chosen.value = document.value?.chosen ?? [];
      unlisten = document.value?.listen(() => { chosen.value = document.value!.chosen; }) ?? (() => {});
    }
    state.value = next;
  });
  const playing = computed(() => state.value.mode === "playing"), idle = computed(() => state.value.mode === "idle");
  return {
    state, document,
    /** The places of the text that are chosen. */
    chosen, playing, idle,
    song: computed(() => state.value.made?.song ?? null),
    busy: computed(() => state.value.mode === "rendering" || state.value.mode === "exporting"),
    canPlay: computed(() => idle.value && state.value.cannotPlay === null),
    errors: computed(() => state.value.diagnostics.filter((d) => d.severity === "error").length),
  };
});
