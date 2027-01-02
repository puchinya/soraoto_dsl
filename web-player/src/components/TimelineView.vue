<script setup lang="ts">
import { listenPinch } from "./pinch.ts";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { barAt, snapped, songGround } from "../edit/ground.ts";
import { chain, partIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import ClipPicture from "./ClipPicture.vue";
import IconButton from "./IconButton.vue";
import LinearLane from "./LinearLane.vue";
import MuteSolo from "./MuteSolo.vue";
import { cell, useActions } from "./actions.ts";
import { isAudio, useAudio } from "./audioActions.ts";
import { drawSong } from "./rulerDrawing.ts";
import { look } from "./theme.ts";

/** The whole song from left to right as it plays, with a lane for each track. It stands where the table of the sections does. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), files = useLibrary(), actions = useActions(), audio = useAudio();
const RULER = 30, LEAST = 0.4, MOST = 120, box = ref<HTMLElement>(), ruler = ref<HTMLCanvasElement>(), line = ref<HTMLElement>(), knob = ref<HTMLElement>(), head = computed(() => (desk.upright ? 92 : 132)), /** The height of a lane. A finger needs larger buttons. */ lane = computed(() => (desk.finger ? 68 : 58));
/** What is in view. */
const x = ref(0), y = ref(0), width = ref(0), height = ref(0), zoom = ref(files.device.timeZoom || 12), fit = ref(files.device.timeZoom === 0);
const lanes = computed(() => desk.tracks), /** Clips after the end of the song are in view, too. */ ground = computed(() => { const song = desk.song, g = desk.songBars; return song && g && reach.value > g.end.value ? songGround(song, reach.value) : g; });
const reach = computed(() => { const g = desk.songBars; if (!g) return 0; let far = 0; for (const name of desk.linear) far = Math.max(far, desk.lastOf(name)); return far; });
const beats = computed(() => { const last = ground.value?.bars.at(-1); return last ? last.at.value + last.size.value : 0; });
const plays = computed(() => { const song = desk.song; return song ? song.sections.map((s, i) => ({ i, name: s.name, again: desk.plays.get(s.name)![0] !== i, from: s.start.minus(song.start).value, size: s.end.minus(s.start).value })) : []; }), shown = computed(() => plays.value.filter((p) => (p.from + p.size) * zoom.value > x.value - width.value && p.from * zoom.value < x.value + 2 * width.value));
/** A clip that the section has itself (true), or that comes with another section (false). */
const clips = computed(() => { const out = new Map<string, boolean>(); for (const s of desk.sections) { const [own, ...up] = chain(desk.file, s); for (const tr of desk.tracks) if (partIn(own, tr)) out.set(cell(s, tr), true); else if (up.some((u) => partIn(u, tr))) out.set(cell(s, tr), false); } return out; });
const near = (i: number) => (i + 1) * lane.value > y.value - lane.value && i * lane.value < y.value + height.value + lane.value;

// Zoom and place
const whole = () => (beats.value ? Math.max(LEAST, Math.min(MOST, width.value / beats.value)) : 12);
function keepAt(next: number, at = width.value / 2) { const beat = (x.value + at) / zoom.value; zoom.value = Math.max(LEAST, Math.min(MOST, next)); void nextTick(() => scroll(beat * zoom.value - at)); }
function wide(by: number) { fit.value = false; keepAt(zoom.value * by); void desk.device({ timeZoom: zoom.value }); }
function all() { fit.value = true; zoom.value = whole(); scroll(0); void desk.device({ timeZoom: 0 }); }
/** Where this view went by itself. Any other move is one of the user, and then it stays there until the next start. */
let own = -1, free = false;
function scroll(to: number) { const b = box.value; if (!b) return; b.scrollLeft = Math.max(0, to); own = b.scrollLeft; see(); }
function see() { const b = box.value; if (!b) return; x.value = b.scrollLeft; y.value = b.scrollTop; }
function moved() { const b = box.value!; if (Math.abs(b.scrollLeft - own) > 1.5) { free = true; own = -1; } see(); }
function wheel(e: WheelEvent) { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); fit.value = false; keepAt(zoom.value * Math.exp(-e.deltaY / 200), e.clientX - box.value!.getBoundingClientRect().left - head.value); void desk.device({ timeZoom: zoom.value }); }
/** Two fingers. The place under them stays there. */
function pinch(at: { x: number; y: number }) {
  const left = () => box.value!.getBoundingClientRect().left + head.value, from = zoom.value, beat = (x.value + at.x - left()) / from;
  let y = at.y;
  fit.value = false;
  return {
    move(scale: number, now: { x: number; y: number }) { zoom.value = Math.max(LEAST, Math.min(MOST, from * scale)); box.value!.scrollTop += y - now.y; y = now.y; void nextTick(() => { if (box.value) { scroll(beat * zoom.value - (now.x - left())); free = true; } }); },
    end() { void desk.device({ timeZoom: zoom.value }); },
  };
}
watch(() => store.state.mode, (mode) => { if (mode === "playing") free = false; });
watch([width, beats, head], () => { if (fit.value && width.value) zoom.value = whole(); });
function mark(beat = session.place) {
  const at = (held?.to ?? beat) * zoom.value, sharp = devicePixelRatio || 1, place = `translateX(${head.value + Math.round(at * sharp) / sharp}px)`;
  if (knob.value) knob.value.style.transform = place;
  if (line.value) { line.value.style.transform = place; /* It went under the names. */ line.value.style.visibility = at < x.value ? "hidden" : ""; }
  if (!held && store.state.mode === "playing" && files.settings.follow && !free && (at < x.value || at > x.value + width.value * 0.9)) scroll(at - width.value * 0.1);
}
/** The chosen track and the place of the song come into view. */
function show(place = true) {
  const b = box.value, i = lanes.value.indexOf(desk.channel), at = session.place * zoom.value;
  if (!b) return;
  if (place && (at < b.scrollLeft || at > b.scrollLeft + width.value * 0.9)) scroll(at - width.value * 0.3);
  const top = i * lane.value, low = top + lane.value - (b.clientHeight - RULER);
  if (i >= 0) { if (b.scrollTop > top) b.scrollTop = top; else if (b.scrollTop < low) b.scrollTop = low; }
  see();
}
watch(() => desk.channel, () => show(false), { flush: "post" });

