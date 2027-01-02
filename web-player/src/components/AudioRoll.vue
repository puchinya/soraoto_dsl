<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowReactive, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { placeIn } from "../../../engine/compiler/plan.ts";
import { type Ratio, ZERO, noteLength, ratio } from "../../../engine/compiler/ratio.ts";
import type { Clip } from "../../../engine/compiler/song.ts";
import type { Part } from "../core/alone.ts";
import type { Onsets } from "../core/material/onsets.ts";
import { alone, materials, session } from "../core/page.ts";
import { beatAfter, beatsFor, beatsOf, takenIn } from "../core/timing.ts";
import { addClips, bodyOf, clipsOf, lengthText, moveClips, removeClips } from "../edit/audio.ts";
import { FINE, beatsBefore, type Peaks, type Piece, type Quiet, type Range, type Setting, clipText, crossing, cut, fine, gainText, joined, lasts, louder, moved, muted, numbersOf, peakIn, pinsIn, putPieces, repeated, soundsIn, timeText, turned, warpText, within } from "../edit/clips.ts";
import { foldClips, takesOf } from "../edit/takes.ts";
import { type Change, refuse, textOf } from "../edit/text.ts";
import { type Markers, SENSE, addMark, attacksIn, dropMark, marksOf, moveMark, slicesOf } from "../edit/transients.ts";
import { type Grid, barAt, linesIn, snapped, widthOf } from "../edit/ground.ts";
import { APART, type Knot, beatIn, eased, evened, heardOf, hitsIn, isEnd, knotsOf, pinned, pinsOf, placeOf, pulled, same, slid, unpinned, warped } from "../edit/warp.ts";
import { type Entry, useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import AudioInspector from "./AudioInspector.vue";
import IconButton from "./IconButton.vue";
import LateStrip from "./LateStrip.vue";
import { useRecorder } from "../stores/recorder.ts";
import RollBox, { type Seen } from "./RollBox.vue";
import SilenceBar from "./SilenceBar.vue";
import TransientBar from "./TransientBar.vue";
import WarpBar, { WARP_GRIDS } from "./WarpBar.vue";
import { APPLE, keysText, said } from "./actions.ts";
import { isAudio, useAudio } from "./audioActions.ts";
import { type Block, GAP, HANDLE, HEAD, drawClip, drawGone, drawMarks, drawScale, drawWarp, fadesOf, handlesOf, inRows, placedOf } from "./clipDrawing.ts";
import { type Hands, hands } from "./origin.ts";
import { look } from "./theme.ts";

/** The audio of a section over its bars, or that of a track over the bars of the song. Clips move, get cut, and change in a part of them. The files stay as they are. */
const { t } = useI18n(), desk = useDesk(), store = useSession(), audio = useAudio(), rec = useRecorder(), roll = ref<InstanceType<typeof RollBox>>(), heard = ref<HTMLElement>();
const LEFT = 46, EDGE = 9, /** Quarter notes of the smart grid, by the zoom that it is for. */ SMART = [[28, 1], [60, 1 / 2], [110, 1 / 4], [Infinity, 1 / 8]] as const, TOOLS = [["pointer", "arrow"], ["range", "range"], ["scissors", "scissors"], ["warp", "warp"]] as const, GRIDS = ["smart", "bar", "beat", "1/16", "tick"] as const;
type Tool = (typeof TOOLS)[number][0];
/** What an edit still has to know when it is chosen before its place. */
type Asked = "trim" | "close" | "split";
type Work = Asked | "erase" | "join" | "cross" | "here" | "normal" | "reverse" | "mute" | "silence" | "transients";
const grid = ref<(typeof GRIDS)[number]>("smart"), zoom = ref(44), tall = ref(156), tool = ref<Tool>("pointer"), asked = ref<Asked | null>(null), again = ref(false), sounding = ref(false);
const picks = computed({ get: () => { const p = desk.picks, w = desk.where(); return p.section === w.section && p.track === w.track ? p.list : []; }, set(list: readonly number[]) { desk.picks = { ...desk.where(), list }; } }), /** A part of one clip. */ range = shallowRef<(Range & { n: number }) | null>(null), quiet = shallowRef<Quiet | null>(null);
/** The split at transients that is prepared. `on` is the marker that is chosen, and `slice` what is between two of them. */
const split = shallowRef<{ n: number; /** The clip as it was when the split began. */ of: string; markers: Markers; on: Ratio | null; slice: Range | null } | null>(null);
/** What is chosen with the warp tool: a marker, or a place where a sound begins. `place` is in the part of the file that the clip plays. */
const pin = shallowRef<{ n: number; place: number; stopped?: boolean } | null>(null), warping = computed(() => tool.value === "warp"), warpSet = ref({ sense: SENSE, grid: "1/16", power: 100 }), evenSaid = ref("");
const ground = computed(() => desk.ground), total = computed(() => ground.value.end), whole_ = computed(() => desk.linear.has(desk.channel)), origin = () => ground.value.origin;
/** The bar with the chosen clip, or with the place of the song. */
const unit = computed(() => ground.value.bars[barAt(ground.value.bars, (chosen.value[0]?.at ?? head()).value)] ?? { bar: ratio(4), beat: ratio(1), size: ratio(4), at: ZERO });
const step = computed(() => { switch (grid.value) { case "smart": return fine(SMART.find(([most]) => zoom.value < most)![1]); case "bar": return unit.value.size; case "beat": return unit.value.beat; case "tick": return FINE; default: return noteLength(grid.value); } });
const where = desk.where, lines = computed((): Grid => (grid.value === "bar" || grid.value === "beat" ? grid.value : step.value));

const blocks = computed(() => {
  const out: Block[] = [], p = origin(), sounds = desk.song?.tracks.find((x) => x.name === desk.channel)?.clips ?? [];
  clipsOf(desk.file, where()).forEach((clip, n) => {
    const at = ground.value.place(clip.at.text), own = p && sounds.find((c) => c.sources[0].from === clip.from && c.start.compare(p.start) >= 0 && c.start.compare(p.end) < 0), beats = own ? beatsOf(desk.song!, own) : 1;
    if (at) out.push({ n, clip, at, beats, row: 0, ...(at.compare(total.value) >= 0 && { late: true }), ...(own ? { sounds: own, ...fadesOf(desk.song!, own, beats) } : { rise: 0, fall: 0 }) });
  });
  const rows = inRows(out);
  for (const b of out) b.row = rows.get(b)!;
  return out;
});
const chosen = computed(() => blocks.value.filter((b) => picks.value.includes(b.n))), one = computed(() => (chosen.value.length === 1 ? chosen.value[0] : undefined));
const nameOf = (b: Block) => b.clip.file.value.replace(/^audio\//, ""), text = (at: Ratio) => ground.value.text(at);
/** The levels of the files in view. */
const levels = shallowReactive(new Map<string, Peaks>()), peaksOf = (b: Block | undefined) => (b?.sounds ? levels.get(b.sounds.audio.sha256) : undefined);
watch(blocks, (all) => { for (const b of all) if (b.sounds && !levels.has(b.sounds.audio.sha256)) { const { sha256, frames } = b.sounds.audio; void materials.peaks({ sha256, frames }).then((p) => { if (p) levels.set(sha256, p); }, () => {}); } }, { immediate: true });

// The picture
/** What the pointer does with clips until it goes up: how they would be. */
const ghost = shallowRef<{ list: Block[]; copy: boolean } | null>(null), frame = shallowRef<{ x: number; y: number; x2: number; y2: number } | null>(null), /** While the slider moves. */ turning = shallowRef<number | null>(null);
const shown = computed(() => { const g = ghost.value, still = !g ? blocks.value : blocks.value.filter((b) => g.copy || !g.list.some((x) => x.n === b.n)), all = [...still, ...g?.list ?? []]; return { still, rows: inRows(all) }; });
const rows = computed(() => Math.max(1, ...[...shown.value.rows.values()].map((r) => r + 1)));
/** One row takes all the height there is. */
const rowHeight = (view = roll.value?.view().height ?? 0) => (rows.value === 1 ? Math.max(tall.value, view - 2 * GAP) : tall.value), topOf = (row: number, h = rowHeight()) => GAP + row * (h + GAP), rowOf = (b: Block) => shown.value.rows.get(b) ?? b.row;
const labelOf = (b: Block) => { const c = b.sounds; return [nameOf(b), text(b.at), ...(b.late ? [t("audio.late")] : []), ...(c?.mute ? [t("audio.mute")] : []), ...(c?.loop ? [t("audio.loop")] : []), ...(c?.reverse ? [t("audio.reverse")] : []), ...(c?.gain ? [`${c.gain > 0 ? "+" : ""}${+c.gain.toFixed(2)}dB`] : [])].join("  "); };
const kept = computed(() => { const p = one.value && placedOf(one.value), l = peaksOf(one.value); return quiet.value && p && l ? soundsIn(desk.song!, p, l, quiet.value) : []; });
/** Where sounds begin in the files that were asked for. It is null while a file is looked at. */
const onsets = shallowReactive(new Map<string, Onsets | null>()), splitting = computed(() => (split.value ? blocks.value.find((b) => b.n === split.value!.n) : undefined)), found = computed(() => { const p = splitting.value && placedOf(splitting.value), o = p && onsets.get(p.sounds.audio.sha256); return p && o ? attacksIn(desk.song!, p, o) : []; });
const marks = computed(() => { const p = splitting.value && placedOf(splitting.value); return split.value && p ? marksOf(desk.song!, p, split.value.markers, found.value) : []; });
function paint(c: CanvasRenderingContext2D, s: Seen) {
  const l = look.value, z = zoom.value, h = rowHeight(s.height), far = Math.min(widthOf(ground.value) * z, s.x + s.width), hue = desk.color(desk.channel), song = desk.song;
  c.fillStyle = l.row; c.fillRect(s.x, s.y, far - s.x, s.height);
  for (const { at, kind, bar } of linesIn(ground.value, s.x / z, far / z, lines.value, z < 8 ? 1e6 : z < 28 ? 1 : 1 / 4)) { c.fillStyle = l[kind]; if (kind !== "bar" || bar.size.value * z > 4 || bar.name) c.fillRect(at * z, s.y, bar.name && kind === "bar" ? 2 : 1, s.height); }
  if (far > total.value.value * z) { c.fillStyle = l.shut; c.fillRect(Math.max(s.x, total.value.value * z), s.y, far, s.height); }
  const draw = (b: Block, faint = 1) => {
    const on = picks.value.includes(b.n), r = range.value, v = on ? turning.value : null, all = v !== null && (!r || r.n !== b.n);
    if (!song) return;
    drawClip(c, s, { block: b, top: topOf(rowOf(b), h), label: labelOf(b), chosen: on || !!ghost.value?.list.includes(b), marked: split.value?.n === b.n || warping.value, faint, ...(v !== null && { gain: { from: all ? -Infinity : r!.from.value, to: all ? Infinity : r!.to.value, db: v } }) }, { song, zoom: z, height: h, hue, colors: l, peaks: peaksOf(b) });
  };
  shown.value.still.forEach((b) => draw(b));
  ghost.value?.list.forEach((b) => draw(b, ghost.value!.copy ? 0.85 : 1));
  if (warping.value && song) for (const b of [...shown.value.still, ...ghost.value?.list ?? []]) drawWarp(c, s, b, warpIn(b), topOf(rowOf(b), h), z, h, song);
  if (quiet.value && one.value) drawGone(c, one.value, kept.value, topOf(rowOf(one.value), h), z, h);
  const now = split.value, cutting = !ghost.value && splitting.value;
  if (now && cutting) drawGone(c, cutting, [now.markers.range], topOf(rowOf(cutting), h), z, h);
  const r = range.value ?? (now?.slice && { n: now.n, ...now.slice }), b = r && !ghost.value ? blocks.value.find((x) => x.n === r.n) : undefined;
  if (r && b) { const y = topOf(rowOf(b), h) + HEAD, w = (r.to.value - r.from.value) * z; c.fillStyle = l.high === "#fff" ? "#fff5" : "#0003"; c.fillRect(r.from.value * z, y, w, h - HEAD); c.strokeStyle = l.high; c.lineWidth = 1; c.strokeRect(r.from.value * z + 0.5, y + 0.5, Math.max(0, w - 1), h - HEAD - 1); }
  if (now && cutting) drawMarks(c, marks.value.map((at) => ({ at, own: now.markers.own.some((x) => !x.compare(at)), chosen: !!now.on && !now.on.compare(at) })), topOf(rowOf(cutting), h), z, h);
  if (frame.value) { const f = frame.value; c.fillStyle = l.veil; c.strokeStyle = l.high; c.fillRect(f.x, f.y, f.x2 - f.x, f.y2 - f.y); c.strokeRect(f.x + 0.5, f.y + 0.5, f.x2 - f.x, f.y2 - f.y); }
}
function side(c: CanvasRenderingContext2D, s: Seen) {
  const h = rowHeight(s.height), many = new Map<number, number>();
  for (const [b, row] of shown.value.rows) many.set(row, Math.max(many.get(row) ?? 1, b.sounds?.audio.channels ?? 1));
  drawScale(c, s, LEFT, [...many].map(([row, channels]) => ({ top: topOf(row, h), channels })), h, look.value);
}
watch([blocks, picks, range, kept, split, pin, warping, warpSet, onsets, marks, ghost, frame, turning, grid, zoom, tall, look, levels], () => roll.value?.draw(), { flush: "post" });
/** Another zoom with the middle where it is. */
function wide(next: number) { const v = roll.value!.view(), middle = (v.x + v.width / 2) / zoom.value; zoom.value = Math.max(whole_.value ? 1 : 14, Math.min(400, next)); requestAnimationFrame(() => roll.value?.scrollLeft(middle * zoom.value - v.width / 2)); }
const high = (by: number) => { tall.value = Math.max(70, Math.min(330, tall.value * by)); };

// Edits
const change = (edit: (source: string) => Change[], words?: ReturnType<typeof said>) => desk.edit((s) => edit(s), words), count = () => clipsOf(desk.file, where()).length;
const inside = (at: Ratio) => at.n >= 0 && at.compare(total.value) < 0, /** What is after the end already may stay there, but goes no further. */ fits = (at: Ratio, was: Ratio) => inside(at) || (at.n >= 0 && at.compare(was) <= 0);
function choose(next: readonly number[], part: typeof range.value = null) { picks.value = next; range.value = part; quiet.value = split.value = null; evenSaid.value = ""; if (pin.value && !next.includes(pin.value.n)) pin.value = null; if (next.length) desk.clips = new Set(); }
/** Where the song is, in these bars. New clips and cuts go there. */
const head = (): Ratio => { const p = origin(), at = p ? session.place - p.from : 0; return at > 0 && at < total.value.value ? fine(at) : ZERO; };
/** Puts pieces in place of clips and chooses some of them. */
async function put(jobs: ReadonlyMap<number, readonly Piece[]>, pick: (p: Piece) => boolean, more: { at: Ratio; text: string }[] = []) {
  const before = count(), at = new Map(blocks.value.map((b) => [b.n, b.at])), text_ = new Map([...jobs].map(([n, list]) => [n, list.map((p) => ({ at: at.get(n)!.compare(p.at) ? text(p.at) : null, settings: p.settings }))]));
  if (![...jobs].every(([n, list]) => list.every((p) => fits(p.at, at.get(n)!))) || !more.every((x) => inside(x.at))) { session.say("error", "refused.outside"); return null; }
  if (!await change((s) => putPieces(s, where(), text_, more.map((x) => `${text(x.at)} ${x.text}`)))) return null;
  const numbers = numbersOf(jobs, before), now = [...jobs].flatMap(([n, list]) => list.flatMap((p, i) => (pick(p) ? [numbers.get(n)![i]] : []))), last = [...numbers.values()].flat().length;
  choose([...now, ...more.map((_, i) => last + i)]);
  return numbers;
}
/** The settings of the chosen clips. */
const set = (list: readonly Block[], settings: (b: Block) => readonly Setting[] | null, at?: Ratio | string) => change((s) => putPieces(s, where(), new Map(list.flatMap((b) => { const own = settings(b); return own ? [[b.n, [{ at: at === undefined ? null : typeof at === "string" ? at : text(at), settings: own }]] as const] : []; }))));
const whole = (b: Block): Piece[] => { const p = placedOf(b); return p ? cut(desk.song!, p, []) : []; };
/** The clip with the range, and its pieces there and beside it. */
function parted() { const r = range.value, b = r && blocks.value.find((x) => x.n === r.n), p = b && placedOf(b); if (!r || !b || !p) return null; const all = cut(desk.song!, p, [r.from, r.to]); return { r, b, all, own: within(all, r) }; }
const moveBy = (by: Ratio) => { const all = chosen.value; return by.n && all.length && all.every((b) => fits(b.at.plus(by), b.at)) ? change((s) => moveClips(s, where(), new Map(all.map((b) => [b.n, text(b.at.plus(by))])))) : Promise.resolve(false); };
/** Adds clips, and chooses them. They come last in the text. */
async function add(list: readonly { at: Ratio; text: string }[]) {
  const before = count();
  if (await change((s) => (list.every((x) => inside(x.at)) ? addClips(s, where(), list.map((x) => ({ at: text(x.at), text: x.text }))) : refuse("outside")))) choose(list.map((_, i) => before + i));
}
const erase = async () => { if (range.value) { await work("erase"); return; } const all = picks.value; if (all.length && await change((s) => removeClips(s, where(), all), said("audioDropped", { n: all.length }))) choose([]); };
/** Another start for a clip. The rest of its audio stays where it is. */
function begin(b: Block, to: Ratio): { block: Block; settings: Setting[] } {
  const c = b.sounds!, song = desk.song!, spare = c.reverse ? c.audio.frames / c.audio.sampleRate - c.to : c.from;
  // The file has no more before its start.
  const first = b.at.value - beatsBefore(song, c, spare), low = Math.max(0, Math.ceil(first * 960 - 1e-6) / 960), most = b.at.value + b.beats - FINE.value;
  const at = to.value < low ? fine(low) : to.value > most ? fine(most) : to, by = at.minus(b.at), seconds = by.value < 0 ? -(c.sourceTempo ? (-by.value * 60) / c.sourceTempo.bpm : lasts(song, c, by.value, 0) / c.stretch) : takenIn(song, c, by.value), end = c.audio.frames / c.audio.sampleRate;
  const [from, till] = c.reverse ? [c.from, c.to - seconds] : [c.from + seconds, c.to], settings: Setting[] = [c.reverse ? ["source_end", till > end - 1e-6 ? null : timeText(till)] : ["source_start", from < 1e-6 ? null : timeText(from)]], beats = b.beats - by.value;
  if (c.length) settings.push(["length", lengthText(c.length.minus(by))]);
  if (c.warp) settings.push(["warp", warpText(pinsIn(song, c, seconds, c.to - c.from, by))]);
  const [rise, fall] = [Math.min(b.rise, beats), Math.min(b.fall, beats)];
  if (rise < b.rise) settings.push(["fade_in.duration", timeText(lasts(song, c, by.value, b.beats))]);
  if (fall < b.fall) settings.push(["fade_out.duration", timeText(lasts(song, c, by.value, b.beats))]);
  return { block: { ...b, at, beats, rise, fall, skip: by.value }, settings };
}
/** Another end for a clip. Nothing is written when it sounds to its end, and a loop goes round more often for a longer one. */
function finish(b: Block, to: Ratio): { block: Block; settings: Setting[] } {
  const c = b.sounds!, song = desk.song!, least = b.at.plus(FINE), end = to.compare(least) < 0 ? least : to.compare(total.value) > 0 && c.loop ? total.value : to, settings: Setting[] = [];
  let beats = end.minus(b.at).value, sounds = c;
  if (c.loop && c.loop.count !== Infinity) {
    const { from, to: till } = c.loop, once = c.to - c.from, taken = takenIn(song, c.warp ? { ...c, length: undefined, loop: { ...c.loop, count: 4096 } } : c, beats), times = Math.max(1, Math.ceil((taken - once) / (till - from) - 1e-6) + 1), full = beatsFor(song, c.warp ? { ...c, length: undefined, loop: { ...c.loop, count: times } } : c, once + (times - 1) * (till - from));
    settings.push(["loop.repeat", times > 1 ? String(times) : null], ["length", Math.abs(full - beats) < 1e-3 ? null : lengthText(end.minus(b.at))]);
    sounds = { ...c, loop: times > 1 ? { ...c.loop, count: times } : undefined };
  } else {
    const most = beatsOf(song, c, true), all = beats >= most - 1e-6;
    if (all) beats = most;
    settings.push(["length", all ? null : lengthText(end.minus(b.at))]);
  }
  const [rise, fall] = [Math.min(b.rise, beats), Math.min(b.fall, beats)];
  if (rise < b.rise) settings.push(["fade_in.duration", timeText(lasts(song, c, 0, beats))]);
  if (fall < b.fall) settings.push(["fade_out.duration", timeText(lasts(song, c, 0, beats))]);
  return { block: { ...b, beats, rise, fall, sounds }, settings };
}
/** Another length for a fade, in beats. The two never meet. */
function fade(b: Block, edge: "rise" | "fall", beats: number): { block: Block; settings: Setting[] } {
  const v = Math.max(0, Math.min(b.beats - (edge === "rise" ? b.fall : b.rise), beats)), c = b.sounds!, seconds = Math.floor((edge === "rise" ? lasts(desk.song!, c, 0, v) : lasts(desk.song!, c, b.beats - v, b.beats)) * 1000) / 1000;
  return { block: { ...b, [edge]: v }, settings: [[edge === "rise" ? "fade_in.duration" : "fade_out.duration", seconds ? timeText(seconds) : null]] };
}

// The edits of the menu
const placed = () => chosen.value.flatMap((b) => placedOf(b) ?? []), under = () => { const at = head(); return (chosen.value.length ? chosen.value : blocks.value).filter((b) => b.sounds && at.value > b.at.value + 1e-6 && at.value < b.at.value + b.beats - 1e-6); };
const join = computed(() => (desk.song && picks.value.length > 1 ? joined(desk.song, placed()) : null)), cross = computed(() => (desk.song && picks.value.length === 2 ? crossing(desk.song, placed()) : null));
function ask(what: Asked | null) { asked.value = what; quiet.value = split.value = null; tool.value = what === null ? "pointer" : what === "split" ? "scissors" : "range"; }
function use(next: Tool) { asked.value = split.value = quiet.value = pin.value = null; tool.value = next; if (next !== "range" && next !== "warp") range.value = null; if (next === "warp" && !picks.value.length && blocks.value.length === 1) choose([blocks.value[0].n]); }
/** How loud a piece may get without going over the top. */
const normal = (b: Block, p: Piece) => { const l = peaksOf(b), most = l ? peakIn(l, p.from, p.to) : 0; return most > 0 ? louder(p, Math.max(-24, Math.min(24, Math.floor(-200 * Math.log10(most)) / 10))) : p; };
async function each(turn: (b: Block, p: Piece) => Piece) {
  const now = parted();
  if (now) {
    const { r, b, all, own } = now, next = new Map(own.map((p) => [p, turn(b, p)])), made = new Set(next.values());
    if (await put(new Map([[b.n, all.map((p) => next.get(p) ?? p)]]), (p) => made.has(p)) && picks.value.length === 1) range.value = { n: picks.value[0], from: r.from, to: r.to };
    return;
  }
  const list = chosen.value.filter((b) => b.sounds), was = range.value;
  if (list.length && await put(new Map(list.map((b) => [b.n, whole(b).map((p) => turn(b, p))])), () => true)) range.value = was;
}
async function work(what: Work) {
  if (what === "transients") { prepare(); return; }
  split.value = null;
  if ((what === "trim" || what === "close" || what === "split") && !range.value) { ask(asked.value === what ? null : what); return; }
  const now = parted();
  switch (what) {
    case "silence": { const next = quiet.value ? null : { level: -24, least: 0.06, before: 0.01, after: 0.02 }; range.value = null; asked.value = null; quiet.value = next; return; }
    case "join": { const j = join.value; if (!j) return; const numbers = numbersOf(new Map(j.drop.map((n) => [n, []])), count()); if (await change((s) => putPieces(s, where(), new Map<number, { at: null; settings: Setting[] }[]>([[j.keep, [{ at: null, settings: j.settings }]], ...j.drop.map((n) => [n, []] as [number, []])])))) choose(numbers.get(j.keep)!); return; }
    case "cross": { const c = cross.value; if (c) await set(chosen.value, (b) => c.get(b.n) ?? null); return; }
    case "here": { const at = head(), list = under(); if (list.length) await put(new Map(list.map((b) => [b.n, cut(desk.song!, placedOf(b)!, [at])])), () => true); return; }
    case "normal": await each(normal); return;
    case "reverse": await each((b, p) => turned(p, b.sounds!)); return;
    case "mute": { const on = now ? now.own.some((p) => !p.mute) : chosen.value.some((b) => b.sounds && !b.sounds.mute); await each((_, p) => muted(p, on)); return; }
    case "trim": if (now) await put(new Map([[now.b.n, now.own]]), () => true); return;
    case "split": if (now) await put(new Map([[now.b.n, now.all]]), () => true); return;
    case "erase": case "close": {
      if (!now) return;
      const { r, b, all, own } = now, by = r.to.minus(r.from), left = all.filter((p) => !own.includes(p));
      await put(new Map([[b.n, left.map((p) => (what === "close" && p.at.compare(r.from) > 0 ? moved(p, p.at.minus(by)) : p))]]), () => false);
    }
  }
}
async function strip(apply: boolean) {
  const b = one.value, p = b && placedOf(b), keep = kept.value;
  if (apply && p && keep.length) { const all = cut(desk.song!, p, keep.flatMap((k) => [k.from, k.to])); await put(new Map([[p.n, all.filter((x) => keep.some((k) => within([x], k).length))]]), () => true); }
  quiet.value = null;
}

// The split at transients
const shapeOf = (b: Block) => `${b.at} ${b.beats}`, endOf = (b: Block) => fine(b.at.value + b.beats);
/** Shows where the clip, or the chosen part of it, would be split. */
function prepare() {
  const b = one.value, r = range.value, sha256 = b?.sounds?.audio.sha256;
  if (split.value || !b || !sha256) { split.value = null; return; }
  asked.value = quiet.value = range.value = null; tool.value = "pointer";
  split.value = { n: b.n, of: shapeOf(b), markers: { range: r ? { from: r.from, to: r.to } : { from: b.at, to: endOf(b) }, sense: SENSE, own: [], off: [] }, on: null, slice: null };
  look_(sha256);
}
/** Looks for the places in a file where sounds begin. */
function look_(sha256: string) {
  if (onsets.has(sha256)) return;
  onsets.set(sha256, null);
  const none = (e?: unknown) => { onsets.delete(sha256); if (split.value || warping.value) { split.value = null; session.say("error", "status.noOnsets", { message: e instanceof Error ? e.message : "" }); } };
  void materials.onsets({ sha256 }).then((o) => { if (o) onsets.set(sha256, o); else none(); }, none);
}
/** Other markers, with one of them chosen. */
const remark = (markers: Markers, on: Ratio | null = null) => { if (split.value) split.value = { ...split.value, markers, on, slice: null }; };
const unmark = (at: Ratio | null = split.value?.on ?? null) => { if (split.value && at) remark(dropMark(split.value.markers, at)); };
/** Puts a marker there, if there is room. */
function markAt(at: Ratio) { const now = split.value; if (!now) return; const next = addMark(now.markers, marks.value, at); if (next !== now.markers) remark(next, at); }
/** Whether a press there is for the markers. */
const onMarks = (h: Hit | null) => !!h && !!split.value && h.b.n === split.value.n && h.y > HEAD, markNear = (x: number) => marks.value.map((at) => ({ at, far: Math.abs(at.value * zoom.value - x) })).filter((m) => m.far < 8).sort((a, b) => a.far - b.far)[0]?.at;
function pressMarks(e: PointerEvent, s: Spot) {
  const now = split.value!, at = markNear(s.x);
  if (!at) {
    const x = s.x / zoom.value, slice = slicesOf(now.markers, marks.value).find((r) => x >= r.from.value && x < r.to.value) ?? null;
    split.value = { ...now, on: null, slice };
    // What sounds goes on with the slice.
    if (alone.on && slice) { const made = store.state.made, p = part(); if (made && p) void alone.play(made, p); }
    return;
  }
  const all = marks.value;
  split.value = { ...now, on: at, slice: null };
  drag(e, s, (p) => { const next = moveMark(now.markers, all, at, fine(at.value + (p.x - s.x) / zoom.value)); remark(next.markers, next.at); }, (done, was) => { if (!done && was && split.value) split.value = { ...now, on: at, slice: null }; });
}
async function splitUp(apply: boolean) {
  const b = splitting.value, p = b && placedOf(b), at = marks.value;
  if (apply && p && at.length) await put(new Map([[p.n, cut(desk.song!, p, at)]]), () => true);
  split.value = null; roll.value?.focus();
}
function keyMarks(e: KeyboardEvent): boolean {
  const now = split.value, by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!now || e.metaKey || e.ctrlKey || (!by && e.key !== "Enter")) return false;
  e.preventDefault(); e.stopPropagation();
  if (!by) { if (marks.value.length) void splitUp(true); return true; }
  // A press moves the marker about 5 ms.
  if (e.altKey) { if (now.on) { const next = moveMark(now.markers, marks.value, now.on, now.on.plus(ratio(by, 96))); remark(next.markers, next.at); } return true; }
  const from = now.on ?? (now.slice ? (by > 0 ? now.slice.from : now.slice.to) : null), next = by > 0 ? marks.value.find((x) => !from || x.compare(from) > 0) : marks.value.findLast((x) => !from || x.compare(from) < 0);
  if (next) { split.value = { ...now, on: next, slice: null }; roll.value?.reveal(next.value * zoom.value, topOf(splitting.value?.row ?? 0)); }
  return true;
}

// The warp tool
watch([warping, blocks], ([on, all]) => { if (on) for (const b of all) if (b.sounds) look_(b.sounds.audio.sha256); });
const hitsOf = (c: Clip) => { const o = onsets.get(c.audio.sha256); return o ? hitsIn(c, o, warpSet.value.sense) : []; };
/** The markers of a clip that can be moved. The one that holds its end is not shown. */
const marksIn = (c: Clip, knots = knotsOf(c)) => knots.filter((k) => !isEnd(desk.song!, c, knots, k));
const marked = (c: Clip, place: number) => knotsOf(c).some((k) => same(k.place, place));
function warpIn(b: Block) {
  const c = b.sounds, now = pin.value?.n === b.n && (!ghost.value || ghost.value.list.includes(b)) ? pin.value : null;
  if (!c) return { hits: [], marks: [], chosen: null, stopped: false };
  const marks = marksIn(c).map((k) => k.place);
  return { hits: hitsOf(c).map((h) => h.place).filter((p) => !marks.some((m) => Math.abs(m - p) < APART)), marks, chosen: now?.place ?? null, stopped: !!now?.stopped };
}
const pinBlock = computed(() => (pin.value ? blocks.value.find((b) => b.n === pin.value!.n) : undefined)), pinMarked = computed(() => { const c = pinBlock.value?.sounds; return !!c && marked(c, pin.value!.place); });
/** Writes other markers for a clip. */
const rewarp = (b: Block, knots: readonly Knot[]) => set([b], () => [["warp", warpText(pinsOf(b.sounds!, knots))]]);
/** Whether a press there is for the markers. */
const onWarp = (h: Hit | null) => !!h && warping.value && !!h.b.sounds && h.y > HEAD, lowHalf = (h: Hit) => h.y > HEAD + (rowHeight() - HEAD) / 2;
/** The nearest of some places to a point of the screen. `later` are the beats of the pass of a loop before it. */
function nearest(b: Block, places: readonly number[], x: number, most: number): { place: number; later: number } | null {
  const c = b.sounds!, song = desk.song!, knots = knotsOf(c), beat = x / zoom.value - b.at.value;
  const [first] = places.flatMap((place) => heardOf(song, c, place, b.beats).map((at) => ({ place, at, far: Math.abs(at - beat) * zoom.value }))).filter((p) => p.far < most).sort((p, q) => p.far - q.far);
  return first ? { place: first.place, later: first.at - beatIn(song, c, knots, first.place) } : null;
}
const markOf = (b: Block, x: number) => nearest(b, marksIn(b.sounds!).map((k) => k.place), x, 8), hitOf = (b: Block, x: number) => nearest(b, hitsOf(b.sounds!).map((h) => h.place), x, 9);
/** What of the file is under a point of the screen. */
function under_(b: Block, x: number) { const c = b.sounds!, song = desk.song!, beat = Math.max(0, Math.min(b.beats, x / zoom.value - b.at.value)), place = placeOf(c, placeIn(c, takenIn(song, c, beat))); return { place, later: beat - beatIn(song, c, knotsOf(c), place) }; }
/** When a marker was made by a press, the second press of a double click does not take it away. */
let made = 0;
function pressWarp(e: PointerEvent, s: Spot, h: Hit) {
  const { b } = h, c = b.sounds!, song = desk.song!, old = pin.value, before = knotsOf(c), z = zoom.value;
  choose([b.n], range.value?.n === b.n ? range.value : null);
  let at = markOf(b, s.x), base = before;
  if (!at) {
    // With this key a marker moves alone, so there is none to make.
    if (e.altKey) { pin.value = null; return; }
    at = hitOf(b, s.x) ?? under_(b, s.x);
    if (lowHalf(h)) { const all = hitsOf(c).map((x) => x.place), { place } = at; for (const x of [all.findLast((p) => p < place - APART), all.find((p) => p > place + APART)]) if (x !== undefined) base = pinned(song, c, base, x).knots; }
    const next = pinned(song, c, base, at.place);
    if (Number.isNaN(next.place)) { pin.value = null; return; }
    base = next.knots; at = { ...at, place: next.place }; made = e.timeStamp;
  }
  const { place, later } = at, from = base.find((k) => same(k.place, place))!.beat.value, show = (knots: readonly Knot[]) => { ghost.value = { list: [{ ...b, sounds: warped(c, knots) }], copy: false }; };
  let knots: readonly Knot[] = base;
  pin.value = { n: b.n, place };
  if (base !== before) show(base);
  drag(e, s, (p, how) => {
    const d = (p.x - s.x) / z;
    if (how.copy) { const next = slid(song, c, base, place, from + d); knots = next.knots; pin.value = { n: b.n, place: next.place }; }
    else { const next = pulled(song, c, base, place, fine(snap(b.at.value + later + from + d, how.free).value - b.at.value - later)); knots = next.knots; pin.value = { n: b.n, place, stopped: next.stopped }; }
    show(knots);
  }, async (done) => {
    if (!done) pin.value = old; else { if (pin.value) pin.value = { n: pin.value.n, place: pin.value.place }; if (warpText(pinsOf(c, knots)) !== warpText(pinsOf(c, before))) await rewarp(b, knots); }
    ghost.value = null;
  });
}
function unpin(at = pin.value) { const b = at && blocks.value.find((x) => x.n === at.n), c = b?.sounds; if (b && c && marked(c, at.place)) { void rewarp(b, unpinned(desk.song!, c, knotsOf(c), at.place)); pin.value = null; } }
function pinAt(b: Block, place: number) { const c = b.sounds!, next = pinned(desk.song!, c, knotsOf(c), place); if (Number.isNaN(next.place)) return; choose([b.n], range.value); pin.value = { n: b.n, place: next.place }; void rewarp(b, next.knots); }
function calm() { const b = pinBlock.value, c = b?.sounds; if (b && c && pinMarked.value) void rewarp(b, eased(desk.song!, c, knotsOf(c), pin.value!.place)); }
/** Hears the chosen place at another beat of its clip. */
function pull(to: (beat: number) => Ratio) {
  const b = pinBlock.value, c = b?.sounds, now = pin.value;
  if (!b || !c || !now) return;
  const song = desk.song!, { knots, place } = pinned(song, c, knotsOf(c), now.place);
  if (Number.isNaN(place)) return;
  const next = pulled(song, c, knots, place, to(beatIn(song, c, knots, place)));
  pin.value = { n: b.n, place, stopped: next.stopped }; void rewarp(b, next.knots);
}
const bentOnes = computed(() => chosen.value.filter((b) => b.sounds?.warp)), evenable = computed(() => chosen.value.filter((b) => b.sounds && hitsOf(b.sounds).length));
async function evenOut() {
  const { grid: g, power } = warpSet.value, r = range.value, jobs = new Map(evenable.value.map((b) => [b.n, evened(desk.song!, b.sounds!, b.at.minus(ground.value.bars[barAt(ground.value.bars, b.at.value)].at), knotsOf(b.sounds!), hitsOf(b.sounds!), { grid: WARP_GRIDS[g], power, ...(r?.n === b.n && { from: r.from.minus(b.at), to: r.to.minus(b.at) }) })]));
  if (!jobs.size) return;
  pin.value = null;
  await set(evenable.value, (b) => { const j = jobs.get(b.n); return j ? [["warp", warpText(pinsOf(b.sounds!, j.knots))]] : null; });
  const sum = (key: "count" | "left") => [...jobs.values()].reduce((n, j) => n + j[key], 0);
  evenSaid.value = [t("audio.evened", { n: sum("count") }), ...(sum("left") ? [t("audio.evenLeft", { n: sum("left") })] : [])].join(" ");
}
const flatten = () => { pin.value = null; evenSaid.value = ""; return set(bentOnes.value, () => [["warp", null]]); };
const warpNote = computed(() => { const n = chosen.value.reduce((n, b) => n + (b.sounds ? marksIn(b.sounds).length : 0), 0); return evenSaid.value || (!chosen.value.length ? t("audio.warpPick") : chosen.value.some((b) => b.sounds && onsets.get(b.sounds.audio.sha256) === null) ? t("audio.finding") : n ? t("audio.pins", { n }) : t("audio.noPins")); });
function keyWarp(e: KeyboardEvent): boolean {
  const b = one.value, c = b?.sounds, by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], now = pin.value;
  if (!warping.value || !b || !c || e.metaKey || e.ctrlKey || (!by && !(e.key === "Enter" && now))) return false;
  e.preventDefault(); e.stopPropagation();
  if (!by) { if (!pinMarked.value) pinAt(b, now!.place); return true; }
  // A press moves the sound about 5 ms.
  if (e.altKey) { pull((beat) => fine(beat + by / 96)); return true; }
  const { hits, marks } = warpIn(b), all = [...hits, ...marks].sort((x, y) => x - y), next = by > 0 ? all.find((p) => !now || (p > now.place && !same(p, now.place))) : all.findLast((p) => !now || (p < now.place && !same(p, now.place)));
  if (next !== undefined) { pin.value = { n: b.n, place: next }; roll.value?.reveal((b.at.value + beatIn(desk.song!, c, knotsOf(c), next)) * zoom.value, topOf(b.row)); }
  return true;
}
const pinAtText = computed(() => { const b = pinBlock.value, c = b?.sounds; return b && c && pinMarked.value ? text(b.at.plus(fine(beatIn(desk.song!, c, knotsOf(c), pin.value!.place)))) : null; });
function pinTo(value: string | null) { const at = value && /^\d+\.\d+(?:[+-]\d+\/\d+)?$/.test(value.trim()) ? ground.value.place(value.trim()) : undefined, b = pinBlock.value; if (at && b) pull(() => at.minus(b.at)); }
/** What the warp tool says about the chosen place. */
const warpSaid = computed(() => {
  const now = pin.value, b = ghost.value?.list.find((x) => x.n === now?.n) ?? pinBlock.value, c = b?.sounds, song = desk.song;
  if (!now || !b || !c || !song) return "";
  if (now.stopped) return t("audio.warpStop");
  const knots = knotsOf(c), beat = beatIn(song, c, knots, now.place), at = text(fine(b.at.value + beat));
  if (!knots.some((k) => same(k.place, now.place))) return t("audio.hitAt", { at });
  const ms = Math.round(1000 * lasts(song, c, beatIn(song, c, knots.filter((k) => !same(k.place, now.place)), now.place), beat));
  return `${t("audio.markAt", { at })}${ms ? `  ${ms > 0 ? "+" : "−"}${Math.abs(ms)}ms` : ""}`;
});
/** Other settings for the chosen clips. Another part of the file has other markers. */
const settle = (l: readonly Setting[]) => set(chosen.value, (b) => {
  const c = b.sounds, own = l.find(([path]) => path === "source_start" || path === "source_end"), m = own && (own[1] === null ? [] : /^([\d.]+)(ms|s)$/.exec(own[1]));
  if (!c?.warp || !own || !m) return l;
  const end = c.audio.frames / c.audio.sampleRate, to = own[1] === null ? null : Number(m[1]) / (m[2] === "ms" ? 1000 : 1), [from, till] = own[0] === "source_start" ? [to ?? 0, c.to] : [c.from, to ?? end];
  return [...l, ["warp", warpText(c.reverse ? pinsIn(desk.song!, c, c.to - till, c.to - from) : pinsIn(desk.song!, c, from - c.from, till - c.from))]];
});

