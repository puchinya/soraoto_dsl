<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Ratio, ZERO, noteLength, ratio } from "../../../engine/compiler/ratio.ts";
import type { Part } from "../core/alone.ts";
import { alone, materials, session } from "../core/page.ts";
import { beatsOf } from "../core/timing.ts";
import { FINE, type Peaks, fine, gainText } from "../edit/clips.ts";
import { type Row, addTake, assign, checkTake, clipsOfTake, crossText, dropTake, flattenTakes, flattened, freshTake, listOf, moveTake, renameTake, rowsIn, setCross, setRows, setTake, takesOf } from "../edit/takes.ts";
import { type Change, textOf } from "../edit/text.ts";
import { type Grid, barAt, linesIn, snapped, widthOf } from "../edit/ground.ts";
import { type Entry, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import FormField from "./FormField.vue";
import IconButton from "./IconButton.vue";
import LateStrip from "./LateStrip.vue";
import { useRecorder } from "../stores/recorder.ts";
import RollBox, { type Seen } from "./RollBox.vue";
import { keysText, said } from "./actions.ts";
import { isAudio, useAudio } from "./audioActions.ts";
import { type Block, HEAD, drawClip, fadesOf } from "./clipDrawing.ts";
import { type Hands, hands } from "./origin.ts";
import { look } from "./theme.ts";

/** Takes of the same bars under each other, and above them the comp: what is heard of which take. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), files = useLibrary(), open = computed(() => files.settings.details), audio = useAudio(), rec = useRecorder(), roll = ref<InstanceType<typeof RollBox>>(), heads = ref<HTMLElement>(), heard = ref<HTMLElement>(), area = ref<HTMLElement>();
const EDGE = 5, GRIDS = ["smart", "bar", "beat", "1/16", "tick"] as const, SMART = [[28, 1], [60, 1 / 2], [110, 1 / 4], [Infinity, 1 / 8]] as const, LEAST = ratio(1, 8), SILENT = "_";
const grid = ref<(typeof GRIDS)[number]>("smart"), zoom = ref(44), scale = ref(1), left = ref(150), swipe = ref(true), folded = ref(false), again = ref(false), sounding = ref(false), /** The take that is heard alone. */ solo = ref<string | null>(null);
const ground = computed(() => desk.ground), total = computed(() => ground.value.end), whole_ = computed(() => desk.linear.has(desk.channel)), origin = () => ground.value.origin;
/** The bar where the chosen part begins. */
const unit = computed(() => ground.value.bars[barAt(ground.value.bars, mark.value?.value ?? 0)] ?? { size: ratio(4), beat: ratio(1) });
const step = computed(() => { switch (grid.value) { case "smart": return fine(SMART.find(([most]) => zoom.value < most)![1]); case "bar": return unit.value.size; case "beat": return unit.value.beat; case "tick": return FINE; default: return noteLength(grid.value); } });
const where = desk.where, lines = computed((): Grid => (grid.value === "bar" || grid.value === "beat" ? grid.value : step.value)), text = (at: Ratio) => ground.value.text(at), placeOf = (s: string) => ground.value.place(s);

const all = computed(() => takesOf(desk.file, where()));
/** What the song has of these takes. It is missing while the text has a mistake. */
const comp = computed(() => { const p = origin(); return p && desk.song?.tracks.find((x) => x.name === desk.channel)?.comps.find((c) => whole_.value || (c.rows[0]?.at.compare(p.start) >= 0 && c.rows[0].at.compare(p.end) < 0)); });
interface Lane { name: string; blocks: Block[] }
const lanes = computed<Lane[]>(() => (all.value ? listOf(all.value).map((take) => {
  const sounds = comp.value?.takes.find((x) => x.name === take.name.text)?.clips ?? [];
  return { name: take.name.text, blocks: clipsOfTake(take).flatMap((clip, n) => { const at = placeOf(clip.at.text), own = sounds.find((c) => c.sources[0].from === clip.from), beats = own ? beatsOf(desk.song!, own) : 1; return at ? [{ n, clip, at, beats, row: 0, ...(at.compare(total.value) >= 0 && { late: true }), ...(own ? { sounds: own, ...fadesOf(desk.song!, own, beats) } : { rise: 0, fall: 0 }) }] : []; }) };
}) : []));
const written = computed<Row[]>(() => (all.value ? rowsIn(all.value, placeOf) : [{ at: ZERO, take: null }]));
/** A border on its way. */
const turned = shallowRef<Row[] | null>(null), rows = computed(() => turned.value ?? written.value);
const parts = computed(() => rows.value.map((r, i) => ({ take: r.take, from: r.at, to: rows.value[i + 1]?.at ?? total.value })));
/** The place that is chosen, so that an edit elsewhere does not choose another part. */
const mark = shallowRef<Ratio | null>(ZERO), indexAt = (at: Ratio) => Math.max(0, rows.value.findLastIndex((r) => r.at.compare(at) <= 0)), picked = computed(() => (mark.value ? indexAt(mark.value) : null)), part = computed(() => (picked.value === null ? null : parts.value[picked.value]));
const laneOf = (name: string | null) => lanes.value.find((l) => l.name === name), used = computed(() => new Set(rows.value.map((r) => r.take)));
/** The levels of the files in view. */
const levels = shallowReactive(new Map<string, Peaks>());
watch(lanes, (list) => { for (const b of list.flatMap((l) => l.blocks)) if (b.sounds && !levels.has(b.sounds.audio.sha256)) { const { sha256, frames } = b.sounds.audio; void materials.peaks({ sha256, frames }).then((p) => { if (p) levels.set(sha256, p); }, () => {}); } }, { immediate: true });

// The picture
const COMP = computed(() => Math.round(104 * scale.value)), LANE = computed(() => Math.round(78 * scale.value)), height = computed(() => COMP.value + (folded.value ? 0 : lanes.value.length * LANE.value));
/** What the pointer goes over, a take on its way, and the slider while it moves. */
const range = shallowRef<{ lane: number; from: Ratio; to: Ratio } | null>(null), ghost = shallowRef<{ lane: number; by: Ratio } | null>(null), turning = shallowRef<number | null>(null);
function paint(c: CanvasRenderingContext2D, s: Seen) {
  const l = look.value, z = zoom.value, far = Math.min(widthOf(ground.value) * z, s.x + s.width), hue = desk.color(desk.channel), song = desk.song, deep = height.value;
  // The names stay below the ruler when the rows go up.
  if (heads.value) heads.value.style.clipPath = `inset(${s.y}px 0 0 0)`;
  c.fillStyle = l.row; c.fillRect(s.x, 0, far - s.x, deep);
  for (const { at, kind, bar } of linesIn(ground.value, s.x / z, far / z, lines.value, z < 8 ? 1e6 : z < 28 ? 1 : 1 / 4)) { c.fillStyle = l[kind]; if (kind !== "bar" || bar.size.value * z > 4 || bar.name) c.fillRect(at * z, 0, bar.name && kind === "bar" ? 2 : 1, deep); }
  if (far > total.value.value * z) { c.fillStyle = l.shut; c.fillRect(Math.max(s.x, total.value.value * z), 0, far, deep); }
  if (!song) return;
  const inside = (from: number, to: number, y: number, h: number, draw: () => void) => { c.save(); c.beginPath(); c.roundRect(from + 0.5, y, Math.max(1, to - from - 1), h, 5); c.clip(); draw(); c.restore(); };
  const waves = (n: number, y: number, h: number, chosen: boolean) => { for (const b of lanes.value[n].blocks) { const at = ghost.value?.lane === n ? b.at.plus(ghost.value.by) : b.at; drawClip(c, s, { block: { ...b, at }, top: y, label: "", chosen, lane: true, ...(turning.value !== null && part.value?.take === lanes.value[n].name && { gain: { from: -Infinity, to: Infinity, db: turning.value } }) }, { song, zoom: z, height: h, hue, colors: l, peaks: b.sounds && levels.get(b.sounds.audio.sha256) }); } };
  const ring = (from: number, to: number, y: number, h: number) => { c.strokeStyle = l.high; c.lineWidth = 2; c.beginPath(); c.roundRect(from + 1, y, Math.max(1, to - from - 2), h, 5); c.stroke(); c.lineWidth = 1; };
  if (!folded.value) lanes.value.forEach((_, n) => { const y = COMP.value + n * LANE.value; c.fillStyle = l.edge; c.fillRect(s.x, y, far - s.x, 1); waves(n, y + 4, LANE.value - 8, false); });
  parts.value.forEach((p, i) => {
    const from = p.from.value * z, to = p.to.value * z, n = lanes.value.findIndex((x) => x.name === p.take), h = COMP.value - 8;
    if (to < s.x || from > far) return;
    inside(from, to, 4, h, () => {
      c.fillStyle = l.shut; c.fillRect(from, 4, to - from, h);
      if (n >= 0) { waves(n, 4 + HEAD, h - HEAD, true); c.fillStyle = hue; c.fillRect(from, 4, to - from, HEAD); }
      c.fillStyle = n >= 0 ? l.on : l.text; c.font = "600 12px system-ui, sans-serif"; c.fillText(p.take ?? t("takes.silent"), Math.max(from, s.x) + 7, 4 + HEAD / 2 + 0.5);
    });
    if (n >= 0 && !folded.value) inside(from, to, COMP.value + n * LANE.value + 4, LANE.value - 8, () => waves(n, COMP.value + n * LANE.value + 4, LANE.value - 8, true));
    if (i === picked.value) { ring(from, to, 4, h); if (n >= 0 && !folded.value) ring(from, to, COMP.value + n * LANE.value + 4, LANE.value - 8); }
  });
  c.globalAlpha = 0.55; c.fillStyle = l.high; for (const r of rows.value.slice(1)) c.fillRect(r.at.value * z - 0.5, 0, 1, deep); c.globalAlpha = 1;
  if (range.value) { const r = range.value, y = COMP.value + r.lane * LANE.value, w = (r.to.value - r.from.value) * z; c.fillStyle = l.high === "#fff" ? "#fff5" : "#0003"; c.fillRect(r.from.value * z, y + 2, w, LANE.value - 4); c.strokeStyle = l.high; c.strokeRect(r.from.value * z + 0.5, y + 2.5, Math.max(0, w - 1), LANE.value - 5); }
}
watch([lanes, parts, picked, range, ghost, turning, grid, zoom, scale, folded, left, look, levels], () => roll.value?.draw(), { flush: "post" });
/** Another zoom with the middle where it is. */
function wide(next: number) { const v = roll.value!.view(), middle = (v.x + v.width / 2) / zoom.value; zoom.value = Math.max(whole_.value ? 1 : 14, Math.min(400, next)); requestAnimationFrame(() => roll.value?.scrollLeft(middle * zoom.value - v.width / 2)); }
const high = (by: number) => { scale.value = Math.max(0.6, Math.min(2.5, scale.value * by)); };

// Edits
const change = (edit: (source: string) => Change[], words?: ReturnType<typeof said>) => desk.edit((s) => edit(s), words);
/** Takes over another comp and chooses the part at a place. */
async function put(next: readonly Row[], at: Ratio) { if (await change((s) => setRows(s, where(), next, text))) mark.value = at; }
const hearTake = (take: string | null, i = picked.value) => { const p = i === null ? null : parts.value[i]; if (!p) return; if (p.take === take) { mark.value = p.from; return; } void put(assign(written.value, take, p.from, i! + 1 < parts.value.length ? p.to : null), p.from); };
const whole = (take: string) => put([{ at: ZERO, take }], ZERO);
/** Another start for a part. It never passes its neighbours. */
function bordered(i: number, to: Ratio): Row[] { const r = written.value, low = r[i - 1].at.plus(LEAST), top = (r[i + 1]?.at ?? total.value).minus(LEAST), at = top.compare(low) < 0 ? r[i].at : to.compare(low) < 0 ? low : to.compare(top) > 0 ? top : to; return r.map((x, n) => (n === i ? { ...x, at } : x)); }
const border = (i: number, to: Ratio) => { if (i < 1) return; const next = bordered(i, to); void put(next, next[i].at); };
function startAt(value: string | null) { const at = value && placeOf(value); if (at && picked.value) border(picked.value, at); else session.say("error", "refused.word", { detail: value ?? "" }); }
const silence = () => hearTake(null);
const target = () => { const name = freshTake(lanes.value.map((l) => l.name)), last = lanes.value.at(-1)?.blocks[0]; return { ...where(), at: last ? text(last.at) : "1.1", edit: (s: string, line: string) => addTake(s, where(), freshTake(all.value ? listOf(all.value).map((x) => x.name.text) : []), line), words: said("takeAdded", { take: name }) }; };
const add = (at: MouseEvent | HTMLElement) => audio.offer(at, target());
function dropped(e: DragEvent) { const list = [...e.dataTransfer?.files ?? []].filter(isAudio); if (list.length) { e.preventDefault(); e.stopPropagation(); void audio.take(list, target()); } }
async function rename(name: string) {
  const got = await desk.ask({ title: t("takes.renameOf", { take: name }), ok: t("takes.renameDo"), fields: [{ name: "name", label: t("takes.name"), value: name }], check: ({ name: next }) => (next.trim() === name ? null : checkTake(next.trim(), lanes.value.map((l) => l.name)) ? t(`takes.${checkTake(next.trim(), lanes.value.map((l) => l.name))!}`) : null) }), next = got?.name.trim();
  if (next && next !== name) await change((s) => renameTake(s, where(), name, next));
}
const drop = (name: string) => change((s) => dropTake(s, where(), name, written.value, text), said("takeDropped", { take: name }));
async function flatten() {
  const p = origin(), c = comp.value, song = desk.song;
  if (p && c && song) await change((s) => flattenTakes(s, where(), flattened(song, p.start, c, (x) => textOf(s, x.sources[0]), text)), said("takesFlattened"));
}

// The information
const ofTake = computed(() => laneOf(part.value?.take ?? null)), gain = computed(() => { const set = new Set(ofTake.value?.blocks.map((b) => b.sounds?.gain ?? 0)); return set.size === 1 ? +[...set][0].toFixed(2) : null; }), shown = computed(() => turning.value ?? gain.value);
const names = computed(() => [...lanes.value.map((l) => ({ value: l.name, label: l.name })), { value: SILENT, label: t("takes.silent") }]);
async function turn(db: number, done: boolean) {
  const take = part.value?.take, v = Math.max(-60, Math.min(24, db));
  if (!take || !Number.isFinite(v)) return;
  if (!done) { turning.value = v; session.preview((s) => setTake(s, where(), take, "gain", gainText(v))); return; }
  if (v !== gain.value) await change((s) => setTake(s, where(), take, "gain", gainText(v))); else session.calm();
  turning.value = null;
}
const level = (value: string | null) => void turn(value === null ? 0 : parseFloat(value), true), slide = (e: Event, done: boolean) => void turn(Number((e.target as HTMLInputElement).value), done);
const cross = computed(() => (all.value ? crossText(desk.source, all.value) : "")), setCrossfade = (value: string | null) => change((s) => setCross(s, where(), value && /^[\d.]+$/.test(value) ? `${value}ms` : value));

// The sound of the comp or of one take alone
function sounds(take: string | null): Part | null {
  const p = origin(), c = comp.value, here = take === null ? part.value : null;
  if (!p || !c || (take !== null && !c.takes.some((x) => x.name === take))) return null;
  return { track: desk.channel, clips: new Set(), comp: take === null ? c : { ...c, rows: [{ at: p.start, take, source: c.rows[0].source }] }, from: p.start.plus(here?.from ?? ZERO), to: p.start.plus(here?.to ?? total.value), again: again.value };
}
/** Must be called from within a click or key press. */
function hear(take: string | null = null) {
  const made = store.state.made, p = sounds(take), same = alone.on && solo.value === take;
  if (alone.on) alone.stop();
  if (!same && made && p) { void alone.play(made, p); solo.value = take; }
}
let later: ReturnType<typeof setTimeout> | undefined;
const follow = () => { clearTimeout(later); if (alone.on) later = setTimeout(() => { const made = store.state.made, p = sounds(solo.value); if (made && p) void alone.change(made, p); else alone.stop("gone"); }, 90); };
watch([() => desk.song, again], follow);
function line(beat: number | null) {
  const p = origin(), i = heard.value;
  sounding.value = beat !== null;
  if (beat === null) solo.value = null;
  if (!i || !roll.value) return;
  const { x, height: view } = roll.value.view(), at = beat === null || !p ? -1 : (beat - p.from) * zoom.value;
  i.style.visibility = at < x ? "hidden" : "visible"; i.style.transform = `translateX(${left.value + at}px)`; i.style.height = `${Math.max(view, height.value)}px`;
}
const compSounds = computed(() => sounding.value && solo.value === null), hearing = computed(() => t(compSounds.value ? "audio.unhear" : part.value ? "takes.hearPart" : "takes.hearAll"));

// The pointer
const snap = (beats: number, free: boolean) => { const v = free ? fine(beats) : snapped(ground.value, beats, lines.value); return v.n < 0 ? ZERO : v.compare(total.value) > 0 ? total.value : v; };
const laneAt = (y: number) => (y < COMP.value || folded.value ? -1 : Math.floor((y - COMP.value) / LANE.value)), borderAt = (x: number) => rows.value.findIndex((r, i) => i > 0 && Math.abs(r.at.value * zoom.value - x) < EDGE), beatAt = (x: number) => fine(Math.max(0, Math.min(total.value.value - FINE.value, x / zoom.value)));
const within = (s: { x: number; y: number }) => s.y < height.value && s.x < total.value.value * zoom.value;
const shape = (e: PointerEvent) => { const s = roll.value!.spot(e); return s.area !== "rows" || !within(s) ? "" : borderAt(s.x) > 0 ? "ew-resize" : laneAt(s.y) < 0 ? "" : swipe.value ? "text" : "grab"; };
function down(e: PointerEvent) {
  const s = roll.value!.spot(e);
  if (e.button || s.area !== "rows") return;
  if (!within(s)) { mark.value = null; return; }
  const edge = borderAt(s.x), lane = laneAt(s.y), z = zoom.value, i = indexAt(beatAt(s.x));
  let last = s, moved = false, next: Row[] | null = null;
  const begin = (m: PointerEvent) => { last = roll.value!.spot(m); moved ||= Math.hypot(last.x - s.x, last.y - s.y) >= 4; return moved; }, free = (m: PointerEvent) => m.metaKey || m.ctrlKey;
  if (edge > 0) {
    mark.value = rows.value[edge].at;
    roll.value!.drag(e, (m) => { if (!begin(m)) return; next = bordered(edge, snap(last.x / z, free(m))); turned.value = next; mark.value = next[edge].at; }, async (_, done) => { if (done && next && next[edge].at.compare(written.value[edge].at)) await put(next, next[edge].at); else mark.value = written.value[edge]?.at ?? null; turned.value = null; });
  } else if (lane < 0) mark.value = parts.value[i].from;
  else if (swipe.value) {
    roll.value!.drag(e, (m) => { if (!begin(m)) return; const a = snap(s.x / z, free(m)), b = snap(last.x / z, free(m)); range.value = a.compare(b) === 0 ? null : a.compare(b) < 0 ? { lane, from: a, to: b } : { lane, from: b, to: a }; }, async (_, done) => {
      const r = range.value;
      if (done && r) await put(assign(written.value, lanes.value[lane].name, r.from, r.to.compare(total.value) < 0 ? r.to : null), r.from); else if (done && !moved) hearTake(lanes.value[lane].name, i);
      range.value = null;
    });
  } else {
    const list = lanes.value[lane].blocks, first = list.reduce((a, b) => (a.compare(b.at) < 0 ? a : b.at), list[0]?.at ?? ZERO), end = list.reduce((a, b) => (a.compare(b.at) > 0 ? a : b.at), ZERO);
    roll.value!.drag(e, (m) => {
      if (!begin(m) || !list.length) return;
      const to = snap(first.value + (last.x - s.x) / z, free(m)), low = ZERO.minus(first), most = total.value.minus(FINE).minus(end), top = most.n < 0 ? ZERO : most, by = to.minus(first);
      ghost.value = { lane, by: by.compare(low) < 0 ? low : by.compare(top) > 0 ? top : by };
    }, async (_, done) => { const g = ghost.value; if (done && g?.by.n) await change((x) => moveTake(x, where(), lanes.value[lane].name, list.map((b) => text(b.at.plus(g.by))))); else if (done && !moved) mark.value = parts.value[i].from; ghost.value = null; });
  }
}

// The keys and the menus
function clear() {
  if (roll.value?.cancel()) return true;
  if (alone.on) alone.stop(); else if (mark.value) mark.value = null; else return false;
  return true;
}
const mine: Hands = { play() {}, chosen: () => (part.value ? 1 : 0), copy() {}, cut() {}, paste: () => false, all() {}, twice() {}, erase: silence, clear, key(e) { if (e.key !== " " || !e.shiftKey) return false; hear(); return true; } };
function key(e: KeyboardEvent) {
  // The names of the takes are buttons in the same place.
  if (e.metaKey || e.ctrlKey || e.altKey || e.target !== e.currentTarget) return;
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], other = { ArrowUp: -1, ArrowDown: 1 }[e.key], i = picked.value;
  if (!by && !other) return;
  e.preventDefault(); e.stopPropagation();
  if (i === null) { mark.value = ZERO; return; }
  if (other) { const n = lanes.value.findIndex((l) => l.name === part.value!.take), many = lanes.value.length; if (many) hearTake(lanes.value[n < 0 ? (other > 0 ? 0 : many - 1) : (n + other + many) % many].name); }
  else if (e.shiftKey) border(i, parts.value[i].from.plus((grid.value === "tick" ? ratio(1, 16) : step.value).times(ratio(by!))));
  else { const next = parts.value[Math.max(0, Math.min(parts.value.length - 1, i + by!))]; mark.value = next.from; roll.value?.reveal(next.from.value * zoom.value, 0); }
}
// The strip above moves the sound of this take.
watch(() => part.value?.take ?? null, (take) => { desk.taken = take; }, { immediate: true });
onUnmounted(() => { desk.taken = null; });
const entries = (): (Entry | null)[] => [
  { label: t("takes.silence"), icon: "trash", keys: "Delete", off: !part.value?.take, run: silence }, ...(whole_.value ? [{ label: t("record.move"), off: !part.value?.take, run: () => { rec.strip = true; } }] : []), null,
  { label: t("takes.add"), icon: "add", run: () => add(area.value!) }, { label: t("takes.flatten"), icon: "join", off: !comp.value, run: () => void flatten() }, { label: t(folded.value ? "takes.open" : "takes.close"), icon: folded.value ? "open" : "fold", run: () => { folded.value = !folded.value; } },
];
const ofLane = (l: Lane): (Entry | null)[] => [
  { label: t("takes.whole"), icon: "swipe", run: () => void whole(l.name) }, { label: t("takes.rename"), icon: "pencil", run: () => void rename(l.name) }, null, { label: t("takes.drop"), icon: "trash", red: true, off: lanes.value.length < 2, run: () => void drop(l.name) },
];
function menu(e: MouseEvent) { const s = roll.value!.spot(e); if (s.area !== "rows" || !within(s)) return; mark.value = parts.value[indexAt(beatAt(s.x))].from; desk.openMenu(e, entries()); }
const state = computed(() => { const p = part.value; return p ? t("takes.stateOf", { take: p.take ? t("takes.take", { take: p.take }) : t("takes.silent"), from: text(p.from) }) : ""; });
watch(() => JSON.stringify(where()), () => { alone.stop("gone"); mark.value = ZERO; turned.value = null; settled(); });
/** The whole song begins at its place. A section has no use for its small sizes. */
function settled() { if (whole_.value) void nextTick(() => roll.value?.reveal(session.place * zoom.value, 0)); else zoom.value = Math.max(14, zoom.value); }
let unlisten = () => {}, sizes: ResizeObserver | undefined;
onMounted(() => { settled(); hands.now = mine; unlisten = alone.listen(line); sizes = new ResizeObserver(() => { left.value = (area.value?.clientWidth ?? 999) < 560 ? 104 : 150; }); sizes.observe(area.value!); });
onUnmounted(() => { clearTimeout(later); unlisten(); sizes?.disconnect(); alone.stop("gone"); if (hands.now === mine) hands.now = null; });
</script>

