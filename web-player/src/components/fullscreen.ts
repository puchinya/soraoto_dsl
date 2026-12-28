// The whole screen, without the bars of the browser. A page can only ask: not every device has it.
import { ref } from "vue";
import { session } from "../core/page.ts";

const touch = matchMedia("(pointer:coarse)");
export const full = ref(false), canFull = ref(false);
const look = () => { full.value = !!document.fullscreenElement; canFull.value = !!document.fullscreenEnabled && touch.matches; };
look(); touch.addEventListener("change", look); document.addEventListener("fullscreenchange", look);

export async function toggleFull() {
  if (document.fullscreenElement) return document.exitFullscreen();
  try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); } catch (e) { session.say("error", "status.noFull", { message: e instanceof Error ? e.message : String(e) }); }
}
