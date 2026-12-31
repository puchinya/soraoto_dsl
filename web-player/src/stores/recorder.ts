import { defineStore } from "pinia";
import { shallowRef } from "vue";
import { recorder } from "../core/page.ts";

/** What records, for the components. They change it only through `recorder`. */
export const useRecorder = defineStore("recorder", () => {
  const state = shallowRef(recorder.state), /** The strip that moves the sound of recordings was closed, or asked for. */ strip = shallowRef<boolean | null>(null);
  recorder.listen((next) => { if (next.last && next.last !== state.value.last) strip.value = true; state.value = next; });
  return { state, strip };
});