// The information
const gain = computed(() => { const now = parted(), all = new Set(now ? now.own.map((p) => p.gain) : chosen.value.map((b) => b.sounds?.gain ?? 0)); return all.size === 1 ? +[...all][0].toFixed(2) : null; });
async function turn(db: number, done: boolean) {
  const v = Math.max(-60, Math.min(24, db)), r = range.value;
  if (!done) {
    turning.value = v;
    const now = parted(), at = new Map(blocks.value.map((b) => [b.n, b.at])), jobs = now ? new Map([[now.b.n, now.all.map((p) => ({ at: at.get(now.b.n)!.compare(p.at) ? text(p.at) : null, settings: now.own.includes(p) ? louder(p, v).settings : p.settings }))]]) : new Map(chosen.value.map((b) => [b.n, [{ at: null, settings: [["gain", gainText(v)] as Setting] }]]));
    session.preview((s) => putPieces(s, where(), jobs));
    return;
  }
  if (v !== gain.value) { if (r) await each((_, p) => louder(p, v)); else await set(chosen.value, () => [["gain", gainText(v)]]); } else session.calm();
  turning.value = null;
}
async function lengthen(value: string | null) {
  const b = one.value, m = value === null ? null : /^([\d.]+)s?$/.exec(value.trim()), c = b?.sounds;
  if (!b) return;
  if (m && c) { const beats = beatAfter(desk.song!, c.start.value - desk.song!.start.value, Number(m[1])) - (c.start.value - desk.song!.start.value); await set([b], () => finish(b, b.at.plus(fine(beats))).settings); } else await set([b], () => [["length", value]]);
}
/** Goes round some times with what a clip plays now. */
const loop = (value: string | null) => { const times = value === null ? 1 : value === "infinite" ? Infinity : Number(value); return set(chosen.value.filter((b) => b.sounds), (b) => whole(b).flatMap((p) => repeated(p, b.sounds!, times, times === Infinity ? total.value.minus(b.at) : undefined).settings)); };