<template>
  <div class="tools audio-tools take-tools">
    <IconButton small :icon="compSounds ? 'stop' : 'play'" :label="hearing" :hint="keysText('Shift+Space')" :disabled="!comp" @click="hear()" /><IconButton small icon="loop" :label="t('audio.again')" :pressed="again" @click="again = !again" />
    <button type="button" class="key swipe" :aria-pressed="swipe" :aria-label="t('takes.swipe')" :title="t('takes.swipe')" @click="swipe = !swipe"><AppIcon name="swipe" /><span>{{ t("takes.swipe") }}</span></button>
    <label><span>{{ t("notes.grid") }} </span><select v-model="grid" :aria-label="t('notes.grid')"><option v-for="g in GRIDS" :key="g" :value="g">{{ g === "1/16" ? g : t(`audio.${g}`) }}</option></select></label>
    <button type="button" class="key" :aria-label="t('takes.add')" :title="t('takes.add')" @click="add($event.currentTarget as HTMLElement)"><span>{{ t("takes.add") }}</span><span class="short">{{ t("ask.add") }}</span></button>
    <span class="bar" /><IconButton small class="view" icon="less" :label="t('notes.narrow')" @click="wide(zoom / 1.3)" /><IconButton small class="view" icon="add" :label="t('notes.wide')" @click="wide(zoom * 1.3)" /><IconButton small class="view" icon="low" :label="t('audio.lower')" @click="high(1 / 1.25)" /><IconButton small class="view" icon="tall" :label="t('audio.higher')" @click="high(1.25)" />
    <span class="sp" /><span class="dim state" aria-live="polite">{{ state }}</span>
    <IconButton small icon="dots" :label="t('audio.does')" aria-haspopup="menu" @click="desk.openMenu($event.currentTarget as HTMLElement, entries())" />
  </div>
  <div class="roll-row below" @dragover.prevent @drop="dropped">
    <div ref="area" class="roll-side"><LateStrip />
      <RollBox ref="roll" :ground="ground" :zoom="zoom" :bands="[]" :height="height" :left="left" :paint="paint" :label="t('takes.roll')" still pens :shape="shape" @down="down" @turn="zoom = $event" @contextmenu.prevent="menu" @keydown="key">
        <i ref="heard" class="heard" style="visibility:hidden" />
        <div ref="heads" class="take-heads" :style="{ width: `${left - 1}px`, '--c': desk.color(desk.channel) }" @pointerdown.stop @contextmenu.stop.prevent>
          <div class="used" :style="{ height: `${COMP}px` }"><IconButton small :icon="folded ? 'open' : 'fold'" :label="t(folded ? 'takes.open' : 'takes.close')" :aria-expanded="!folded" @click="folded = !folded" /><b>{{ t("takes.comp") }}</b></div>
          <template v-if="!folded"><div v-for="l in lanes" :key="l.name" :class="{ used: used.has(l.name) }" :style="{ height: `${LANE}px` }" :data-take="l.name"><button type="button" class="name" :title="t('takes.whole')" @click="whole(l.name)">{{ l.name }}</button><IconButton small :icon="sounding && solo === l.name ? 'stop' : 'play'" :label="sounding && solo === l.name ? t('audio.unhear') : t('takes.hearTake', { take: l.name })" :disabled="!comp" @click="hear(l.name)" /><IconButton small icon="dots" :label="t('takes.menuOf', { take: l.name })" aria-haspopup="menu" @click="desk.openMenu($event.currentTarget as HTMLElement, ofLane(l))" /></div></template>
        </div>
      </RollBox>
    </div>
    <aside class="inspector" :class="{ folded: !open }" :aria-label="t('takes.details')">
      <header><b v-if="open">{{ t("takes.details") }}</b><IconButton small icon="inspector" :label="t('takes.details')" :aria-expanded="open" :pressed="open" @click="desk.setting({ details: !open })" /></header>
      <template v-if="open">
        <template v-if="part">
          <FormField :label="t('takes.takeOf')" :value="part.take ?? SILENT" :options="names" @change="hearTake($event === SILENT ? null : $event)" />
          <FormField :label="t('audio.at')" :value="text(part.from)" :off="!picked" hint="1.1" @change="startAt" />
        </template>
        <p v-else class="dim">{{ t("takes.pick") }}</p>
        <template v-if="ofTake">
          <FormField :label="t('takes.gain')" :value="shown === null ? '' : `${shown}db`" :hint="shown === null ? '—' : '0db'" @change="level" />
          <input type="range" min="-24" max="24" step="0.5" :value="shown ?? 0" :aria-label="t('takes.gain')" :aria-valuetext="`${shown ?? 0} dB`" :title="t('audio.gainHint')" @input="slide($event, false)" @change="slide($event, true)" @dblclick="turn(0, true)" />
        </template>
        <FormField :label="t('audio.cross')" :value="cross" hint="5ms" @change="setCrossfade" />
      </template>
    </aside>
  </div>
</template>
