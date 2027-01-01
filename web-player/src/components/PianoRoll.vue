<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { File, Span } from "../../../engine/compiler/ast.ts";
import { SCALE_NAMES, keyOf, parseChord } from "../../../engine/compiler/chords.ts";
import { toneOf } from "../../../engine/compiler/events.ts";
import { LEVELS } from "../../../engine/compiler/notes.ts";
import { type Ratio, ZERO, noteLength, ratio } from "../../../engine/compiler/ratio.ts";
import { session } from "../core/page.ts";
import { eventsIn } from "../core/timing.ts";
import { Notes, type Pick, type WrittenNote } from "../edit/notes.ts";
import { type Mark, marksOf } from "../edit/repeats.ts";
import { putSong } from "../edit/settings.ts";
import { Refused } from "../edit/text.ts";
import { barLength, songSetting, textIn, writtenPart } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useServer } from "../stores/server.ts";
import { useSession } from "../stores/session.ts";
import AutomationArea from "./AutomationArea.vue";
import BarTools from "./BarTools.vue";
import IconButton from "./IconButton.vue";
import SingTools from "./SingTools.vue";
import NoteInspector from "./NoteInspector.vue";
import RollBox, { type Seen } from "./RollBox.vue";
import type { Hit } from "./StrengthLane.vue";
import WordField from "./WordField.vue";
import { useActions } from "./actions.ts";
import { useBlocks } from "./blocks.ts";
import { hear } from "./listen.ts";
import { type Hands, hands, useOrigin } from "./origin.ts";
import { TOOLS, useAround, useSinging } from "./singing.ts";
import { look } from "./theme.ts";
import { wordFrom } from "../edit/words.ts";
import { NOTES } from "./words.ts";