// The sound of some clips alone
function part(): Part | null {
  const p = origin(), s = split.value, r = range.value ?? (s && { n: s.n, ...s.slice ?? s.markers.range }), now = r ? blocks.value.filter((b) => b.n === r.n) : chosen.value.length ? chosen.value : blocks.value, all = now.filter((b) => b.sounds);
  if (!p || !all.length) return null;
  const from = r?.from ?? all.map((b) => b.at).reduce((a, b) => (a.compare(b) < 0 ? a : b)), to = r?.to ?? fine(Math.max(...all.map((b) => b.at.value + b.beats)));
  return { track: desk.channel, clips: new Set(all.map((b) => b.sounds!)), from: p.start.plus(from), to: p.start.plus(to), again: again.value };
}
/** Must be called from within a click or key press. */
function hear() { const made = store.state.made, p = part(); if (alone.on) alone.stop(); else if (made && p) void alone.play(made, p); }
let later: ReturnType<typeof setTimeout> | undefined;
const follow = () => { clearTimeout(later); if (alone.on) later = setTimeout(() => { const made = store.state.made, p = part(); if (made && p) void alone.change(made, p); else alone.stop("gone"); }, 90); };
watch([() => desk.song, again], follow);
const hearing = computed(() => (sounding.value ? t("audio.unhear") : t("audio.hear"))), hint = computed(() => (sounding.value ? keysText("Shift+Space") : `${t(split.value?.slice ? "audio.hearSlice" : range.value ? "audio.hearRange" : picks.value.length ? "audio.hearClips" : "audio.hearAll")}, ${keysText("Shift+Space")}`));
function line(beat: number | null) {
  const p = origin(), i = heard.value;
  sounding.value = beat !== null;
  if (!i || !roll.value) return;
  const { x, height } = roll.value.view(), at = beat === null || !p ? -1 : (beat - p.from) * zoom.value;
  i.style.visibility = at < x ? "hidden" : "visible"; i.style.transform = `translateX(${LEFT + at}px)`; i.style.height = `${Math.max(height, rows.value * (tall.value + GAP) + GAP)}px`;
}

