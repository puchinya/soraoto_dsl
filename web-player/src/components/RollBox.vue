<script setup lang="ts">
import RecordWave from "./RecordWave.vue";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { session } from "../core/page.ts";
import { sectionAt } from "../core/timing.ts";
import { type Ground, snapped, widthOf } from "../edit/ground.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import type { Band } from "./blocks.ts";
import { listenPinch } from "./pinch.ts";
import { drawSong } from "./rulerDrawing.ts";
import { look } from "./theme.ts";

/** What is in view: `x` and `y` are the place of the contents at the corner between the names and the ruler. */
export interface Seen { x: number; y: number; width: number; height: number; /** Height of the ruler. */ top: number }
/** The bars of a section, or of a whole song, over rows. Only what is in view is drawn, on one canvas. */
const { bars = 0, size = 4, ground, zoom, height, left, paint, side, label, pens, grip, bands, shape, still } = defineProps<{ bars?: number; /** Quarter notes in a bar. */ size?: number; /** The bars, when they are not the plain ones of the open section. */ ground?: Ground; /** Pixels of a quarter note. */ zoom: number; /** Of all rows. */ height: number; /** Width of the names. */ left: number; paint(c: CanvasRenderingContext2D, seen: Seen): void; /** What stands left of the rows, from the corner under the ruler. */ side?(c: CanvasRenderingContext2D, seen: Seen): void; label: string; /** Shows the place of the song also while it does not play. */ still?: boolean; /** One finger draws, and two scroll. */ pens?: boolean; /** Where one finger takes hold of something although it scrolls elsewhere. */ grip?(at: { clientX: number; clientY: number }): boolean; /** Repeats and variables, under the ruler. */ bands: readonly Band[]; /** The pointer over the rows. */ shape?(e: PointerEvent): string }>();
const emit = defineEmits<{ down: [e: PointerEvent]; turn: [zoom: number]; band: [e: PointerEvent, band: Band]; /** Where the playing position is from the left edge, or null when it is not in view. */ place: [x: number | null] }>();
const BANDS = 34, LINE = 16, top = computed(() => BANDS + LINE * Math.max(0, ...bands.map((b) => b.row + 1))), desk = useDesk(), files = useLibrary(), store = useSession(), box = ref<HTMLElement>(), canvas = ref<HTMLCanvasElement>(), head = ref<HTMLElement>();
/** All beats, where they are in the song, and whether they are those of the whole song. */
const beats = computed(() => (ground ? widthOf(ground) : bars * size)), origin = () => (ground ? ground.origin : desk.played()), whole = computed(() => !!ground && desk.linear.has(desk.channel)), least = computed(() => (whole.value ? 1 : 14));
const width = computed(() => beats.value * zoom), range = ref<{ from: number; to: number } | null>(null);
let waiting = 0;
function draw() { if (!waiting) waiting = requestAnimationFrame(() => { waiting = 0; now(); }); }
function now() {
  const b = box.value, k = canvas.value;
  if (!b || !k || !b.clientWidth) return;
  const TOP = top.value, w = b.clientWidth, h = b.clientHeight, dpr = devicePixelRatio || 1;
  if (k.width !== Math.round(w * dpr) || k.height !== Math.round(h * dpr)) { k.width = Math.round(w * dpr); k.height = Math.round(h * dpr); k.style.width = `${w}px`; k.style.height = `${h}px`; }
  const c = k.getContext("2d")!, seen = { x: b.scrollLeft, y: b.scrollTop, width: w - left, height: h - TOP, top: TOP };
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.font = "11px system-ui, sans-serif";
  c.textBaseline = "middle";
  c.fillStyle = look.value.roll;
  c.fillRect(0, 0, w, h);
  c.save(); c.beginPath(); c.rect(left, TOP, w - left, h - TOP); c.clip(); c.translate(left - seen.x, TOP - seen.y);
  paint(c, seen);
  c.restore();
  if (side) { c.save(); c.beginPath(); c.rect(0, TOP, left, h - TOP); c.clip(); c.translate(0, TOP - seen.y); side(c, seen); c.restore(); }
  ruler(c, seen, w);
  again();
}
function ruler(c: CanvasRenderingContext2D, seen: Seen, w: number) {
  const TOP = seen.top, l = look.value;
  c.save(); c.beginPath(); c.rect(left, 0, w - left, TOP); c.clip(); c.translate(left - seen.x, 0);
  c.fillStyle = l.ruler; c.fillRect(seen.x, 0, w, TOP);
  const { loop } = store.state, p = origin(), r = range.value ?? (loop && p ? { from: loop.from - p.from, to: loop.to - p.from } : null);
  if (r) { c.fillStyle = "#ff6b4a55"; c.fillRect(r.from * zoom, 0, (r.to - r.from) * zoom, 17); c.fillStyle = "#ff6b4a"; c.fillRect(r.from * zoom, 15, (r.to - r.from) * zoom, 2); }
  const one = ground?.bars[0]?.size.value ?? size;
  if (whole.value) drawSong(c, ground!, { x: seen.x, width: w }, zoom, seen.top, l); else for (let i = Math.max(0, Math.floor(seen.x / (one * zoom))); i * one < beats.value - 1e-6 && i * one * zoom < seen.x + w; i++) { const x = i * one * zoom; c.fillStyle = l.line; c.fillRect(x, 0, 1, TOP); c.fillStyle = l.text; c.fillText(String(i + 1), x + 5, 9); }
  const song = desk.song;
  if (song && p) { c.font = "600 11px system-ui, sans-serif"; for (const h of song.chords) { const at = h.at.value - p.start.value; if (at < -1e-6 || at >= beats.value) continue; c.fillStyle = l.chord; c.save(); c.beginPath(); c.rect(at * zoom, 17, h.duration.value * zoom - 2, 17); c.clip(); c.fillText(h.symbol, at * zoom + 5, 26); c.restore(); } }
  c.font = "600 10.5px system-ui, sans-serif";
  for (const b of bands) {
    const x = b.from * zoom + 1, y = BANDS + b.row * LINE, wide = (b.to - b.from) * zoom - 2;
    if (x > seen.x + w || x + wide < seen.x) continue;
    c.fillStyle = b.name ? l.phrase : l.again; c.beginPath(); c.roundRect(x, y + 1, Math.max(3, wide), LINE - 3, 4); c.fill();
    // The name stays in view while its bars do.
    c.save(); c.clip(); c.fillStyle = l.band; c.fillText(b.label, Math.max(x, seen.x) + 6, y + LINE / 2); c.restore();
  }
  c.restore();
  c.fillStyle = l.ruler; c.fillRect(0, 0, left, TOP);
  c.fillStyle = l.edge; c.fillRect(0, TOP - 1, w, 1); c.fillRect(left - 1, 0, 1, box.value!.clientHeight);
}
/** Where the pointer is in the contents. `area` is where it began. */
function spot(e: { clientX: number; clientY: number }) { const b = box.value!, r = b.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return { x: x - left + b.scrollLeft, y: y - top.value + b.scrollTop, line: y, area: y < top.value ? "ruler" as const : x < left ? "names" as const : "rows" as const }; }
/** Calls back while the pointer moves, and once at the end. */
/** Ends a drag as if it had not been. */
let drop: (() => void) | null = null;
function drag(e: PointerEvent, move: (m: PointerEvent) => void, end: (m: PointerEvent, done: boolean) => void) {
  const b = box.value!;
  let last = e, turning = 0;
  try { b.setPointerCapture(e.pointerId); } catch { /* A made up event has no pointer. */ }
  // The rows go on when the pointer is at the edge.
  const turn = () => { const r = b.getBoundingClientRect(), dx = last.clientX > r.right - 14 ? 10 : last.clientX < r.left + left && b.scrollLeft > 0 ? -10 : 0, dy = last.clientY > r.bottom - 10 ? 6 : last.clientY < r.top + top.value && b.scrollTop > 0 ? -6 : 0; if (moved && (dx || dy)) { b.scrollBy(dx, dy); move(last); } turning = requestAnimationFrame(turn); };
  let moved = false;
  const go = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; last = m; moved = true; move(m); }, stop = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; drop = null; cancelAnimationFrame(turning); b.removeEventListener("pointermove", go); b.removeEventListener("pointerup", stop); b.removeEventListener("pointercancel", stop); end(m, m.type === "pointerup"); };
  b.addEventListener("pointermove", go); b.addEventListener("pointerup", stop); b.addEventListener("pointercancel", stop);
  drop = () => { const last = new PointerEvent("pointercancel", { pointerId: e.pointerId }); stop(last); };
  turning = requestAnimationFrame(turn);
}
/** The bar of the chord under the pointer, or null. */
function chordAt(e: PointerEvent) { const s = spot(e), p = whole.value ? null : desk.played(), at = p ? p.start.value + s.x / zoom : 0; return p && s.area === "ruler" && s.line >= 17 && s.line < BANDS && s.x >= 0 && desk.song!.chords.some((h) => h.at.value <= at && h.at.value + h.duration.value > at) ? Math.min(bars - 1, Math.floor(s.x / zoom / size)) : null; }
/** The band under the pointer. */
function bandAt(e: { clientX: number; clientY: number }) { const s = spot(e), row = Math.floor((s.line - BANDS) / LINE); return s.area === "ruler" && row >= 0 ? bands.find((b) => b.row === row && b.from * zoom <= s.x && b.to * zoom > s.x) : undefined; }
function over(e: PointerEvent) { if (!e.buttons) box.value!.style.cursor = chordAt(e) === null && !bandAt(e) ? shape?.(e) ?? "" : "pointer"; }
function down(e: PointerEvent) {
  const b = box.value!, r = b.getBoundingClientRect();
  if (e.clientX > r.left + b.clientWidth || e.clientY > r.top + b.clientHeight) return;
  b.focus({ preventScroll: true });
  const s = spot(e);
  if (s.area !== "ruler" || e.button) { emit("down", e); return; }
  if (s.line >= BANDS) { const band = bandAt(e); if (band) emit("band", e, band); return; }
  const p = origin();
  if (!p || s.x < 0) return;
  const beat = size / Math.max(1, Math.round(size)), most = ground ? ground.end.value : bars * size, snap = (x: number) => Math.max(0, Math.min(most, x)), before = (x: number) => snap(ground ? snapped(ground, x, "beat", "before").value : Math.floor(x / beat) * beat), after = (x: number) => snap(ground ? snapped(ground, x, "beat", "after").value : Math.ceil(x / beat) * beat), from = before(s.x / zoom), chord = chordAt(e);
  drag(e, (m) => { const to = spot(m).x / zoom; if (!range.value && Math.abs(to * zoom - s.x) < 5) return; const a = Math.min(from, before(to)), z = Math.max(after(from + 1e-3), after(to)); range.value = { from: snap(a), to: snap(z) }; draw(); }, (_, done) => {
    const next = range.value;
    range.value = null;
    if (done && next) void session.setLoop({ from: p.from + next.from, to: p.from + next.to }); else if (done && chord !== null) { desk.bar = chord; desk.show({ tab: "chords" }); } else if (done) void session.seek(p.from + from);
    draw();
  });
}
/** Brings a place into view. */
function reveal(x: number, y: number, middle = false) {
  const b = box.value;
  if (!b) return;
  const w = b.clientWidth - left, h = b.clientHeight - top.value;
  if (middle || x < b.scrollLeft || x > b.scrollLeft + w - 20) b.scrollLeft = Math.max(0, x - w / 4);
  if (middle || y < b.scrollTop + 8 || y > b.scrollTop + h - 16) b.scrollTop = Math.max(0, y - h / 2);
}
/** What stays where it is while the width changes: a quarter note, and how far it is from the names. */
let anchor: { beat: number; x: number } | null = null;
const under = (clientX: number) => { const x = clientX - box.value!.getBoundingClientRect().left - left; return { beat: (x + box.value!.scrollLeft) / zoom, x }; };
function turn(next: number, at: { beat: number; x: number }) {
  const to = Math.max(least.value, Math.min(400, next));
  if (to === zoom) { box.value!.scrollLeft = at.beat * zoom - at.x; return; }
  anchor = at; emit("turn", to);
}
watch(() => zoom, () => { if (anchor && box.value) box.value.scrollLeft = anchor.beat * zoom - anchor.x; anchor = null; }, { flush: "post" });
function wheel(e: WheelEvent) { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); turn(zoom * Math.exp(-e.deltaY / 240), under(e.clientX)); }
function pinch(at: { x: number; y: number }) {
  const from = zoom, { beat } = under(at.x);
  let y = at.y;
  return { move(scale: number, now: { x: number; y: number }) { turn(from * scale, { beat, x: under(now.x).x }); box.value!.scrollTop += y - now.y; y = now.y; } };
}
/** Keeps the browser from scrolling with this finger. */
function held(e: TouchEvent) { if (!pens && e.cancelable && e.touches.length === 1 && grip?.(e.touches[0])) e.preventDefault(); }
let stops: (() => void)[] = [], /** Puts the playing position where it is after a scroll. */ again = () => {};
onMounted(() => {
  const seen = new ResizeObserver(draw);
  seen.observe(box.value!);
  box.value!.addEventListener("touchstart", held, { passive: false });
  const place = (beat: number) => {
    const song = session.state.made?.song, i = song ? sectionAt(song, beat) : -1, b = box.value;
    if (!head.value || !b) return;
    const here = !!song && (whole.value || (i >= 0 && song.sections[i].name === desk.section)), x = here ? (whole.value ? beat : beat + song.start.value - song.sections[i].start.value) * zoom : 0, on = here && x >= b.scrollLeft - 1;
    if (here && session.state.mode === "playing" && files.settings.follow && (x < b.scrollLeft || x > b.scrollLeft + b.clientWidth - left - 24)) b.scrollLeft = Math.max(0, x - 16);
    head.value.style.visibility = on || (here && x >= b.scrollLeft - 1) ? "visible" : "hidden";
    head.value.style.transform = `translateX(${left + x}px)`;
    emit("place", here && x >= b.scrollLeft - 1 ? left + x - b.scrollLeft : null);
  };
  stops = [listenPinch(box.value!, pinch), () => seen.disconnect(), session.listenPlace(place)];
  again = () => { if (still) place(session.place); };
  place(session.place);
  draw();
});
onUnmounted(() => { cancelAnimationFrame(waiting); stops.forEach((f) => f()); });
watch(() => [bars, size, ground, zoom, height, desk.song, desk.section, desk.step, store.state.loop, bands, look.value], draw, { flush: "post" });
defineExpose({ draw, spot, drag, /** Ends a drag as if it had not been. */ cancel: () => { if (!drop) return false; drop(); return true; }, view: () => { const b = box.value; return { x: b?.scrollLeft ?? 0, width: (b?.clientWidth ?? 0) - left, height: (b?.clientHeight ?? 0) - top.value }; }, scrollLeft: (x: number) => { if (box.value) box.value.scrollLeft = x; }, bandAt, reveal, focus: () => box.value?.focus({ preventScroll: true }), top: () => box.value?.scrollTop ?? 0, scrollTo: (y: number) => { if (box.value) box.value.scrollTop = y; } });
</script>

<template>
  <div ref="box" class="roll" :class="{ pens }" tabindex="0" role="application" :aria-label="label" @scroll.passive="draw" @wheel="wheel" @pointerdown="down" @pointermove="over">
    <div class="roll-all" :style="{ width: `${left + width}px`, height: `${top + height}px` }"><canvas ref="canvas" /><i ref="head" class="roll-head" :class="{ still }" /><div v-if="$slots.default" class="roll-over" :style="{ top: `${top}px` }"><slot /><RecordWave v-if="whole" :track="desk.channel" :zoom="zoom" :height="Math.min(height, 60)" :left="left" /></div></div>
  </div>
</template>