// The ruler
function draw() {
  const c = ruler.value, g = ground.value, sharp = devicePixelRatio || 1;
  if (!c || !g || !width.value) return;
  c.width = Math.round(width.value * sharp); c.height = Math.round(RULER * sharp);
  const pen = c.getContext("2d")!, l = look.value, song = desk.song, loop = store.state.loop;
  pen.scale(sharp, sharp); pen.fillStyle = l.ruler; pen.fillRect(0, 0, width.value, RULER); pen.textBaseline = "middle"; pen.translate(-x.value, 0);
  if (loop && song) { pen.fillStyle = "#e9a23b"; pen.fillRect(loop.from * zoom.value, 0, (loop.to - loop.from) * zoom.value, 3); }
  pen.translate(0, 5); drawSong(pen, g, { x: x.value, width: width.value }, zoom.value, RULER, l);
}
watch([ruler, ground, x, width, zoom, look, () => store.state.loop], draw, { flush: "post" });
watch([zoom, x, head], () => mark(), { flush: "post" });
const beatAt = (e: MouseEvent) => (e.clientX - box.value!.getBoundingClientRect().left - head.value + box.value!.scrollLeft) / zoom.value;
/** The bar that was pressed begins there. */
function seek(e: MouseEvent) { const g = desk.songBars; if (!g) return; const b = g.bars[barAt(g.bars, Math.min(beatAt(e), g.end.value - 0.01))]; void session.seek(Math.max(0, b.at.value)); }
/** The knob of the line, held by a finger or the mouse. `to` is the beat where it would go, once it has moved. */
let held: { id: number; from: number; gap: number; to: number | null } | null = null;
function hold(e: PointerEvent) { if (e.button || held) return; knob.value!.setPointerCapture(e.pointerId); held = { id: e.pointerId, from: e.clientX, gap: beatAt(e) - session.place, to: null }; }
function drag(e: PointerEvent) {
  const g = desk.songBars, b = box.value;
  if (held?.id !== e.pointerId || !g || !b || (held.to === null && Math.abs(e.clientX - held.from) < 4)) return;
  const seen = Math.max(x.value / zoom.value, Math.min((x.value + width.value) / zoom.value, beatAt(e) - held.gap)), last = g.end.value - 0.01, at = Math.max(0, Math.min(last, seen));
  let to = snapped(g, at, "beat").value;
  if (to > last) to = snapped(g, last, "beat", "before").value;
  held.to = Math.max(0, to); mark();
}
function drop(e: PointerEvent) {
  const was = held;
  if (was?.id !== e.pointerId) return;
  held = null;
  if (e.type === "pointerup") { if (was.to === null) seek(e); else void session.seek(was.to).then(() => mark()); }
  mark(e.type === "pointerup" && was.to !== null ? was.to : undefined);
}

