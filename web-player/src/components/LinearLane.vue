<script setup lang="ts">
import { computed, onUnmounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Ratio, ZERO, ratio } from "../../../engine/compiler/ratio.ts";
import { materials, session } from "../core/page.ts";
import { beatsOf, heardOf as heardIn } from "../core/timing.ts";
import { clipsOf, moveClips } from "../edit/audio.ts";
import { type Peaks, fine } from "../edit/clips.ts";
import { type Grid, snapped } from "../edit/ground.ts";
import { useDesk } from "../stores/desk.ts";
import { type Block, drawClip, fadesOf, inRows, startOf } from "./clipDrawing.ts";
import RecordWave from "./RecordWave.vue";
import { look } from "./theme.ts";

/** The audio that a track has itself, over the bars of the whole song. `x` and `width` are the part in view. In a `live` one the clips can be chosen and moved. */
const { track, zoom, x = 0, width, height, live = false } = defineProps<{ track: string; zoom: number; x?: number; width: number; height: number; live?: boolean }>();
const emit = defineEmits<{ open: [] }>(), { t } = useI18n(), desk = useDesk(), canvas = ref<HTMLCanvasElement>(), place = computed(() => ({ section: null, track }));
/** Quarter notes that a clip goes along, by the zoom that they are for. */
const GRID = [[7, "bar"], [28, "beat"], [60, ratio(1, 2)], [110, ratio(1, 4)], [Infinity, ratio(1, 8)]] as const, grid = computed((): Grid => GRID.find(([most]) => zoom < most)![1]);
/** What is heard of the takes stands for them. It is edited in the editor. */
const taken = computed(() => { const c = desk.song?.tracks.find((q) => q.name === track)?.comps[0]; return c && desk.song ? heardIn(desk.song, c).map((h, n): Block => ({ n, clip: { file: { value: h.clip.path } } as Block["clip"], at: fine(h.from), beats: h.to - h.from, row: 0, sounds: h.clip, rise: 0, fall: 0, skip: h.from - startOf(desk.song!, h.clip) })) : null; });
const clips = computed(() => { const g = desk.songBars, song = desk.song; if (!g || !song) return []; const sounds = song.tracks.find((q) => q.name === track)?.clips ?? []; return clipsOf(desk.file, place.value).flatMap((clip, n): Block[] => { const at = g.place(clip.at.text), own = sounds.find((c) => c.sources[0].from === clip.from), beats = own ? beatsOf(song, own) : 1; return at ? [{ n, clip, at, beats, row: 0, ...(at.compare(g.end) >= 0 && { late: true }), ...(own ? { sounds: own, ...fadesOf(song, own, beats) } : { rise: 0, fall: 0 }) }] : []; }); });
const by = shallowRef<Ratio>(ZERO), /** Only in the chosen track, so that another one lets go of the clip. */ picks = computed(() => (desk.channel === track && desk.picks.track === track && desk.picks.section === null ? desk.picks.list : []));
const blocks = computed(() => (taken.value ?? clips.value).map((b) => (!taken.value && by.value.n && picks.value.includes(b.n) ? { ...b, at: b.at.plus(by.value) } : b))), rows = computed(() => inRows(blocks.value)), each = computed(() => height / Math.max(1, ...[...rows.value.values()].map((r) => r + 1)));
const nameOf = (b: Block) => b.clip.file.value.replace(/^audio\//, ""), labelOf = (b: Block) => `${nameOf(b)}  ${desk.songBars!.text(b.at)}${b.late ? `  ${t("audio.late")}` : ""}`;
const levels = shallowReactive(new Map<string, Peaks>());
watch(blocks, (all) => { for (const b of all) if (b.sounds && !levels.has(b.sounds.audio.sha256)) { const { sha256, frames } = b.sounds.audio; void materials.peaks({ sha256, frames }).then((p) => { if (p) levels.set(sha256, p); }, () => {}); } }, { immediate: true });
function draw() {
  const c = canvas.value, song = desk.song, sharp = devicePixelRatio || 1;
  if (!c || !song) return;
  c.width = Math.round(width * sharp); c.height = Math.round(height * sharp);
  const pen = c.getContext("2d")!, h = each.value;
  pen.scale(sharp, sharp); pen.translate(-x, 0); pen.textBaseline = "middle";
  for (const b of blocks.value) drawClip(pen, { x, y: 0, width, height, top: 0 }, { block: b, top: rows.value.get(b)! * h, label: live && h > 34 ? nameOf(b) : "", chosen: live && picks.value.includes(b.n), lane: !live || h <= 34, marked: true }, { song, zoom, height: h, hue: desk.color(track), colors: look.value, peaks: b.sounds && levels.get(b.sounds.audio.sha256) });
}
watch([blocks, picks, levels, look, canvas, () => [zoom, x, width, height]], draw, { flush: "post" });
/** The clips in view, and a little beside them for the keyboard. */
const seen = computed(() => (live ? blocks.value.filter((b) => (b.at.value + b.beats) * zoom > x - width && b.at.value * zoom < x + 2 * width) : []));

const text = (at: Ratio) => desk.songBars!.text(at);
async function move(step: Ratio) {
  const g = desk.songBars, all = clips.value.filter((b) => picks.value.includes(b.n));
  if (!g || !step.n || !all.length) return;
  // What is after the end already goes no further.
  if (!all.every((b) => { const to = b.at.plus(step); return to.n >= 0 && (to.compare(g.end) < 0 || to.compare(b.at) <= 0); })) { session.say("error", "refused.outside"); return; }
  await desk.edit((s) => moveClips(s, place.value, new Map(all.map((b) => [b.n, text(b.at.plus(step))]))));
}
function choose(b: Block, many = false) {
  const now = picks.value;
  desk.clips = new Set();
  desk.show({ channel: track, tab: "notes" }, false);
  desk.picks = { section: null, track, list: taken.value ? [] : many ? (now.includes(b.n) ? now.filter((n) => n !== b.n) : [...now, b.n]) : now.includes(b.n) ? now : [b.n] };
}
let stop = () => {};
function tap(b: Block, e: PointerEvent, el: HTMLElement) {
  stop();
  const end = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; stop(); if (m.type === "pointerup" && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 10) { choose(b); emit("open"); } };
  stop = () => { el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); stop = () => {}; };
  el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