// The pointer
const snap = (beats: number, free: boolean) => (free ? fine(beats) : snapped(ground.value, beats, lines.value)), clamp = (v: Ratio, low: Ratio, top: Ratio) => (v.compare(low) < 0 ? low : v.compare(top) > 0 ? top : v);
type Spot = { x: number; y: number };
type Hit = { b: Block; edge: "start" | "end" | "rise" | "fall" | null; /** From the top of its row. */ y: number };
function hit({ x, y }: Spot): Hit | null {
  const h = rowHeight(), z = zoom.value;
  for (const b of [...blocks.value].reverse()) {
    const top = topOf(rowOf(b), h), from = b.at.value * z, w = Math.max(8, b.beats * z);
    if (x < from - 3 || x > from + w + 3 || y < top || y > top + h) continue;
    const at = y - top;
    if (!b.sounds) return { b, edge: null, y: at };
    if (picks.value.includes(b.n)) { const [rise, fall] = handlesOf(b, from, w, z); if (Math.hypot(x - rise, at - HEAD - HANDLE) < 11) return { b, edge: "rise", y: at }; if (Math.hypot(x - fall, at - HEAD - HANDLE) < 11) return { b, edge: "fall", y: at }; }
    const e = Math.min(EDGE, w / 4);
    // A loop has times of its own in the file, so only its end moves.
    return { b, edge: x < from + e && !b.sounds.loop ? "start" : x > from + w - e ? "end" : null, y: at };
  }
  return null;
}
/** Whether a press there chooses a part of the sound. */
const onWaves = ({ b, edge, y }: Hit) => !!b.sounds && (tool.value === "range" ? y > HEAD : tool.value === "pointer" && !edge && y > HEAD + (rowHeight() - HEAD) / 2), inRange = ({ b, y }: Hit, x: number) => { const r = range.value; return !!r && r.n === b.n && y > HEAD && x >= r.from.value * zoom.value && x <= r.to.value * zoom.value; };
const placeAt = (x: number) => snapped(ground.value, Math.max(0, Math.min(total.value.value - FINE.value, x / zoom.value)), lines.value, "before");
const shape = (e: PointerEvent) => { const s = roll.value!.spot(e), h = s.area === "rows" ? hit(s) : null; return !h ? "" : onMarks(h) ? (markNear(s.x) ? "ew-resize" : "pointer") : onWarp(h) ? (markOf(h.b, s.x) ? "ew-resize" : lowHalf(h) ? "cell" : "copy") : tool.value === "scissors" ? "crosshair" : inRange(h, s.x) ? "grab" : onWaves(h) ? "text" : h.edge ? "ew-resize" : "grab"; };
/** A drag that also hears the keys which change it. `move` is not called for a press alone. */
function drag(e: PointerEvent, s: Spot, move: (p: Spot, how: { free: boolean; copy: boolean }) => void, end: (done: boolean, moved: boolean) => void) {
  let last: Spot = s, moved = false;
  const now = (m: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }) => move(last, { free: m.metaKey || m.ctrlKey, copy: m.altKey }), key = (k: KeyboardEvent) => { if (moved && ["Alt", "Meta", "Control"].includes(k.key)) { k.preventDefault(); now(k); } };
  addEventListener("keydown", key); addEventListener("keyup", key);
  roll.value!.drag(e, (m) => { last = roll.value!.spot(m); if (!moved && Math.hypot(last.x - s.x, last.y - s.y) < 4) return; moved = true; now(m); }, (_, done) => { removeEventListener("keydown", key); removeEventListener("keyup", key); end(done, moved); });
}
/** One finger works with the tool. With the arrow it scrolls, unless a range is asked for. */
const pens = computed(() => tool.value !== "pointer" || !!asked.value);
/** What one finger moves with the arrow, too: the name, the ends and the fades of a chosen clip, the chosen range, and a marker. */
function grip(at: { clientX: number; clientY: number }) {
  const s = roll.value!.spot(at), h = s.area === "rows" ? hit(s) : null;
  return !!h && (onMarks(h) ? !!markNear(s.x) : inRange(h, s.x) || (picks.value.includes(h.b.n) && (!!h.edge || h.y <= HEAD)));
}
/** A finger that may still scroll does nothing until it goes up where it came down. */
function tap(e: PointerEvent, s: Spot) {
  const kinds = ["pointerup", "pointercancel"] as const, up = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    for (const k of kinds) removeEventListener(k, up);
    if (m.type !== "pointerup" || Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) >= 10) return;
    const h = hit(s);
    if (h && onMarks(h)) pressMarks(e, s); else if (h) choose([h.b.n]); else { choose([]); go(s.x); }
  };
  for (const k of kinds) addEventListener(k, up);
}
function down(e: PointerEvent) {
  const s = roll.value!.spot(e);
  if (e.button || s.area !== "rows") return;
  if (e.pointerType === "touch" && !pens.value && !grip(e)) { tap(e, s); return; }
  const h = hit(s), many = e.shiftKey, z = zoom.value;
  if (!h) { sweep(e, s, many); return; }
  const { b, edge } = h;
  if (onMarks(h) && !many) { pressMarks(e, s); return; }
  if (onWarp(h) && !many) { pressWarp(e, s, h); return; }
  if (tool.value === "scissors") { void scissors(b, snap(s.x / z, e.metaKey || e.ctrlKey)); return; }
  if (many) { choose(picks.value.includes(b.n) ? picks.value.filter((n) => n !== b.n) : [...picks.value, b.n]); return; }
  if (inRange(h, s.x)) { carry(e, s); return; }
  if (onWaves(h)) { mark(e, s, b); return; }
  const before = picks.value;
  if (!before.includes(b.n) || edge) choose([b.n]); else range.value = null;
  let job: { block: Block; settings: Setting[] } | null = null, by = ZERO, copy = false;
  drag(e, s, (p, how) => {
    const d = (p.x - s.x) / z;
    if (edge === "start" || edge === "end") { job = edge === "start" ? begin(b, snap(b.at.value + d, how.free)) : finish(b, snap(b.at.value + b.beats + d, how.free)); ghost.value = { list: [job.block], copy: false }; return; }
    if (edge) { job = fade(b, edge, edge === "rise" ? b.rise + d : b.fall - d); ghost.value = { list: [job.block], copy: false }; return; }
    const all = chosen.value, next = snap(b.at.value + d, how.free).minus(b.at), first = all.map((x) => x.at).reduce((x, y) => (x.compare(y) < 0 ? x : y)), last = all.map((x) => x.at).reduce((x, y) => (x.compare(y) > 0 ? x : y));
    const most = total.value.minus(FINE).minus(last);
    [by, copy] = [clamp(next, ZERO.minus(first), most.n < 0 ? ZERO : most), how.copy];
    ghost.value = { list: all.map((x) => ({ ...x, at: x.at.plus(by) })), copy };
  }, async (done, was) => {
    if (done && !was && !edge && before.length > 1) choose([b.n]);
    if (done && was && job) { if (job.block.at.compare(b.at) || job.block.beats !== b.beats || job.block.rise !== b.rise || job.block.fall !== b.fall) await set([b], () => job!.settings, job.block.at.compare(b.at) ? job.block.at : undefined); }
    else if (done && was && copy && by.n) await add(chosen.value.map((c) => ({ at: c.at.plus(by), text: bodyOf(desk.source, c.clip) })));
    else if (done && was) await moveBy(by);
    ghost.value = null;
  });
}
async function scissors(b: Block, at: Ratio) {
  const p = placedOf(b), all = p ? cut(desk.song!, p, [at]) : [];
  if (all.length > 1 && await put(new Map([[b.n, all]]), (x) => x.at.compare(at) >= 0) && asked.value) ask(null);
}
/** Chooses a part of the sound. */
function mark(e: PointerEvent, s: Spot, b: Block) {
  const z = zoom.value;
  choose([b.n]);
  drag(e, s, (p, { free }) => { const q = (x: number) => clamp(snap(x / z, free), b.at, endOf(b)), from = q(Math.min(s.x, p.x)), to = q(Math.max(s.x, p.x)); range.value = from.compare(to) < 0 ? { n: b.n, from, to } : null; }, (done) => { const what = asked.value; if (!done) range.value = null; else if (range.value && what) { ask(null); void work(what); } });
}
/** Carries the chosen part of a clip away, or a copy of it. */
function carry(e: PointerEvent, s: Spot) {
  const now = parted();
  if (!now) return;
  const { r, b, all, own } = now, z = zoom.value, wide = r.to.minus(r.from), pieceOf = (p: Piece): Block => ({ ...b, at: p.at, beats: p.beats, rise: p.fadeIn ? b.rise : 0, fall: p.fadeOut ? b.fall : 0, skip: p.at.minus(b.at).value });
  let to = r.from, copy = false;
  drag(e, s, (p, how) => {
    to = clamp(snap(r.from.value + (p.x - s.x) / z, how.free), ZERO, total.value.minus(FINE)); copy = how.copy;
    const list = own.map((x) => ({ ...pieceOf(x), at: x.at.minus(r.from).plus(to) }));
    ghost.value = { list: copy ? list : [...all.filter((x) => !own.includes(x)).map(pieceOf), ...list], copy };
  }, async (done, moved_) => {
    if (done && !moved_) range.value = null;
    if (done && moved_ && (copy || to.compare(r.from))) {
      const there = own.map((x) => moved(x, x.at.minus(r.from).plus(to))), set_ = new Set(there), text_ = textOf(desk.source, b.clip);
      const ok = copy ? await add(there.map((x) => ({ at: x.at, text: clipText(text_, "1.1", x.settings).slice(4) }))).then(() => picks.value.length === there.length) : await put(new Map([[b.n, all.map((x) => there[own.indexOf(x)] ?? x)]]), (x) => set_.has(x));
      if (ok && picks.value.length === 1 && there.length === 1) range.value = { n: picks.value[0], from: to, to: to.plus(wide) };
    }
    ghost.value = null;
  });
}
/** A frame around clips chooses them. A press alone puts the song there. */
function sweep(e: PointerEvent, s: Spot, many: boolean) {
  const before = many ? picks.value : [], z = zoom.value;
  if (!many) choose([]);
  drag(e, s, (p) => {
    const f = frame.value = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), x2: Math.max(s.x, p.x), y2: Math.max(s.y, p.y) }, h = rowHeight();
    picks.value = [...new Set([...before, ...blocks.value.filter((b) => (b.at.value + b.beats) * z > f.x && b.at.value * z < f.x2 && topOf(b.row, h) < f.y2 && topOf(b.row, h) + h > f.y).map((b) => b.n)])];
  }, (done, moved_) => { frame.value = null; if (!done) picks.value = before; else if (!moved_ && !many) go(s.x); });
}
/** The song goes on from there. */
function go(x: number) { const p = origin(); if (p && x < total.value.value * zoom.value) void session.seek(p.from + placeAt(x).value); }
const offer = (at: MouseEvent | HTMLElement, place: Ratio) => { const before = count(); audio.offer(at, { ...where(), at: text(place), placed: () => choose([before]) }); };
function twice(e: MouseEvent) { const s = roll.value!.spot(e), now = split.value, on = s.area === "rows" ? hit(s) : null; if (on && onWarp(on)) { const at = markOf(on.b, s.x); if (at && e.timeStamp - made > 600) unpin({ n: on.b.n, place: at.place }); return; } if (now && s.area === "rows" && onMarks(hit(s))) { const at = markNear(s.x), next = fine(s.x / zoom.value); if (at) unmark(at); else markAt(next); return; } if (s.area !== "rows" || tool.value === "scissors") return; if (hit(s)) void desk.setting({ details: true }); else if (s.x < total.value.value * zoom.value) offer(e, placeAt(s.x)); }
function dropped(e: DragEvent) {
  const list = [...e.dataTransfer?.files ?? []].filter(isAudio);
  if (list.length) { e.preventDefault(); e.stopPropagation(); void audio.take(list, { ...where(), at: text(placeAt(Math.max(0, roll.value!.spot(e).x))) }); }
}

