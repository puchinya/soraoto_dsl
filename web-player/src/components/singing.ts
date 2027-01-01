// Words and pitch of a song, on the notes of the piano roll. The tools are the ones that vocal editors have.
import { type ComputedRef, type Ref, computed, ref, shallowRef, watch } from "vue";
import type { File } from "../../../engine/compiler/ast.ts";
import type { NoteCurve } from "../../../engine/compiler/events.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { FAMILIES } from "../../../engine/compiler/performance.ts";
import type { Tool } from "../core/library.ts";
import { type Line, curveText, cutCurve, drawOn, flatOver, partOver, pointsOf, redraw, valueAt, withAttribute } from "../edit/bend.ts";
import { Notes, type WrittenNote } from "../edit/notes.ts";
import { OFFSETS } from "../edit/phonemes.ts";
import { applied } from "../edit/check.ts";
import type { Change } from "../edit/text.ts";
import { channelOf, walk } from "../edit/tree.ts";
import { type Around, type Sung, shift, sing, facesOf, typed, versesOf, wordsOf } from "../edit/words.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { i18n } from "../i18n/index.ts";
import { t } from "./actions.ts";
import type { Seen } from "./RollBox.vue";

export const TOOLS: { tool: Tool; icon: "arrow" | "pencil" | "scissors" | "pitchPencil" | "pitchEraser" }[] = [{ tool: "arrow", icon: "arrow" }, { tool: "pencil", icon: "pencil" }, { tool: "scissors", icon: "scissors" }, { tool: "pitch", icon: "pitchPencil" }, { tool: "eraser", icon: "pitchEraser" }];
/** A note as it sounds. */
interface Heard { at: number; length: number; pitch: number; curve?: NoteCurve }
interface Page { list: ComputedRef<WrittenNote[]>; events: ComputedRef<Heard[]>; voice: Ref<string | undefined> }