function grab(b: Block, e: PointerEvent) {
  if (e.button) return;
  const many = e.shiftKey, from = e.clientX, at = b.at, el = e.currentTarget as HTMLElement;
  // A finger scrolls over a clip that is not chosen. Only a tap chooses it.
  if (e.pointerType === "touch" && !picks.value.includes(b.n)) { tap(b, e, el); return; }
  if (!many || e.pointerType !== "mouse") choose(b); else { choose(b, true); return; }
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const step = (m: PointerEvent) => {
    if (taken.value || (!moved && Math.abs(m.clientX - from) < 5)) return;
    moved = true;
    const all = clips.value.filter((c) => picks.value.includes(c.n)), first = all.reduce((a, c) => (c.at.compare(a) < 0 ? c.at : a), at), to = m.metaKey || m.ctrlKey ? fine(at.value + (m.clientX - from) / zoom) : snapped(desk.songBars!, at.value + (m.clientX - from) / zoom, grid.value), next = to.minus(at);
    by.value = next.plus(first).n < 0 ? ZERO.minus(first) : next;
  };
  const end = (m: PointerEvent) => { stop(); const go = by.value; if (m.type === "pointerup" && moved) void move(go).finally(() => { by.value = ZERO; }); else { by.value = ZERO; if (m.type === "pointerup") emit("open"); } };
  stop = () => { el.removeEventListener("pointermove", step); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); stop = () => {}; };
  el.addEventListener("pointermove", step); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
}
onUnmounted(() => stop());
/** Alt and an arrow move the clip. The arrows alone go from clip to clip, which the timeline does. */
function key(b: Block, e: KeyboardEvent) {
  const way = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!way || !e.altKey || taken.value) return;
  e.preventDefault(); e.stopPropagation();
  if (!picks.value.includes(b.n)) choose(b);
  const next = snapped(desk.songBars!, b.at.value + way * 1e-4, grid.value, way < 0 ? "before" : "after");
  void move(next.minus(b.at));
}
</script>

<template>
  <canvas ref="canvas" class="song-waves" :style="{ left: `${x}px`, width: `${width}px`, height: `${height}px` }" aria-hidden="true" />
  <RecordWave :track="track" :zoom="zoom" :height="height" />
  <button v-for="b in seen" :key="b.n" type="button" class="time-clip" :style="{ left: `${b.at.value * zoom}px`, width: `${Math.max(8, b.beats * zoom)}px`, top: `${rows.get(b)! * each}px`, height: `${each}px` }" :aria-label="t('linear.clip', { track, clip: labelOf(b) })" :title="labelOf(b)" :aria-pressed="picks.includes(b.n)" :data-lane="track" :data-at="b.at.value" :data-n="b.n" @pointerdown="grab(b, $event)" @click="$event.detail || (choose(b, $event.shiftKey), $event.shiftKey || emit('open'))" @keydown="key(b, $event)" />
</template>