// The keys and the menu
function copy() {
  const now = parted(), all = now ? now.own.map((p) => ({ at: p.at, text: clipText(textOf(desk.source, now.b.clip), "1.1", p.settings).slice(4) })) : chosen.value.map((b) => ({ at: b.at, text: bodyOf(desk.source, b.clip) }));
  if (!all.length) return;
  const first = all.map((b) => b.at).reduce((a, b) => (a.compare(b) < 0 ? a : b));
  board.value = all.map((b) => ({ at: b.at.minus(first), text: b.text })); session.say("ok", "said.audioCopied", { n: all.length });
}
function paste() { if (!board.value.length) return false; const at = head(); void add(board.value.map((k) => ({ at: at.plus(k.at), text: k.text }))); return true; }
/** Ends what is going on, one thing at a time. */
function clear() {
  if (roll.value?.cancel()) return true;
  if (asked.value) ask(null); else if (quiet.value) quiet.value = null; else if (split.value) split.value = null; else if (alone.on) alone.stop(); else if (pin.value) pin.value = null; else if (warping.value) use("pointer"); else if (range.value) range.value = null; else if (picks.value.length) picks.value = []; else return false;
  return true;
}
const mine: Hands = {
  play() {}, chosen: () => chosen.value.length, copy, cut() { copy(); void erase(); }, paste, all: () => choose(blocks.value.map((b) => b.n)), erase: () => { if (split.value) unmark(); else if (warping.value) unpin(); else void erase(); }, clear,
  /** After the bars that the chosen clips are in. */
  twice() { const all = chosen.value; if (!all.length) return; const { bars } = ground.value, first = bars[barAt(bars, Math.min(...all.map((b) => b.at.value)))], last = bars[barAt(bars, Math.min(total.value.value, Math.max(...all.map((b) => b.at.value + b.beats))) - 1e-4)], by = last.at.plus(last.size).minus(first.at); void add(all.map((b) => ({ at: b.at.plus(by), text: bodyOf(desk.source, b.clip) }))); },
  key(e) { if (e.key !== " " || !e.shiftKey) return false; hear(); return true; },
  mod(e) { const what = !e.ctrlKey || e.metaKey ? undefined : ({ t: "trim", m: "mute" } as const)[e.key.toLowerCase()]; if (!what) return false; void work(what); return true; },
};
function key(e: KeyboardEvent) {
  if (keyMarks(e) || keyWarp(e)) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key], other = { ArrowUp: -1, ArrowDown: 1 }[e.key], all = [...blocks.value].sort((a, b) => a.at.compare(b.at) || a.n - b.n);
  if (!by && !other && e.key !== "Enter") return;
  e.preventDefault(); e.stopPropagation();
  if (e.key === "Enter") { if (picks.value.length) void desk.setting({ details: true }); else offer(e.currentTarget as HTMLElement, head()); return; }
  if (other || !picks.value.length) {
    const now = all.findIndex((b) => picks.value.includes(b.n)), next = all[now < 0 ? ((other ?? by)! > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, now + other!))];
    if (next) { choose([next.n]); roll.value?.reveal(next.at.value * zoom.value, topOf(next.row)); }
    return;
  }
  // Freely, one press is a 64th note. A single step of it could not be seen.
  const one_ = (grid.value === "tick" ? ratio(1, 16) : step.value).times(ratio(by!)), b = one.value;
  if (!e.shiftKey) { range.value = null; void moveBy(one_); } else if (b?.sounds) void set([b], () => finish(b, snap(b.at.value + b.beats, true).plus(one_)).settings);
}
/** Makes a take of the chosen clips in each row. */
function gather() { const lists = new Map<number, number[]>(); for (const b of [...chosen.value].sort((a, z) => a.row - z.row)) lists.set(b.row, [...lists.get(b.row) ?? [], b.n]); return change((s) => foldClips(s, where(), [...lists.values()], text(ZERO)), said("takesMade", { n: lists.size })); }
/** What a marker can do. `add` is where another one would be. */
const warpMenu = (add: { b: Block; place: number } | null, label = t("audio.markHere")): Entry[] => [{ label, icon: "add", off: !add, run: () => { if (add) pinAt(add.b, add.place); } }, { label: t("audio.calm"), off: !pinMarked.value, run: calm }, { label: t("audio.markDrop"), icon: "trash", keys: "Delete", off: !pinMarked.value, run: () => unpin() }];
const under_At = () => { const at = head(), b = one.value; return b?.sounds && at.value > b.at.value && at.value < b.at.value + b.beats ? { b, place: under_(b, at.value * zoom.value).place } : null; };
/** All the edits, in the same order everywhere. What cannot be done now is gray. */
function entries(): (Entry | null)[] {
  // While a split is prepared, only its markers are edited.
  if (split.value) { const at = head(), on = split.value.on; return [{ label: t("audio.markHere"), icon: "add", off: addMark(split.value.markers, marks.value, at) === split.value.markers, run: () => markAt(at) }, { label: t("audio.markDrop"), icon: "trash", keys: "Delete", off: !on, run: () => unmark() }]; }
  if (warping.value) return [...warpMenu(under_At()), null, { label: t("audio.even"), off: !evenable.value.length, run: () => void evenOut() }, { label: t("audio.flat"), off: !bentOnes.value.length, run: () => void flatten() }];
  const held = !picks.value.length || !!takesOf(desk.file, where()), some = !!picks.value.length || !!range.value, loud = !!peaksOf(range.value ? blocks.value.find((b) => b.n === range.value!.n) : chosen.value[0]), on = (label: string, what: Work, off = false, keys?: string, icon?: Entry["icon"]): Entry => ({ label, off, ...(keys && { keys }), ...(icon && { icon }), run: () => void work(what) });
  return [
    { label: t("menu.cut"), keys: "Mod+X", off: !some, run: mine.cut }, { label: t("menu.copy"), keys: "Mod+C", off: !some, run: copy }, { label: t("menu.paste"), keys: "Mod+V", off: !board.value.length, run: () => void paste() }, { label: t("menu.duplicate"), icon: "copy", keys: "Mod+D", off: !picks.value.length || !!range.value, run: mine.twice }, { label: t("audio.drop"), icon: "trash", keys: "Delete", red: true, off: !some, run: () => void erase() }, null,
    on(t("audio.trim"), "trim", !blocks.value.length, APPLE ? "Ctrl+T" : undefined, "trim"), on(t("audio.split"), "split", !blocks.value.length, undefined, "split"), on(t("audio.here"), "here", !under().length), on(t("audio.transientsDo"), "transients", !loud || !one.value), { label: t("audio.warp"), icon: "warp", off: !blocks.value.length, run: () => use("warp") }, on(t("audio.join"), "join", !join.value, undefined, "join"), on(t("audio.close"), "close", !blocks.value.length), null,
    on(t("audio.cross"), "cross", !cross.value), on(t("audio.normal"), "normal", !some || !loud), on(t("audio.reverse"), "reverse", !some), on(t(chosen.value.length && chosen.value.every((b) => b.sounds?.mute) && !range.value ? "audio.unmute" : "audio.mute"), "mute", !some, "Ctrl+M"), on(t("audio.silenceDo"), "silence", !loud || !one.value), null,
    ...(whole_.value ? [{ label: t("record.move"), off: !one.value, run: () => { rec.strip = true; } }] : []),
    { label: t("takes.gather"), icon: "fold", off: held, run: () => void gather() },
  ];
}
function menu(e: MouseEvent) {
  const s = roll.value!.spot(e), h = s.area === "rows" ? hit(s) : null;
  if (!h) { if (s.area === "rows" && s.x < total.value.value * zoom.value) offer(e, placeAt(s.x)); return; }
  if (onMarks(h)) { const at = markNear(s.x), next = fine(s.x / zoom.value); desk.openMenu(e, [{ label: t("audio.markAdd"), icon: "add", off: !!at, run: () => markAt(next) }, { label: t("audio.markDrop"), icon: "trash", keys: "Delete", off: !at, run: () => unmark(at) }]); return; }
  if (onWarp(h)) {
    const at = markOf(h.b, s.x), { b } = h;
    choose([b.n], range.value?.n === b.n ? range.value : null); pin.value = at && { n: b.n, place: at.place };
    desk.openMenu(e, [...warpMenu(at ? null : { b, place: (hitOf(b, s.x) ?? under_(b, s.x)).place }, t("audio.markAdd")), null, ...entries().slice(-2)]); return;
  }
  if (!inRange(h, s.x)) { if (picks.value.includes(h.b.n)) range.value = null; else choose([h.b.n]); }
  desk.openMenu(e, entries());
}
const state = computed(() => { const now = split.value, cutting = splitting.value; if (now && cutting) return now.on ? t("audio.markAt", { at: text(now.on) }) : now.slice && desk.song ? t("audio.sliceOf", { n: slicesOf(now.markers, marks.value).findIndex((x) => !x.from.compare(now.slice!.from)) + 1, seconds: +lasts(desk.song, cutting.sounds!, now.slice.from.value - cutting.at.value, now.slice.to.value - cutting.at.value).toFixed(3) }) : ""; if (warping.value && warpSaid.value) return warpSaid.value; const r = range.value, song = desk.song, c = r && blocks.value.find((b) => b.n === r.n)?.sounds; return asked.value ? t(`audio.${asked.value}Ask`) : r && c && song ? t("audio.rangeOf", { from: text(r.from), seconds: +lasts(song, c, r.from.value - blocks.value.find((b) => b.n === r.n)!.at.value, r.to.value - blocks.value.find((b) => b.n === r.n)!.at.value).toFixed(3) }) : picks.value.length ? t("audio.many", { n: picks.value.length }) : ""; });
const spoken = computed(() => (one.value && !range.value && !asked.value ? t("audio.spoken", { name: nameOf(one.value), at: text(one.value.at) }) : ""));
// An edit elsewhere may take away what is chosen.
watch(blocks, (all) => { const r = range.value, b = r && all.find((x) => x.n === r.n); if (r && (!b || r.from.value < b.at.value - 1e-3 || r.to.value > b.at.value + b.beats + 1e-3)) range.value = null; if (quiet.value && !one.value) quiet.value = null; if (pin.value && !all.some((x) => x.n === pin.value!.n && x.sounds)) pin.value = null; const s = split.value, cutting = splitting.value; if (s && (!cutting?.sounds || shapeOf(cutting) !== s.of)) split.value = null; });
// A slice is gone with its markers.
watch(marks, (all) => { const s = split.value; if (!s) return; const on = s.on && all.some((x) => !x.compare(s.on!)) ? s.on : null, slice = s.slice && slicesOf(s.markers, all).some((x) => !x.from.compare(s.slice!.from) && !x.to.compare(s.slice!.to)) ? s.slice : null; if (on !== s.on || slice !== s.slice) split.value = { ...s, on, slice }; });
watch(() => JSON.stringify(where()), () => { alone.stop("gone"); choose(picks.value); asked.value = null; settled(); });
// Another part of this screen chose clips.
watch(picks, (now) => { const r = range.value; if (r && !now.includes(r.n)) range.value = null; if (split.value && !now.includes(split.value.n)) split.value = null; if (now.length === 1 && whole_.value) { const b = blocks.value.find((x) => x.n === now[0]), v = roll.value?.view(), at = (b?.at.value ?? 0) * zoom.value; if (b && v && (at + b.beats * zoom.value < v.x || at > v.x + v.width)) roll.value?.reveal(at, topOf(b.row)); } });
/** The whole song begins at its place. A section has no use for its small sizes. */
function settled() { if (whole_.value) void nextTick(() => roll.value?.reveal(session.place * zoom.value, 0)); else zoom.value = Math.max(14, zoom.value); }
let unlisten = () => {};
onMounted(() => { settled(); hands.now = mine; unlisten = alone.listen(line); });
onUnmounted(() => { clearTimeout(later); unlisten(); alone.stop("gone"); if (hands.now === mine) hands.now = null; });
</script>