// What is chosen
const openAt = (e: MouseEvent) => plays.value.findLast((p) => p.from <= beatAt(e));
function open(i: number, track: string, e: MouseEvent) {
  const s = plays.value[i].name, key = cell(s, track);
  desk.step = i;
  if (clips.value.has(key)) { desk.clips = new Set(); desk.show({ section: s, channel: track, tab: desk.tab === "clip" || desk.tab === "automation" ? desk.tab : "notes" }); } else void actions.newClip(s, track, desk.laned.get(track), e.currentTarget as HTMLElement);
}
const opened = (i: number, track: string) => track === desk.channel && plays.value[i].name === desk.section && !["chords", "section"].includes(desk.tab);
function dropped(track: string, e: DragEvent) {
  const list = [...e.dataTransfer?.files ?? []].filter(isAudio), g = desk.songBars, at = Math.max(0, beatAt(e));
  if (!list.length || !g) return;
  e.preventDefault(); e.stopPropagation();
  if (desk.linear.has(track)) void audio.take(list, { section: null, track, at: g.text(g.bars[barAt(g.bars, Math.min(at, g.end.value - 0.01))].at) }); else { const p = openAt(e); if (p) void audio.take(list, { section: p.name, track }); }
}
/** The arrows go from clip to clip, and up and down to the one that is nearest. */
function keys(e: KeyboardEvent) {
  const el = e.target as HTMLElement, row = el.closest<HTMLElement>("[data-lane-of]");
  if (!row || e.altKey || e.metaKey || e.ctrlKey || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const side = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, name = row.dataset.laneOf!, inLane = (l: Element) => [...l.querySelectorAll<HTMLElement>("[data-at]")].sort((a, b) => Number(a.dataset.at) - Number(b.dataset.at)), at = el.dataset.at === undefined ? null : Number(el.dataset.at);
  e.preventDefault(); e.stopPropagation();
  let next: HTMLElement | null | undefined;
  if (side) { const all_ = inLane(row), i = all_.indexOf(el); next = at === null ? (side > 0 ? all_[0] : null) : i + side < 0 ? row.querySelector<HTMLElement>(".time-name") : all_[i + side]; } else {
    const to = box.value!.querySelector(`[data-lane-of="${CSS.escape(lanes.value[lanes.value.indexOf(name) + (e.key === "ArrowUp" ? -1 : 1)] ?? "")}"]`);
    if (to) next = at === null ? to.querySelector<HTMLElement>(".time-name") : inLane(to).reduce<HTMLElement | null>((a, b) => (!a || Math.abs(Number(b.dataset.at) - at) < Math.abs(Number(a.dataset.at) - at) ? b : a), null) ?? to.querySelector<HTMLElement>(".time-name");
  }
  if (!next) return;
  next.focus({ preventScroll: true });
  const b = box.value!, place = Number(next.dataset.at) * zoom.value, i = lanes.value.indexOf(next.closest<HTMLElement>("[data-lane-of]")!.dataset.laneOf!);
  if (next.dataset.at !== undefined && (place < b.scrollLeft || place > b.scrollLeft + width.value - 40)) b.scrollLeft = Math.max(0, place - 40);
  if (i * lane.value < b.scrollTop) b.scrollTop = i * lane.value; else if ((i + 1) * lane.value > b.scrollTop + b.clientHeight - RULER) b.scrollTop = (i + 1) * lane.value - b.clientHeight + RULER;
}

let stops: (() => void)[] = [];
onMounted(async () => {
  const b = box.value!, size = () => { width.value = Math.max(0, b.clientWidth - head.value); height.value = b.clientHeight; see(); }, seen = new ResizeObserver(size);
  size(); seen.observe(b);
  b.addEventListener("wheel", wheel, { passive: false });
  if (fit.value) zoom.value = whole();
  stops = [listenPinch(box.value!, pinch), () => seen.disconnect(), session.listenPlace(mark)];
  await nextTick(); show(); mark();
});
watch(head, () => { if (box.value) width.value = Math.max(0, box.value.clientWidth - head.value); });
onUnmounted(() => stops.forEach((f) => f()));
</script>

<template>
  <div ref="box" class="timeline" role="region" :aria-label="t('timeline.title')" :style="{ '--head': `${head}px`, '--wide': `${beats * zoom}px`, '--lane': `${lane}px` }" @scroll="moved" @keydown="keys"><div class="time-all">
    <div class="time-top"><div class="time-corner"><IconButton id="timeOut" small icon="less" :label="t('timeline.out')" @click="wide(1 / 1.5)" /><button id="timeAll" type="button" class="sm" :title="t('timeline.allHint')" :aria-pressed="fit" @click="all">{{ t("timeline.all") }}</button><IconButton id="timeIn" small icon="add" :label="t('timeline.in')" @click="wide(1.5)" /></div><canvas id="timeRuler" ref="ruler" :style="{ width: `${width}px`, height: `${RULER}px` }" :title="t('timeline.seek')" @click="seek" /><div ref="knob" class="time-knob" aria-hidden="true" @pointerdown="hold" @pointermove="drag" @pointerup="drop" @pointercancel="drop"><svg viewBox="0 0 14 17"><path d="M3.2 .7h7.6a2.5 2.5 0 0 1 2.5 2.5v6.3c0 .8-.3 1.4-.9 1.9L7 16.3 1.6 11.4C1 10.9 .7 10.3 .7 9.5V3.2A2.5 2.5 0 0 1 3.2 .7z" /></svg></div></div>
    <div v-for="(track, i) in lanes" :key="track" class="time-lane" role="group" :aria-label="track" :class="{ on: track === desk.channel }" :style="{ '--c': desk.color(track) }" :data-lane-of="track" @dragover.prevent @drop="dropped(track, $event)">
      <div class="time-head" @contextmenu.prevent="actions.channelMenu(track, $event)"><button type="button" class="time-name" :title="track" :aria-pressed="track === desk.channel" @click="desk.show({ channel: track })">{{ track }}</button><MuteSolo :track="track" /></div>
      <div v-if="near(i)" class="time-body" @click.self="desk.show({ channel: track }, false)">
        <LinearLane v-if="desk.linear.has(track)" :track="track" :zoom="zoom" :x="x" :width="width" :height="lane" live @open="desk.show({ channel: track, tab: 'notes' })" />
        <template v-else><button v-for="p in shown" :key="p.i" type="button" class="clip" :class="{ none: !clips.has(cell(p.name, track)), again: p.again && clips.has(cell(p.name, track)), from: clips.get(cell(p.name, track)) === false, on: opened(p.i, track) }" :style="{ left: `${p.from * zoom}px`, width: `${Math.max(3, p.size * zoom - 2)}px` }" :aria-label="`${t(clips.has(cell(p.name, track)) ? 'clip.open' : 'clip.add', { section: p.name, track })}${p.again ? ` (${t('timeline.again')})` : ''}`" :title="`${p.name}${p.again ? ` (${t('timeline.again')})` : ''}`" :data-clip="cell(p.name, track)" :data-at="p.from" @click="open(p.i, track, $event)" @contextmenu.prevent="actions.clipMenu(p.name, track, $event)"><ClipPicture v-if="clips.has(cell(p.name, track))" :section="p.name" :track="track" :time="p.i" /><AppIcon v-if="p.again && clips.has(cell(p.name, track)) && p.size * zoom > 34" name="loop" class="again-mark" /></button></template>
      </div>
    </div>
    <button id="addLane" type="button" class="add-lane" :aria-label="t('track.add')" :title="t('track.add')" :disabled="!store.document" @click="actions.newTrack()"><AppIcon name="add" /></button>
    <div ref="line" class="time-line" />
  </div></div>
</template>