type Chosen = Pick & { pitch: number };
interface Shown { note: WrittenNote; pitch: number; x: number; w: number }
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), actions = useActions(), origin = useOrigin(), blocks = useBlocks(), around = useAround(), /** A row has room for a word and its reading while words are shown. */ ROW = computed(() => (files.device.singing ? 32 : 13));
const roll = ref<InstanceType<typeof RollBox>>(), LEFT = 46, LENGTHS = ["1/1", "1/2d", "1/2", "1/4d", "1/4", "1/4t", "1/8d", "1/8", "1/8t", "1/16", "1/16t", "1/32"], GRIDS = ["1/4", "1/8", "1/8t", "1/16", "1/16t", "1/32"];
const length = ref(files.settings.length), grid = ref("1/16"), zoom = ref(44), voice = ref<string>(), picks = shallowRef<Chosen[]>([]), cursor = ref<{ at: Ratio; pitch: number }>({ at: ZERO, pitch: 60 });
const bars = computed(() => desk.barsOf(desk.section)), size = computed(() => desk.barSize()), barTime = computed(() => { try { return barLength(desk.file, desk.section); } catch { return ratio(4); } }), step = computed(() => noteLength(grid.value));
const voices = computed(() => { try { const w = writtenPart(desk.file, desk.section, desk.channel); return w ? w.pattern.items.filter((i) => i.kind === "voice").map((i) => i.name.text) : []; } catch { return []; } });
watch(voices, (v) => { if (!v.includes(voice.value ?? "")) voice.value = v[0]; }, { immediate: true, flush: "sync" });
const flats = computed(() => /^[A-G]b|^F\.major|\.minor$/.test(textIn(desk.source, songSetting(desk.file, "key")?.value)) && !/^[A-G]#/.test(textIn(desk.source, songSetting(desk.file, "key")?.value)));
const where = () => ({ section: desk.section, track: desk.channel, bars: bars.value, ...(voice.value && { voice: voice.value }), flats: flats.value, around: around() });
const read = (source: string, file: File) => new Notes(source, file, where());
/** The written notes, or why there are none to change. */
const written = computed(() => { try { return { list: read(desk.source, desk.file).list(), reason: null }; } catch (e) { return { list: [] as WrittenNote[], reason: e instanceof Refused ? e : new Refused("cannot") }; } });
const events = computed(() => { const p = desk.played(); return p && desk.song ? eventsIn(desk.song, desk.channel, p.index).filter((e) => e.pitch !== undefined).map((e) => ({ at: e.start.value - p.start.value, length: e.duration.value, pitch: e.pitch!, strength: e.velocity, curve: e.curve })) : []; });
/** Each pitch of each note. A note without pitches of its own stands where it plays. */
const notes = computed<Shown[]>(() => written.value.list.flatMap((note) => { const at = note.at.value; return (note.pitches.length ? note.pitches : [...new Set(events.value.filter((e) => Math.abs(e.at - at) < 0.13).map((e) => e.pitch))]).map((pitch) => ({ note, pitch, x: at, w: note.length.value })); }));
const ghosts = computed(() => events.value.filter((e) => !notes.value.some((n) => n.pitch === Math.round(e.pitch) && Math.abs(n.x - e.at) < 0.13)));
const others = computed(() => { const p = desk.played(), { song } = desk; if (!files.settings.others || !p || !song) return []; return song.tracks.filter((tr) => tr.name !== desk.channel).flatMap((tr) => eventsIn(song, tr.name, p.index).filter((e) => e.pitch !== undefined).map((e) => ({ at: e.start.value - p.start.value, length: e.duration.value, pitch: e.pitch!, color: desk.color(tr.name) }))); });
const mask = computed(() => { const key = files.settings.scale ? keyOf(textIn(desk.source, songSetting(desk.file, "key")?.value)) : undefined; return key ? { has: (p: number) => !!((key.mask >> (p % 12)) & 1), tonic: (p: number) => p % 12 === key.tonic } : null; });
const harmony = computed(() => { const p = desk.played(), key = keyOf(textIn(desk.source, songSetting(desk.file, "key")?.value)); return p && desk.song && files.settings.tones ? desk.song.chords.flatMap((h) => { const at = h.at.value - p.start.value, chord = at > -1e-6 && at < bars.value * size.value ? parseChord(h.symbol, key) : ""; return chord && typeof chord !== "string" ? [{ at, length: h.duration.value, mask: chord.mask }] : []; }) : []; });
const singing = useSinging({ list: computed(() => written.value.list), events, voice }), { on: sings, tool, pitched, typing } = singing;
/** The key of the song, which the light rows follow. */
const keyParts = computed(() => { const [note = "", scale = "major"] = textIn(desk.source, songSetting(desk.file, "key")?.value).split("."); return { note, scale }; });
async function askKey() {
  const v = await desk.ask({ title: t("notes.key"), text: t("notes.keyNote"), ok: t("notes.keyDo"), fields: [{ name: "note", label: t("song.key"), value: keyParts.value.note, options: [{ value: "", label: t("field.none") }, ...NOTES.map((n) => ({ value: n, label: n }))] }, { name: "scale", label: t("song.scale"), value: keyParts.value.scale, options: SCALE_NAMES.map((n) => ({ value: n, label: t(`scales.${n}`) })) }] });
  if (v && await desk.edit((s, f) => putSong(s, f, "key", v.note ? `${v.note}.${v.scale}` : null)) && v.note && !files.settings.scale) void desk.setting({ scale: true });
}
const marks = computed(() => {
  const at = size.value, inline = written.value.list.filter((n) => n.fragment !== undefined && n.sound === `$${n.fragment}`).map((n): Mark => ({ kind: "fragment", node: n, times: 1, size: 1, name: n.fragment, from: n.at.value / at, to: (n.at.value + n.length.value) / at, depth: 0 }));
  try { return [...marksOf(read(desk.source, desk.file).slots), ...inline]; } catch { return []; }
}), bands = computed(() => blocks.bands(marks.value, size.value));
const same = (p: Pick, n: Shown) => p.at.compare(n.note.at) === 0 && p.pitch === n.pitch, isPicked = (n: Shown) => picks.value.some((p) => same(p, n)), chosenNotes = computed(() => notes.value.filter(isPicked));
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"], nameOf = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`, black = (p: number) => [1, 3, 6, 8, 10].includes(p % 12);

// What is drawn while something is dragged
const carried = shallowRef<{ by: Ratio; steps: number; longer: Ratio; copy: boolean } | null>(null), frame = shallowRef<{ x: number; y: number; x2: number; y2: number } | null>(null), drawn = shallowRef<{ at: Ratio; length: Ratio; pitch: number } | null>(null);
/** From 0 to 1: what the note says, or else what the song plays there. */
const levelOf = (n: WrittenNote) => { const own = n.strength.slice(1); return own ? LEVELS[own] ?? Number(own) : events.value.find((e) => Math.abs(e.at - n.at.value) < 0.13)?.strength ?? LEVELS.mf; };
const hits = computed<Hit[]>(() => written.value.list.map((n) => ({ at: n.at.value, value: levelOf(n), chosen: picks.value.some((p) => p.at.compare(n.at) === 0), own: !!n.strength })));
const lane = ref<InstanceType<typeof AutomationArea>>();
function setStrength(values: Map<number, number>, e: PointerEvent) {
  const list = written.value.list, text = (v: number) => `!${Object.keys(LEVELS).find((k) => LEVELS[k] === v) ?? v}`;
  void change((n) => { for (const [i, v] of values) n.mark([list[i].at], { strength: text(v) }); return n; }, picks.value, e);
}
function paint(c: CanvasRenderingContext2D, s: Seen) {
  lane.value?.scroll(s.x);
  const l = look.value, z = zoom.value, y = (p: number) => (127 - p) * ROW.value, first = Math.max(0, 127 - Math.ceil((s.y + s.height) / ROW.value)), last = Math.min(127, 127 - Math.floor(s.y / ROW.value)), far = Math.min(bars.value * size.value * z, s.x + s.width), hue = desk.color(desk.channel), seen = (x: number, w: number, p: number) => x < s.x + s.width && x + w > s.x && p >= first - 1 && p <= last + 1;
  for (let p = first; p <= last; p++) { const inside = mask.value ? mask.value.has(p) : !black(p); c.fillStyle = mask.value?.tonic(p) ? l.tonic : inside ? l.row : l.shut; c.fillRect(s.x, y(p), far - s.x, ROW.value - 1); if (p % 12 === 0) { c.fillStyle = l.line; c.fillRect(s.x, y(p) + ROW.value - 1, far - s.x, 1); } }
  // The notes of the chord that sounds there
  if (files.settings.tones) { c.fillStyle = l.tone; c.globalAlpha = 0.17; for (const h of harmony.value) if (h.at * z < s.x + s.width && (h.at + h.length) * z > s.x) for (let p = first; p <= last; p++) if ((h.mask >> (p % 12)) & 1) c.fillRect(h.at * z, y(p), h.length * z, ROW.value - 1); c.globalAlpha = 1; }
  const g = step.value.value * z < 5 ? 1 : step.value.value;
  for (let i = Math.floor(s.x / z / g); i * g * z < far; i++) { const b = i * g, bar = Math.abs(b / size.value - Math.round(b / size.value)) < 1e-6, beat = Math.abs(b - Math.round(b)) < 1e-6; c.fillStyle = bar ? l.bar : beat ? l.beat : l.grid; c.fillRect(b * z, s.y, 1, s.height); }
  for (const o of others.value) if (seen(o.at * z, o.length * z, o.pitch)) { c.globalAlpha = 0.28; c.fillStyle = o.color; c.fillRect(o.at * z, y(o.pitch) + 2, Math.max(2, o.length * z - 1), ROW.value - 5); }
  for (const o of ghosts.value) if (seen(o.at * z, o.length * z, o.pitch)) { c.globalAlpha = 0.35; c.fillStyle = hue; c.fillRect(o.at * z, y(o.pitch) + 1, Math.max(2, o.length * z - 1), ROW.value - 3); }
  c.globalAlpha = 1;
  const one = (x: number, w: number, p: number, on: boolean, faint: number, from: boolean, text = "") => { c.globalAlpha = faint; c.beginPath(); c.roundRect(x + 0.5, y(p) + 0.5, Math.max(3, w - 1), ROW.value - 2, 3); c.fillStyle = on ? l.high : hue; if (from) { c.globalAlpha = faint * 0.5; c.fill(); c.globalAlpha = faint; c.strokeStyle = hue; c.setLineDash([3, 2]); c.stroke(); c.setLineDash([]); } else c.fill(); c.globalAlpha = 1; if (text && w > 26) { c.fillStyle = on && look.value.high !== "#fff" ? "#fff" : from ? l.ink : l.on; c.font = "600 9.5px system-ui, sans-serif"; c.fillText(text, x + 4, y(p) + ROW.value / 2); } };
  for (const n of notes.value) {
    const on = isPicked(n), d = on ? carried.value : null, x = n.x * z, w = n.w * z;
    if (d && !d.copy) { one(x, w, n.pitch, false, 0.25, false); continue; }
    if (seen(x, w, n.pitch)) one(x, w, n.pitch, on, 0.4 + 0.6 * levelOf(n.note), !!n.note.fragment || !!n.note.again, files.settings.names && !sings.value ? nameOf(n.pitch) : "");
  }
  singing.paint(c, s, { zoom: z, row: ROW.value, hue: l.ink, ink: (n) => (picks.value.some((p) => p.at.compare(n.at) === 0) ? (l.high === "#fff" ? l.on : "#fff") : n.fragment || n.again ? l.ink : l.on), high: l.high });
  if (carried.value) for (const n of chosenNotes.value) { const d = carried.value; one((n.x + d.by.value) * z, Math.max(3, (n.w + d.longer.value) * z), n.pitch + d.steps, true, 1, false, nameOf(Math.max(0, n.pitch + d.steps))); }
  if (drawn.value) { const d = drawn.value; one(d.at.value * z, d.length.value * z, d.pitch, true, 0.8, false, nameOf(d.pitch)); }
  if (frame.value) { const f = frame.value; c.fillStyle = l.veil; c.strokeStyle = l.high; c.fillRect(f.x, f.y, f.x2 - f.x, f.y2 - f.y); c.strokeRect(f.x + 0.5, f.y + 0.5, f.x2 - f.x, f.y2 - f.y); }
  if (keyed.value && !picks.value.length) { c.strokeStyle = l.high; c.lineWidth = 1.5; c.strokeRect(cursor.value.at.value * z + 1, y(cursor.value.pitch) + 1, Math.max(6, noteLength(length.value).value * z - 2), ROW.value - 3); c.lineWidth = 1; }
  // The keys, over what has scrolled under them
  c.restore(); c.save(); c.beginPath(); c.rect(0, s.top, LEFT, s.height); c.clip(); c.translate(0, s.top - s.y);
  for (let p = first; p <= last; p++) { c.fillStyle = black(p) ? l.keyDown : l.keyUp; c.fillRect(0, y(p), LEFT - 1, ROW.value - 1); if (p % 12 === 0) { c.fillStyle = l.on; c.font = "600 10px system-ui, sans-serif"; c.fillText(`C${p / 12 - 1}`, 22, y(p) + ROW.value / 2); } }
}
const redraw = () => roll.value?.draw(), keyed = ref(false);
watch([notes, ghosts, others, mask, picks, carried, frame, drawn, cursor, keyed, zoom, grid, harmony, look, singing.line, singing.wiped, singing.draft, typing, sings, tool, () => (sings.value ? singing.words.value : null), () => files.settings.names, () => desk.lanes[desk.channel], lane], redraw, { flush: "post" });

// The chosen notes and the text
const spansOf = (list: readonly WrittenNote[], what: readonly Pick[]): Span[] => { const out = new Map<number, Span>(); for (const p of what) { const n = list.find((x) => x.at.compare(p.at) === 0); if (n) out.set(n.from, { from: n.from, to: n.to }); } return [...out.values()]; };
function choose(next: Chosen[]) { picks.value = next; store.document?.choose(spansOf(written.value.list, next)); if (next.length) desk.clips = new Set(); }
watch(() => [store.chosen, notes.value] as const, ([spans]) => {
  const mine = spansOf(written.value.list, picks.value);
  if (mine.length === spans.length && mine.every((m) => spans.some((s) => s.from === m.from))) { if (picks.value.length && !mine.length) picks.value = []; return; }
  // Something else was chosen, in the source or by going back. A note of a loop is chosen where it comes first.
  const seen = new Set<number>(), next: Chosen[] = [];
  for (const n of written.value.list) if (!seen.has(n.from) && spans.some((s) => s.from < n.to && s.to > n.from)) { seen.add(n.from); next.push(...notes.value.filter((x) => x.note === n).map((x) => ({ at: n.at, pitch: x.pitch }))); }
  picks.value = next;
  if (next.length && !dragging) roll.value?.reveal(next[0].at.value * zoom.value, (127 - next[0].pitch) * ROW.value);
}, { flush: "post" });
async function change(edit: (n: Notes) => Notes, next: Chosen[], at?: PointerEvent) {
  const before = picks.value;
  picks.value = next;
  if (await desk.edit((source, file) => edit(read(source, file)).changes(), undefined, (source, file) => spansOf(read(source, file).list(), next))) return true;
  picks.value = before;
  const n = chosenNotes.value[0]?.note;
  origin.offer(at ? { x: at.clientX, y: at.clientY } : { x: innerWidth / 2, y: innerHeight * 0.6 }, n?.bar ?? 0, n?.fragment, voice.value);
  return false;
}
const wordless = (list: readonly Chosen[]) => list.map((p) => { const n = notes.value.find((x) => same(p, x)); return n && !n.note.pitches.length ? { at: p.at } : p; });

// The pointer
/** What sounds as long as the pointer is down. */
let sounding: { pitch: number; up(): void } | null = null;
const silent = () => { removeEventListener("pointerup", silent); removeEventListener("pointercancel", silent); sounding?.up(); sounding = null; };
function hold(pitch: number) {
  if (sounding?.pitch === pitch) return;
  silent();
  sounding = { pitch, up: hear.press(desk.channel, pitch) };
  addEventListener("pointerup", silent); addEventListener("pointercancel", silent);
}
/** The keys at the side, up and down. */
function keys(e: PointerEvent, y: number) {
  const move = (m: PointerEvent) => hold(pitchAt(roll.value!.spot(m).y)), end = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); };
  hold(pitchAt(y));
  if (e.pointerType !== "touch") { addEventListener("pointermove", move); addEventListener("pointerup", end); addEventListener("pointercancel", end); }
}
let dragging = false;
const timeAt = (x: number) => step.value.times(ratio(Math.max(0, Math.floor(x / zoom.value / step.value.value + 1e-6)))), pitchAt = (y: number) => Math.max(0, Math.min(127, 127 - Math.floor(y / ROW.value)));
const hit = (x: number, y: number) => notes.value.findLast((n) => n.pitch === pitchAt(y) && x >= n.x * zoom.value - 1 && x <= (n.x + n.w) * zoom.value + 1);
function down(e: PointerEvent) {
  const s = roll.value!.spot(e);
  keyed.value = false;
  // A finger on the keys plays, and one with a pen draws, however long it stays.
  if (e.pointerType === "touch" && (s.area === "names" || (sings.value && tool.value !== "arrow"))) e.preventDefault();
  if (s.area === "names") { if (!e.button) keys(e, s.y); return; }
  if (e.button) return;
  if (pitched.value || tool.value === "scissors") return tool.value === "scissors" ? cutAt(e, s) : sketch(e, s);
  const n = hit(s.x, s.y), many = e.shiftKey || e.metaKey || e.ctrlKey, touch = e.pointerType === "touch";
  if (n) {
    const mine = { at: n.note.at, pitch: n.pitch };
    if (many) { choose(isPicked(n) ? picks.value.filter((p) => !same(p, n)) : [...picks.value, mine]); return; }
    if (!isPicked(n)) { choose([mine]); hold(n.pitch); }
    const edge = (n.x + n.w) * zoom.value - s.x < Math.min(8, (n.w * zoom.value) / 3);
    dragging = true;
    let moved = false;
    roll.value!.drag(e, (m) => {
      const p = roll.value!.spot(m);
      if (!moved && Math.hypot(p.x - s.x, p.y - s.y) < 4) return;
      moved = true;
      const by = step.value.times(ratio(Math.round((p.x - s.x) / zoom.value / step.value.value))), steps = edge ? 0 : pitchAt(p.y) - pitchAt(s.y);
      if (carried.value && steps !== carried.value.steps) hold(n.pitch + steps);
      carried.value = edge ? { by: ZERO, steps: 0, longer: by, copy: false } : { by, steps, longer: ZERO, copy: m.altKey };
    }, async (m, done) => {
      const d = carried.value;
      dragging = false;
      if (!moved && done) { if (picks.value.length > 1) choose([mine]); return; }
      if (d && done && (d.by.n || d.steps || d.longer.n)) {
        const was = picks.value;
        if (d.longer.n) await change((x) => x.resize([...new Map(was.map((p) => [String(p.at), p.at])).values()], d.longer), was, m);
        else await change((x) => x.move(wordless(was), d.by, d.steps, d.copy), was.map((p) => ({ at: p.at.plus(d.by), pitch: p.pitch + d.steps })), m);
      }
      carried.value = null;
    });
    return;
  }
  const at = timeAt(s.x), pitch = pitchAt(s.y), one = noteLength(length.value);
  let moved = false;
  if (tool.value === "pencil" && sings.value) return write(e, s, at, pitch, one);
  if (touch) return tap(e, s, at, pitch, one);
  roll.value!.drag(e, (m) => {
    const p = roll.value!.spot(m);
    if (!moved && Math.hypot(p.x - s.x, p.y - s.y) < 5) return;
    moved = true;
    frame.value = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), x2: Math.max(s.x, p.x), y2: Math.max(s.y, p.y) };
  }, (m, done) => {
    const f = frame.value;
    frame.value = null;
    if (!done) return;
    if (f) { const inside = notes.value.filter((n) => (n.x + n.w) * zoom.value > f.x && n.x * zoom.value < f.x2 && (127 - n.pitch) * ROW.value < f.y2 && (128 - n.pitch) * ROW.value > f.y).map((n) => ({ at: n.note.at, pitch: n.pitch })); choose(many ? [...picks.value, ...inside.filter((i) => !picks.value.some((p) => p.at.compare(i.at) === 0 && p.pitch === i.pitch))] : inside); }
    else if (picks.value.length || sings.value) choose([]); else if (s.x < bars.value * size.value * zoom.value) void put(at, pitch, one, m);
  });
}
/** A finger that moves scrolls. */
function tap(e: PointerEvent, s: { x: number; y: number }, at: Ratio, pitch: number, one: Ratio) {
  const end = (m: PointerEvent) => { removeEventListener("pointerup", end); removeEventListener("pointercancel", end); if (m.type === "pointerup" && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 8) { if (picks.value.length || sings.value) choose([]); else if (s.x < bars.value * size.value * zoom.value) void put(at, pitch, one, m); } };
  addEventListener("pointerup", end); addEventListener("pointercancel", end);
}
// The tools for singing
/** Draws the pitch, or takes it away. The notes stay as they are. */
function sketch(e: PointerEvent, s: { x: number; y: number }) {
  const erases = tool.value === "eraser", add = (p: { x: number; y: number }) => { if (erases) { singing.wipe((p.x - 5) / zoom.value); singing.wipe((p.x + 5) / zoom.value); } else singing.pen(p.x / zoom.value, 127.5 - p.y / ROW.value); };
  add(s);
  roll.value!.drag(e, (m) => { for (const one of m.getCoalescedEvents?.() ?? []) add(roll.value!.spot(one)); add(roll.value!.spot(m)); }, async (m, done) => {
    const edit = done ? singing.written() : null;
    if (edit) await change(edit, picks.value, m);
    singing.lift();
  });
}
/** Cuts the note at the line of the grid that is nearest. */
function cutAt(e: PointerEvent, s: { x: number; y: number }) {
  const n = hit(s.x, s.y)?.note, cut = step.value.times(ratio(Math.round(s.x / zoom.value / step.value.value)));
  if (n && cut.compare(n.at) > 0 && cut.compare(n.at.plus(n.length)) < 0) void change((x) => x.split(n.at, cut, singing.halves(n, cut.value)), [], e);
}
/** A new note that is as long as the drag. */
function write(e: PointerEvent, s: { x: number }, at: Ratio, pitch: number, one: Ratio) {
  if (s.x >= bars.value * size.value * zoom.value) return;
  drawn.value = { at, length: one, pitch };
  roll.value!.drag(e, (m) => { const x = roll.value!.spot(m).x; if (Math.abs(x - s.x) > 4) drawn.value = { at, pitch, length: step.value.times(ratio(Math.max(1, Math.ceil(x / zoom.value / step.value.value - 1e-6) - Math.round(at.value / step.value.value)))) }; }, async (m, done) => {
    const d = drawn.value!;
    if (done) await put(at, pitch, d.length, m);
    drawn.value = null;
  });
}
/** Where a chosen note stands among all of them. The words go by that. */
const placeOf = (at?: Ratio) => (at ? written.value.list.findIndex((n) => n.at.compare(at) === 0) : -1), firstChosen = () => chosenNotes.value.map((n) => placeOf(n.note.at)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
const chooseAt = (i: number) => { const n = notes.value.find((x) => x.note === written.value.list[i]); if (n) choose([{ at: n.note.at, pitch: n.pitch }]); return n; };
const wordField = computed(() => { const i = typing.value, n = i === null ? undefined : notes.value.findLast((x) => x.note === written.value.list[i]); return n && i !== null && sings.value ? { i, x: LEFT + n.x * zoom.value, y: (127 - n.pitch) * ROW.value, text: singing.words.value.notes[i]?.text ?? "" } : null; });
/** Opens the field over a note. */
function type(i = firstChosen()) {
  if (i === undefined) return;
  if (!singing.words.value.known) { session.say("error", "singing.unknown"); return; }
  const n = chooseAt(i);
  if (!n) return;
  roll.value?.reveal(n.x * zoom.value, (128.5 - n.pitch) * ROW.value);
  singing.draft.value = [];
  typing.value = i;
}
function leaveWord() { typing.value = null; singing.draft.value = []; roll.value?.focus(); }
const sayWords = (operation: ReturnType<typeof singing.put>) => desk.edit(operation, undefined, (source, file) => spansOf(read(source, file).list(), picks.value));
/** Takes the text of the field. True when it could be written. */
async function takeWord(text: string, go: -1 | 0 | 1) {
  const i = typing.value;
  if (i === null) return true;
  const count = Math.max(1, singing.draft.value.length);
  if (text !== (wordField.value?.text ?? "") && !(await sayWords(singing.put(i, text)))) return false;
  if (typing.value !== i) return true;
  const next = go > 0 ? i + count : i + go;
  if (go && written.value.list[next]) type(next); else leaveWord();
  return true;
}
/** The word of the chosen note, for the details. */
const chosenWord = computed(() => { const at = new Set(chosenNotes.value.map((n) => n.note)), i = firstChosen(); return sings.value && at.size === 1 && i !== undefined && singing.words.value.known ? { i, word: singing.words.value.notes[i] ?? null } : null; });
async function faces(surface: string, reading: string) {
  const now = chosenWord.value, text = wordFrom(surface, reading === surface ? "" : reading);
  if (!now) return;
  if (text === undefined) session.say("error", surface || reading ? "refused.faces" : "refused.noFace"); else await sayWords(singing.put(now.i, text + (now.word?.marks ?? "")));
}
const shiftWords = (later: boolean) => { const i = firstChosen(); if (i !== undefined) void sayWords(singing.along(i, later)); }, manyWords = () => void singing.many(firstChosen() ?? 0, sayWords);
const straighten = () => void change(singing.plain([...new Set(chosenNotes.value.map((n) => n.note))]), picks.value);
/** The keys of the tools. They work wherever the focus is. */
function toolKey(e: KeyboardEvent) {
  if (!sings.value) return false;
  const next = e.shiftKey ? undefined : TOOLS[Number(e.key) - 1], letter = e.shiftKey ? e.key.toLowerCase() : "";
  if (next) void desk.device({ tool: next.tool }); else if ((letter === "a" || letter === "z") && firstChosen() !== undefined) shiftWords(letter === "z"); else return false;
  return true;
}
function twiceClicked(e: MouseEvent) { if (!sings.value || pitched.value || tool.value === "scissors") return; const s = roll.value!.spot(e), n = s.area === "rows" ? hit(s.x, s.y) : undefined; if (n) type(placeOf(n.note.at)); }
// The same rows stay in view when they get higher.
// The pitch in the middle stays there when the rows become higher, so that the notes stay in view.
watch(ROW, (now, was) => { const half = (roll.value?.view().height ?? 0) / 2, y = ((roll.value?.top() ?? 0) + half) / was; void nextTick(() => roll.value?.scrollTo(y * now - half)); });

async function put(at: Ratio, pitch: number, one: Ratio, e?: PointerEvent, strength?: string) {
  const end = ratio(bars.value).times(read(desk.source, desk.file).size), next = notes.value.filter((n) => n.note.at.compare(at) > 0).map((n) => n.note.at).sort((a, b) => a.compare(b))[0] ?? end, long = at.plus(one).compare(next) > 0 ? next.minus(at) : one;
  if (await change((n) => n.add(at, long, pitch, strength), [{ at, pitch }], e) && strength === undefined) void hear.pitch(desk.channel, pitch);
}
/** Makes the chosen notes as long as the next ones will be. */
const lengthShown = computed(() => { const all = chosenNotes.value; if (!all.length) return length.value; const one = all[0].note.length; return all.every((n) => n.note.length.compare(one) === 0) ? LENGTHS.find((l) => noteLength(l).compare(one) === 0) ?? "" : ""; });
function setLength(e: Event) {
  const next = (e.target as HTMLSelectElement).value;
  length.value = next;
  if (picks.value.length) void change((n) => { for (const x of new Set(chosenNotes.value.map((c) => c.note))) n.resize([x.at], noteLength(next).minus(x.length)); return n; }, picks.value);
}
/** The notes of the chord under the one chosen note, each at the octave nearest to it. */
const TONES = { root: 0, third: 3, fifth: 5, seventh: 7, ninth: 9, bass: 0 };
const tones = computed(() => {
  const [n, more] = chosenNotes.value, p = desk.played(), now = /^(root|third|fifth|seventh|ninth|bass)-?\d*$/.exec(n?.note.sound ?? "")?.[1] ?? "";
  if (!n || more || !p || n.note.fragment || (n.note.sound !== undefined && !now)) return undefined;
  const at = p.start.value + n.note.at.value + 1e-6, symbol = desk.song!.chords.find((h) => h.at.value <= at && h.at.value + h.duration.value > at)?.symbol, chord = symbol ? parseChord(symbol, keyOf(textIn(desk.source, songSetting(desk.file, "key")?.value))) : null;
  const all = new Map<string, { octave: number; pitch: number }>();
  if (chord && typeof chord !== "string") for (const [name, degree] of Object.entries(TONES)) {
    const steps = degree ? toneOf(chord, degree) : name === "bass" ? -((chord.root - chord.bass + 12) % 12) : 0;
    if (typeof steps === "string") continue;
    const octave = Math.round((n.pitch - chord.root - steps) / 12) - 1, pitch = 12 * (octave + 1) + chord.root + steps;
    if (pitch >= 0 && pitch < 128) all.set(name, { octave, pitch });
  }
  return all.size || now ? { now, all: [...all.keys()], places: all } : undefined;
});
function setTone(name: string | null) {
  const n = chosenNotes.value[0], to = name ? tones.value?.places.get(name) : { octave: n.pitch, pitch: n.pitch };
  if (to) void change((x) => x.follow(n.note.at, name, to.octave), [{ at: n.note.at, pitch: to.pitch }]);
}
const create = () => actions.newClip(desk.section, desk.channel, false);

// The keys
function key(e: KeyboardEvent) {
  const by = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (by) {
    e.preventDefault(); e.stopPropagation();
    if (pitched.value) return;
    if (!picks.value.length) {
      keyed.value = true;
      const at = cursor.value.at.plus(step.value.times(ratio(by[0] * (e.shiftKey ? 4 : 1)))), end = bars.value * size.value;
      cursor.value = { at: at.n < 0 ? ZERO : at.value >= end ? cursor.value.at : at, pitch: Math.max(0, Math.min(127, cursor.value.pitch + by[1] * (e.shiftKey ? 12 : 1))) };
      roll.value?.reveal(cursor.value.at.value * zoom.value, (127 - cursor.value.pitch) * ROW.value);
      return;
    }
    const was = picks.value;
    if (e.shiftKey && by[0]) { void change((n) => n.resize([...new Map(was.map((p) => [String(p.at), p.at])).values()], step.value.times(ratio(by[0]))), was); return; }
    const time = step.value.times(ratio(by[0])), steps = by[1] * (e.shiftKey ? 12 : 1);
    if (steps) void hear.pitch(desk.channel, was[0].pitch + steps);
    void change((n) => n.move(wordless(was), time, steps), was.map((p) => ({ at: p.at.plus(time), pitch: p.pitch + steps })));
  } else if (e.key === "Enter") {
    e.preventDefault(); e.stopPropagation();
    if (sings.value && picks.value.length) { type(); return; }
    if (pitched.value) return;
    if (picks.value.length) { cursor.value = { at: picks.value[0].at, pitch: picks.value[0].pitch }; choose([]); keyed.value = true; return; }
    const c = cursor.value, there = notes.value.find((n) => n.pitch === c.pitch && n.x <= c.at.value + 1e-6 && n.x + n.w > c.at.value + 1e-6);
    if (there) choose([{ at: there.note.at, pitch: there.pitch }]); else void put(c.at, c.pitch, noteLength(length.value));
  }
}
const shift = (steps: number) => { const was = picks.value; if (!pitched.value) void change((n) => n.move(wordless(was), ZERO, steps), was.map((p) => ({ at: p.at, pitch: p.pitch + steps }))); };
interface Kept { at: Ratio; length: Ratio; pitch: number; strength: string; /** The word goes along. */ word?: string }
let kept: Kept[] = [];
/** The tools of pitch keep the notes from any other change. */
const erase = () => { const was = wordless(picks.value); if (was.length && !pitched.value) void change((n) => n.remove(was), []); };
function copy() { const all = chosenNotes.value, first = all.map((n) => n.note.at).sort((a, b) => a.compare(b))[0]; const words = singing.words.value.notes; kept = all.map((n) => { const w = words[written.value.list.indexOf(n.note)]; return { at: n.note.at.minus(first), length: n.note.length, pitch: n.pitch, strength: n.note.strength, ...(w && w.kind !== "hold" && { word: w.text }) }; }); if (kept.length) session.say("ok", "said.notesCopied", { n: kept.length }); }
function paste(at?: Ratio) {
  if (pitched.value) return true;
  if (!kept.length) return false;
  const last = chosenNotes.value.map((n) => n.note.at.plus(n.note.length)).sort((a, b) => b.compare(a))[0], to = at ?? last ?? cursor.value.at;
  void change((n) => { for (const k of kept) n.add(to.plus(k.at), k.length, k.pitch, k.strength, k.word); return n; }, kept.map((k) => ({ at: to.plus(k.at), pitch: k.pitch })));
  return true;
}
// Notes of a connected keyboard. They stand at the cursor, and what is held at once is one chord.
const stepping = ref(false), held = new Set<number>(), pressed = new Map<number, () => void>();
let turn: Promise<unknown> = Promise.resolve(), stands: Ratio | null = null;
function play(pitch: number, strength: number) {
  pressed.get(pitch)?.();
  pressed.delete(pitch);
  if (strength) {
    pressed.set(pitch, hear.press(desk.channel, pitch, strength));
    if (!stepping.value) return;
    if (!held.size) stands = cursor.value.at;
    held.add(pitch);
    const at = stands!, level = ["pp", "p", "mp", "mf", "f", "ff"].reduce((a, b) => (Math.abs(LEVELS[b] - strength) < Math.abs(LEVELS[a] - strength) ? b : a));
    turn = turn.then(() => put(at, pitch, noteLength(length.value), undefined, level === "mf" ? "" : `!${level}`));
  } else if (held.delete(pitch) && !held.size && stands) {
    const next = stands.plus(noteLength(length.value));
    cursor.value = { at: next.value < bars.value * size.value ? next : ZERO, pitch };
    turn = turn.then(() => { choose([]); keyed.value = true; roll.value?.reveal(cursor.value.at.value * zoom.value, (127 - pitch) * ROW.value); });
  }
}
const mine: Hands = { play, key: toolKey, chosen: () => picks.value.length, copy, cut() { copy(); erase(); }, paste: () => paste(), all: () => choose(notes.value.map((n) => ({ at: n.note.at, pitch: n.pitch }))), twice() {
  const at = chosenNotes.value.map((n) => n.note.at.value), end = Math.max(...chosenNotes.value.map((n) => n.note.at.plus(n.note.length).value)), first = chosenNotes.value.find((n) => n.note.at.value === Math.min(...at))?.note.at;
  if (first) { copy(); paste(first.plus(ratio(Math.ceil(end / size.value - 1e-6) - Math.floor(first.value / size.value + 1e-6)).times(read(desk.source, desk.file).size))); }
}, erase, clear() { if (!picks.value.length) return false; choose([]); return true; } };
function menu(e: MouseEvent) {
  const s = roll.value!.spot(e), n = s.area === "rows" ? hit(s.x, s.y) : undefined, band = roll.value!.bandAt(e);
  if (band) { desk.openMenu(e, blocks.menu(band.mark, voice.value)); return; }
  if (n && !isPicked(n)) choose([{ at: n.note.at, pitch: n.pitch }]);
  const at = timeAt(s.x), bar = Math.floor(s.x / zoom.value / size.value), any = !picks.value.length, still = any || pitched.value;
  desk.openMenu(e, [
    { label: t("menu.copy"), keys: "Mod+C", off: any, run: copy }, { label: t("menu.cut"), keys: "Mod+X", off: still, run: mine.cut }, { label: t("menu.paste"), keys: "Mod+V", off: !kept.length || pitched.value, run: () => paste(at) }, { label: t("menu.twice"), keys: "Mod+D", off: still, run: mine.twice }, { label: t("menu.all"), keys: "Mod+A", run: mine.all }, null,
    ...(sings.value ? [{ label: t("singing.type"), keys: "Enter", off: any || !singing.words.value.known, run: () => type() }, { label: t("singing.many"), off: !singing.words.value.known, run: manyWords }, { label: t("singing.later"), keys: "Shift+Z", off: any || !singing.words.value.known, run: () => shiftWords(true) }, { label: t("singing.earlier"), keys: "Shift+A", off: any || !singing.words.value.known, run: () => shiftWords(false) }, { label: t("singing.plain"), off: !chosenNotes.value.some((c) => singing.bent(c.note)), run: straighten }, null] : []),
    { label: t("menu.octaveUp"), keys: "Shift+↑", off: still, run: () => shift(12) }, { label: t("menu.octaveDown"), keys: "Shift+↓", off: still, run: () => shift(-12) }, null,
    ...(n?.note.fragment || (n?.note.shared ?? 0) > 1 ? [...origin.entries(n!.note.bar, n!.note.fragment, voice.value), null] : bar >= 0 && bar < bars.value && written.value.reason ? [...origin.entries(bar, undefined, voice.value), null] : []),
    ...(bar >= 0 && bar < bars.value ? [...blocks.entries(bar, voice.value), null] : []),
    { label: t("notes.erase"), keys: "Delete", red: true, off: still, run: erase },
  ]);
}
const spoken = computed(() => { const l = chosenNotes.value; if (l.length > 1) return t("notes.many", { n: l.length }); const n = l[0] ?? (keyed.value ? { pitch: cursor.value.pitch, x: cursor.value.at.value } : null); return n ? t("notes.spoken", { name: nameOf(n.pitch), bar: Math.floor(n.x / size.value) + 1, beat: +((n.x % size.value) + 1).toFixed(2) }) : ""; });
function middle() { const all = [...notes.value.map((n) => ({ x: n.x, p: n.pitch })), ...ghosts.value.map((g) => ({ x: g.at, p: g.pitch }))], first = Math.min(...all.map((a) => a.x)), p = all.length ? all.reduce((s, a) => s + a.p, 0) / all.length : 62; cursor.value = { at: ZERO, pitch: Math.round(all.find((a) => a.x === first)?.p ?? 60) }; roll.value?.reveal(0, (127 - p) * ROW.value, true); }
watch(() => `${desk.section}/${desk.channel}`, () => { picks.value = []; keyed.value = false; void nextTick(middle); });
onMounted(() => { hands.now = mine; middle(); });
const there = useServer();
watch(() => [desk.channel, there.state.mode === "on", store.idle, files.device.listen], () => hear.prepare(desk.channel), { immediate: true });
onUnmounted(() => { silent(); pressed.forEach((up) => up()); hear.leave(); });
onUnmounted(() => { if (hands.now === mine) hands.now = null; });
const noClip = computed(() => !written.value.list.length && !events.value.length && !!written.value.reason);
</script>

<template>
  <div class="tools">
    <div class="seg" role="group" :aria-label="t('singing.mode')"><IconButton v-for="x in [false, true]" :key="String(x)" small :icon="x ? 'singing' : 'song'" :label="t(x ? 'singing.on' : 'singing.notes')" :pressed="sings === x" :data-singing="x" @click="desk.device({ singing: x })" /></div>
    <SingTools v-if="sings" :singing="singing" :chosen="!!picks.length" @type="type()" @many="manyWords" @shift="shiftWords" /><span v-if="sings" class="bar" />
    <label>{{ t("notes.length") }} <select :value="lengthShown" @change="setLength"><option v-if="!lengthShown" value="" disabled>–</option><option v-for="l in LENGTHS" :key="l">{{ l }}</option></select></label>
    <label>{{ t("notes.grid") }} <select v-model="grid"><option v-for="g in GRIDS" :key="g">{{ g }}</option></select></label>
    <label v-if="voices.length">{{ t("notes.voice") }} <select v-model="voice"><option v-for="v in voices" :key="v">{{ v }}</option></select></label>
    <BarTools :bar="chosenNotes[0]?.note.bar ?? Math.floor(cursor.at.value / size)" :voice="voice" /><IconButton v-if="files.device.midi" small icon="keys" :label="t('notes.stepping')" :pressed="stepping" @click="stepping = !stepping" />
    <span class="bar" /><IconButton small icon="less" :label="t('notes.narrow')" @click="zoom = Math.max(14, zoom / 1.3)" /><IconButton small icon="add" :label="t('notes.wide')" @click="zoom = Math.min(400, zoom * 1.3)" />
    <IconButton small icon="scale" :label="t('notes.scale')" :pressed="files.settings.scale" @click="desk.setting({ scale: !files.settings.scale })" /><button type="button" class="key" :title="t('notes.key')" @click="askKey">{{ keyParts.note ? `${keyParts.note} ${t(`scales.${keyParts.scale as 'major'}`)}` : t("notes.noKey") }}</button><IconButton small icon="chords" :label="t('notes.tones')" :pressed="files.settings.tones" @click="desk.setting({ tones: !files.settings.tones })" /><IconButton small icon="strength" :label="t('automation.area')" :pressed="files.settings.strength" @click="desk.setting({ strength: !files.settings.strength })" /><IconButton small icon="others" :label="t('notes.others')" :pressed="files.settings.others" @click="desk.setting({ others: !files.settings.others })" />
    <span class="sp" /><span v-if="picks.length" class="dim">{{ t("notes.many", { n: picks.length }) }}</span><IconButton v-if="picks.length && !pitched" small icon="trash" :label="t('notes.erase')" hint="Delete" @click="erase" />
  </div>
  <div class="roll-row">
    <div v-if="noClip" class="empty"><p>{{ t("clip.none", { section: desk.section, track: desk.channel }) }}</p><button type="button" class="go" @click="create">{{ t("clip.make") }}</button><button type="button" @click="desk.tab = 'clip'">{{ t("clip.other") }}</button></div>
    <template v-else>
      <div class="roll-side">
        <div v-if="written.reason" class="note"><span>{{ t("notes.played", { track: desk.channel }) }}</span><button type="button" @click="desk.tab = 'clip'">{{ t("notes.howMade") }}</button></div>
        <RollBox ref="roll" :bars="bars" :size="size" :zoom="zoom" :bands="bands" :height="128 * ROW" :left="LEFT" :paint="paint" :label="t('notes.roll')" :pens="sings && tool !== 'arrow'" :data-tool="sings ? tool : undefined" @down="down" @dblclick="twiceClicked" @turn="zoom = $event" @band="(e, b) => desk.openMenu(e, blocks.menu(b.mark, voice))" @contextmenu.prevent="menu" @keydown="key" @place="lane?.place($event)"><WordField v-if="wordField" :text="wordField.text" :x="wordField.x" :y="wordField.y" :first="!wordField.i" :last="wordField.i >= written.list.length - 1" :done="takeWord" @input="singing.preview" @cancel="leaveWord" /></RollBox>
        <AutomationArea v-if="files.settings.strength" ref="lane" :hits="hits" :notes="written.list" :zoom="zoom" :left="LEFT" :bars="bars" :size="barTime" :step="step" @change="setStrength" @mark="(at, attributes, e) => void change((n) => n.mark([at], { attributes }), picks, e)" @show="(x) => roll?.reveal(Math.max(0, x), (roll?.top() ?? 0) + ROW)" />
      </div>
      <NoteInspector :notes="chosenNotes.map((n) => n.note)" :change="(edit) => change(edit, picks)" :tone="tones" :word="chosenWord?.word" @tone="setTone" @word="faces" />
    </template>
  </div>
  <span class="sr" aria-live="polite">{{ spoken }}</span>
</template>