<script lang="ts">
/** What was copied. It also goes into another section or track. */
const board = shallowRef<{ at: Ratio; text: string }[]>([]);
</script>

<template>
  <div class="tools audio-tools" :class="{ asking: asked }">
    <div class="seg" role="group" :aria-label="t('audio.tools')"><IconButton v-for="[k, icon] in TOOLS" :key="k" small :icon="icon" :label="t(`audio.${k}`)" :pressed="tool === k" @click="use(k)" /></div>
    <IconButton small :icon="sounding ? 'stop' : 'play'" :label="hearing" :hint="hint" :disabled="!blocks.length" @click="hear" /><IconButton small icon="loop" :label="t('audio.again')" :pressed="again" @click="again = !again" />
    <label><span>{{ t("notes.grid") }} </span><select v-model="grid" :aria-label="t('notes.grid')"><option v-for="g in GRIDS" :key="g" :value="g">{{ g === "1/16" ? g : t(`audio.${g}`) }}</option></select></label>
    <button type="button" class="key" @click="offer($event.currentTarget as HTMLElement, head())" :aria-label="t('audio.add')" :title="t('audio.add')"><span>{{ t("audio.add") }}</span><span class="short">{{ t("ask.add") }}</span></button>
    <span class="bar" /><IconButton small class="view" icon="less" :label="t('notes.narrow')" @click="wide(zoom / 1.3)" /><IconButton small class="view" icon="add" :label="t('notes.wide')" @click="wide(zoom * 1.3)" /><IconButton small class="view" icon="low" :label="t('audio.lower')" @click="high(1 / 1.25)" /><IconButton small class="view" icon="tall" :label="t('audio.higher')" @click="high(1.25)" />
    <span class="sp" /><span class="dim state" :class="{ ask: asked }" aria-live="polite">{{ state }}</span>
    <template v-if="blocks.length && !split && !warping"><IconButton small icon="trim" :label="t('audio.trim')" :hint="APPLE ? keysText('Ctrl+T') : undefined" :pressed="asked === 'trim'" @click="work('trim')" /><IconButton small icon="split" :label="t('audio.split')" :pressed="asked === 'split'" @click="work('split')" /></template>
    <IconButton v-if="join && !split && !warping" small icon="join" :label="t('audio.join')" @click="work('join')" />
    <IconButton v-if="picks.length && !range && !split && !warping" small icon="copy" :label="t('menu.duplicate')" :hint="keysText('Mod+D')" @click="mine.twice" /><IconButton v-if="picks.length && !split && !warping" small icon="trash" :label="t('audio.drop')" hint="Delete" @click="erase" />
    <IconButton small icon="dots" :label="t('audio.does')" aria-haspopup="menu" @click="desk.openMenu($event.currentTarget as HTMLElement, entries())" />
  </div>
  <div class="roll-row below" @dragover.prevent @drop="dropped">
    <div class="roll-side">
      <LateStrip />
      <RollBox ref="roll" :ground="ground" :zoom="zoom" :bands="[]" :height="rows * (tall + GAP) + GAP" :left="LEFT" :paint="paint" :side="side" :label="t('audio.roll')" still :pens="pens" :grip="grip" :shape="shape" @down="down" @dblclick="twice" @turn="zoom = $event" @contextmenu.prevent="menu" @keydown="key"><i ref="heard" class="heard" style="visibility:hidden" /></RollBox>
      <SilenceBar v-if="quiet && one" :quiet="quiet" :count="kept.length" @change="quiet = $event" @done="strip" />
      <TransientBar v-if="split && splitting" :sense="split.markers.sense" :count="marks.length + 1" :waiting="!onsets.get(splitting.sounds?.audio.sha256 ?? '')" :marked="!!split.on" @sense="split = { ...split, markers: { ...split.markers, sense: $event } }" @drop="unmark()" @done="splitUp" />
      <WarpBar v-if="warping" v-bind="warpSet" :note="warpNote" :marked="pinMarked" :ready="!!evenable.length" :bent="!!bentOnes.length" @sense="warpSet = { ...warpSet, sense: $event }" @grid="warpSet = { ...warpSet, grid: $event }" @power="warpSet = { ...warpSet, power: $event }" @even="evenOut" @drop="unpin()" @flat="flatten" />
    </div>
    <AudioInspector :mark="pinAtText" @mark="pinTo" :clips="chosen" :none="!blocks.length && !rec.state.now" :gain="gain" :in-range="!!range" @set="settle" @place="(at) => one && set([one], () => [], at)" @length="lengthen" @loop="loop" @turn="work" @gain="turn" />
  </div>
  <span class="sr" aria-live="polite">{{ spoken }}</span>
</template>
