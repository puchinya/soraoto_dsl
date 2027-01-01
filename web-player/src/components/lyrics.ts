// What the strip and the screen of the words share: the lines, where the song is in them, and the colors that fill.
import { type Ref, computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { session } from "../core/page.ts";
import { type Row, rowAt, rowsOf, sungOf, waited, waits } from "../core/lyrics.ts";
import { useDesk } from "../stores/desk.ts";

/** `box` holds lines with `data-line` and waiting dots with `data-wait`. They fill many times a second, so this writes to the page itself. */
export function useLyrics(box: Ref<HTMLElement | undefined>, moved?: (beat: number) => void) {
  const desk = useDesk(), /** Colors and names tell the singers apart. */ many = computed(() => desk.singers.length > 1 && desk.singer === null);
  const rows = computed<readonly Row[]>(() => (desk.song ? rowsOf(desk.song, many.value ? null : desk.singer ?? desk.singers[0] ?? null) : []));
  const at = ref(-1), rest = ref(true);
  function fill(beat: number) {
    const pieces = rows.value[at.value]?.voices.flatMap((v) => v.pieces) ?? [];
    box.value?.querySelectorAll<HTMLElement>(`[data-line="${at.value}"] .piece`).forEach((e, n) => { if (pieces[n]) e.style.setProperty("--p", String(sungOf(pieces[n], beat))); });
    for (const dots of box.value?.querySelectorAll<HTMLElement>("[data-wait]") ?? []) { const i = Number(dots.dataset.wait), passed = rows.value[i] ? waited(rows.value, i, beat) : 0; [...dots.children].forEach((e, n) => (e as HTMLElement).style.setProperty("--p", String(Math.min(1, Math.max(0, passed - n))))); }
  }
  function look(beat = session.place) {
    const next = rowAt(rows.value, beat), still = waits(rows.value, next, beat);
    if (next !== at.value || still !== rest.value) { at.value = next; rest.value = still; void nextTick(() => fill(session.place)); } else fill(beat);
    moved?.(beat);
  }
  watch(rows, () => { at.value = -2; look(); });
  let silence = () => {};
  onMounted(() => { look(); silence = session.listenPlace(look); });
  onUnmounted(() => silence());
  const go = (i: number) => void session.seek(rows.value[i].from);
  return { rows, at, rest, many, go, fill: () => void nextTick(() => fill(session.place)) };
}