/** What the words need beside the text, for every edit of notes. */
export function useAround(): () => Around {
  const desk = useDesk();
  return () => {
    let language = i18n.global.locale.value as string;
    try { walk(channelOf(desk.file, desk.channel), (n) => { const { name, value } = n as unknown as { name?: { text: string }; value?: { kind: string; value: string } }; if (n.kind === "setting" && name?.text === "language" && value?.kind === "string") language = value.value; }); } catch { /* The track is gone. */ }
    return { bars: desk.barsOf, language };
  };
}
export function useSinging({ list, events, voice }: Page) {
  const desk = useDesk(), files = useLibrary(), around = useAround(), verse = ref(1), on = computed(() => files.device.singing), tool = computed<Tool>(() => (on.value ? files.device.tool : "arrow")), /** The tools of pitch leave the notes alone. */ pitched = computed(() => tool.value === "pitch" || tool.value === "eraser");
  const sung = (): Sung => ({ section: desk.section, track: desk.channel, verse: verse.value, ...(voice.value && { voice: voice.value }) });
  const verses = computed(() => { try { const all = versesOf(desk.file, sung()); return [...new Set([1, ...all, Math.max(0, ...all) + 1])].sort((a, b) => a - b); } catch { return [1]; } });
  watch(verses, (all) => { if (!all.includes(verse.value)) verse.value = 1; });
  const words = computed(() => { const none = { notes: [], known: false, own: false, shared: 0 }; try { const all = wordsOf(desk.source, desk.file, sung(), around()); return all.notes.length === list.value.length ? all : { ...none, own: all.own }; } catch { return none; } });

  // How a note sounds, with its curve
  const under = (n: WrittenNote): Heard => {
    const at = n.at.value, near = events.value.filter((e) => Math.abs(e.at - at) < 0.13), first = near.length ? Math.min(...near.map((e) => Math.abs(e.at - at))) : 0, mine = near.filter((e) => Math.abs(e.at - at) <= first + 1e-6 && (!n.pitches.length || n.pitches.includes(Math.round(e.pitch)))), top = mine.reduce<Heard | undefined>((a, b) => (!a || b.pitch > a.pitch ? b : a), undefined);
    return top ?? { at, length: n.length.value, pitch: Math.max(60, ...n.pitches.slice(-1)) };
  };
  const heard = computed(() => (on.value ? list.value.map((n) => ({ n, u: under(n) })) : []));
  const attribute = computed(() => { const family = desk.song?.tracks.find((x) => x.name === desk.channel)?.family ?? "note"; return Object.hasOwn(FAMILIES[family].attributes, "bend_curve") ? "bend_curve" : "pitch_curve"; });

  /** What the pen has drawn, or where the eraser has been, until it is lifted. */
  const line = shallowRef<Line>([]), wiped = shallowRef<{ from: number; to: number } | null>(null);
  const pen = (x: number, y: number) => { line.value = drawOn(line.value, x, y); }, wipe = (x: number) => { const w = wiped.value; wiped.value = { from: Math.min(w?.from ?? x, x), to: Math.max(w?.to ?? x, x) }; };
  const lift = () => { line.value = []; wiped.value = null; };
  /** Writes the line, or takes away what the eraser has touched. Null when no note was under it. */
  function written(): ((notes: Notes) => Notes) | null {
    const drawn = line.value, gone = wiped.value, name = attribute.value, all: { n: WrittenNote; text: string }[] = [];
    for (const { n, u } of heard.value) {
      const part = gone ? (u.curve ? flatOver(gone.from, gone.to, u) : []) : partOver(drawn, u);
      if (part.length) all.push({ n, text: withAttribute(n.attributes, name, curveText(redraw(pointsOf(u.curve), part))) });
    }
    return all.length ? (notes) => { for (const { n, text } of all) notes.mark([n.at], { attributes: text }); return notes; } : null;
  }
  const plain = (which: readonly WrittenNote[]) => (notes: Notes) => { for (const n of which) notes.mark([n.at], { attributes: withAttribute(n.attributes, attribute.value, null) }); return notes; };
  const bent = (n: WrittenNote) => !!under(n).curve;
  /** The attributes of both parts of a note that is cut at a beat. */
  function halves(n: WrittenNote, cut: number): [string, string] {
    const u = under(n), at = (cut - u.at) / u.length, [a, b] = u.curve && at > 0 && at < 1 ? cutCurve(u.curve, at) : [null, null], name = attribute.value, rest = withAttribute(withAttribute(n.attributes, "grace", null), OFFSETS, null);
    return u.curve && at > 0 && at < 1 ? [withAttribute(n.attributes, name, a), withAttribute(rest, name, b)] : [n.attributes, withAttribute(rest, name, null)];
  }

  // The words
  /** The note whose word is being typed. */
  const typing = ref<number | null>(null), draft = shallowRef<string[]>([]);
  const preview = (text: string) => { try { draft.value = typed(text); } catch { draft.value = []; } };
  watch([() => desk.section, () => desk.channel, on, verse, voice], () => { typing.value = null; draft.value = []; });
  /** Another word has other phonemes, so what was moved in the old one goes away with it. */
  function fresh(source: string, file: File, changes: Change[]): Change[] {
    const notes = new Notes(source, file, { section: desk.section, track: desk.channel, bars: desk.barsOf(desk.section), ...(voice.value && { voice: voice.value }) }), all = notes.list();
    if (!all.some((n) => n.attributes.includes(OFFSETS))) return changes;
    const next = applied(source, changes), before = wordsOf(source, file, sung(), around()).notes, after = wordsOf(next, parse(next).file, sung(), around()).notes, gone = new Set<number>();
    all.forEach((n, i) => { if (n.attributes.includes(OFFSETS) && before[i]?.text !== after[i]?.text && !n.fragment && !gone.has(n.from)) { gone.add(n.from); notes.mark([n.at], { attributes: withAttribute(n.attributes, OFFSETS, null) }); } });
    return gone.size ? [...changes, ...notes.changes()] : changes;
  }
  const put = (at: number, text: string) => (source: string, file: File) => fresh(source, file, sing(source, file, sung(), around(), at, text));
  const along = (at: number, later: boolean) => (source: string, file: File) => fresh(source, file, shift(source, file, sung(), around(), at, later));
  /** All words from a note on, in a field with room. */
  async function many(at: number, edit: (change: ReturnType<typeof put>) => Promise<boolean>) {
    const now = words.value.notes.slice(at), end = now.findLastIndex((w) => w) + 1, value = now.slice(0, end).map((w) => w?.text ?? ".").join(" ");
    const count = (text: string) => { try { return typed(text).length; } catch { return -1; } };
    const v = await desk.ask({ title: t("singing.many"), text: t("singing.manyNote", { n: now.length }), ok: t("singing.put"), fields: [{ name: "words", label: t("singing.words"), value, kind: "lines" }], check: (all) => { const n = count(all.words); return n < 0 ? t("refused.word") : n > now.length ? t("refused.long", { detail: n - now.length }) : null; } });
    if (v && v.words.trim()) await edit(put(at, v.words));
  }

  function paint(c: CanvasRenderingContext2D, s: Seen, { zoom, row, hue, ink, high }: { zoom: number; row: number; /** Of what stands beside a note. */ hue: string; ink(n: WrittenNote): string; high: string }) {
    if (!on.value) return;
    const y = (pitch: number) => (127.5 - pitch) * row, all = heard.value;
    all.forEach(({ n, u }, i) => {
      const x = n.at.value * zoom, next = all[i + 1]?.n.at.value ?? Infinity, w = Math.min(next * zoom - x, Math.max(n.length.value * zoom, 60));
      if (x > s.x + s.width || x + Math.max(w, n.length.value * zoom) < s.x) return;
      const from = typing.value, coming = from !== null && draft.value.length > 1 && i >= from && i < from + draft.value.length ? draft.value[i - from] : undefined, own = words.value.notes[i], word = coming !== undefined ? { kind: coming.startsWith("_") ? "hold" : "unit", ...facesOf(coming) } : own;
      if (!word || word.kind === "skip") return;
      const middle = y(n.pitches.at(-1) ?? u.pitch), long = n.length.value * zoom;
      // A long word goes on beside its note, in the color of the screen.
      for (const [from, to, color] of [[0, Math.min(w, long), ink(n)], [long, w, hue]] as const) {
        if (to <= from) continue;
        c.save(); c.beginPath(); c.rect(x + from, middle - row / 2, to - from, row); c.clip();
        c.globalAlpha = coming ? 0.6 : 1; c.fillStyle = color;
        const text = word.kind === "hold" ? "-" : word.surface, say = (what: string, size: number, y: number) => { c.font = `600 ${size}px system-ui, sans-serif`; c.fillText(what, x + 4, y); };
        if (word.reading === null) say(text, 12, middle + 1); else { say(word.reading, 10, middle - 8); say(text, 12, middle + 6); }
        // It goes on with the letters of the note before.
        if (word.reading !== null && !text && !from) for (let dot = middle - row / 2 + 4; dot < middle + row / 2 - 4; dot += 4) c.fillRect(x + 1, dot, 1.5, 2);
        c.restore();
      }
    });
    c.save();
    c.lineJoin = "round"; c.lineCap = "round";
    const stroke = (points: { x: number; y: number }[], color: string) => { c.beginPath(); points.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); /* The dark edge keeps it apart from a note of the same color. */ c.lineWidth = 4; c.strokeStyle = "#0009"; c.stroke(); c.lineWidth = 2; c.strokeStyle = color; c.stroke(); };
    for (const { u } of all) {
      if ((u.at + u.length) * zoom < s.x || u.at * zoom > s.x + s.width || (!u.curve && !pitched.value)) continue;
      const parts = u.curve ? Math.max(2, Math.min(400, Math.ceil(u.length * zoom / 2))) : 1;
      c.globalAlpha = u.curve ? 1 : 0.4;
      stroke(Array.from({ length: parts + 1 }, (_, i) => ({ x: (u.at + (u.length * i) / parts) * zoom, y: y(u.pitch + valueAt(u.curve, i / parts)) })), "#ff8a1f");
    }
    c.globalAlpha = 1;
    if (line.value.length) stroke(line.value.map((p) => ({ x: p.x * zoom, y: y(p.y) })), high);
    if (wiped.value) { c.globalAlpha = 0.25; c.fillStyle = high; c.fillRect(wiped.value.from * zoom, s.y, Math.max(2, (wiped.value.to - wiped.value.from) * zoom), s.height); }
    c.restore();
  }
  return { on, tool, pitched, verse, verses, words, line, wiped, pen, wipe, lift, written, plain, bent, halves, typing, draft, preview, put, along, many, paint, under };
}
export type Singing = ReturnType<typeof useSinging>;
