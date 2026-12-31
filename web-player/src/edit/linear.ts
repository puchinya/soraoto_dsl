// Takes the audio of linear tracks along when the order or the length of the sections changes (spec §41.1).
import type * as A from "../../../engine/compiler/ast.ts";
import { type Ratio, ZERO } from "../../../engine/compiler/ratio.ts";
import type { Clip, Song } from "../../../engine/compiler/song.ts";
import { beatsOf } from "../core/timing.ts";
import { clipsIn, lengthText } from "./audio.ts";
import { type Setting, clipText, cut } from "./clips.ts";
import { barAt, songGround } from "./ground.ts";
import { type Row, clipsOfTake, compChange, flattened, listOf, rowsIn, takesIn, tidy } from "./takes.ts";
import { type Change, append, indent, patch, refuse, replace, strike, textOf } from "./text.ts";
import { type Song as File, channelOf, channelsOf, partIn, sectionsOf, songPart, walk } from "./tree.ts";

/** A song before or after an edit. */
export interface Version { source: string; file: File; song: Song }
/** For each section that plays now, the number of the one that it was. A new one has none. */
export type Origins = readonly (number | undefined)[];
/** What was between two places, and how far it goes. `by` is null for what is no longer in the song. */
interface Stretch { from: Ratio; to: Ratio; by: Ratio | null }
export interface Carried { changes: Change[]; /** Clips that have another place. */ moved: number; /** Clips that are no longer in the song, or not all of them. */ gone: number }

/** Without anything better, the first time that a section played is the first time that it plays now. */
const byName = (was: Song, now: Song): Origins => now.sections.map((s) => { const i = was.sections.findIndex((x) => x.name === s.name && x.occurrence === s.occurrence); return i < 0 ? undefined : i; });
/** Whether the sections play at the same places with the same bars. */
export function sameBars(was: Song, now: Song): boolean {
  // Other names at the same places are the same sections with another name.
  const names = was.sections.map((s) => s.name), next = now.sections.map((s) => s.name);
  if (names.join() !== next.join() && names.toSorted().join() === next.toSorted().join()) return false;
  if (was.sections.length !== now.sections.length || was.end.compare(now.end) || was.sections.some((s, i) => s.start.compare(now.sections[i].start) || s.end.compare(now.sections[i].end) || s.bars !== now.sections[i].bars)) return false;
  const meters = (s: Song) => s.meters.map((m) => `${m.at} ${m.numerator}/${m.denominator}`).join();
  return meters(was) === meters(now);
}
function stretches(was: Song, now: Song, origins: Origins): Stretch[] {
  const to = new Map<number, number>(), out: Stretch[] = [];
  origins.forEach((from, i) => { if (from !== undefined && !to.has(from) && was.sections[from]?.name === now.sections[i].name) to.set(from, i); });
  const add = (s: Stretch) => { const last = out.at(-1); if (s.from.compare(s.to) >= 0) return; if (last && (last.by && s.by ? !last.by.compare(s.by) : last.by === s.by)) last.to = s.to; else out.push(s); };
  was.sections.forEach((s, i) => {
    const next = to.has(i) ? now.sections[to.get(i)!] : null, stays = next && s.start.plus(next.end.minus(next.start)), kept = stays && stays.compare(s.end) < 0 ? stays : s.end;
    if (next) add({ from: s.start, to: kept, by: next.start.minus(s.start) });
    if (!next || kept.compare(s.end) < 0) add({ from: next ? kept : s.start, to: s.end, by: null });
  });
  return out;
}

/** The changes of the new text that bring the audio of all linear tracks to where it belongs. With `stay` it keeps its beats from the start of the song. */
export function carried(was: Version, now: Version, origins?: Origins, stay = false): Carried {
  const none: Carried = { changes: [], moved: 0, gone: 0 }, names = channelsOf(was.file).flatMap((c) => (c.kind === "track" && songPart(was.file, c.name.text) ? [c.name.text] : []));
  if (!names.length || !was.song.sections.length || !now.song.sections.length || (sameBars(was.song, now.song) && !origins)) return none;
  const whole = [{ from: was.song.sections[0].start, to: was.song.end, by: ZERO }], known = origins?.length === now.song.sections.length ? origins : byName(was.song, now.song), parts = stay ? whole : stretches(was.song, now.song, known);
  if (sameBars(was.song, now.song) && parts.length === 1 && parts[0].by?.n === 0) return none;
  const old = songGround(was.song), next = songGround(now.song), place = (at: Ratio) => { const x = at.minus(now.song.start); return next.text(x.n < 0 ? ZERO : x); }, end = stay ? ZERO : now.song.end.minus(was.song.end);
  /** What lies before the first section or sounds on after the last one goes with that. */
  const partAt = (at: Ratio) => parts[Math.max(0, parts.findLastIndex((p) => p.from.compare(at) <= 0))], spots = parts.slice(1).map((p) => p.from);
  const out: Carried = { changes: [], moved: 0, gone: 0 };

  for (const name of names) {
    const before = songPart(was.file, name), after = songPart(now.file, name), track = was.song.tracks.find((t) => t.name === name);
    if (!before || !after) continue;
    const move = (list: readonly A.Clip[], now_: readonly A.Clip[], sounds: readonly Clip[]) => list.forEach((node, n) => {
      const to = now_[n], text = to && textOf(now.source, to), c = sounds.find((x) => x.sources[0].from === node.from), from = old.place(node.at.text)?.plus(was.song.start);
      if (!to || !from) return;
      const write = (texts: readonly string[]) => { const all = texts.join(`\n${indent(now.source, to.from)}`); if (!texts.length) out.changes.push(...strike(now.source, to)); else if (all !== text) out.changes.push(...replace(to, all)); };
      if (from.compare(was.song.end) >= 0 || !c) {
        // Nobody knows how long a clip is that is not heard.
        const by = from.compare(was.song.end) >= 0 ? end : partAt(from).by;
        if (by?.n !== 0) out[by ? "moved" : "gone"]++;
        write(by ? [clipText(text, place(from.plus(by)), [])] : []);
        return;
      }
      const pieces = cut(was.song, { n, at: from, beats: beatsOf(was.song, c), sounds: c }, spots).map((p) => ({ p, by: partAt(p.at).by })), kept = pieces.filter((x) => x.by);
      if (kept.length < pieces.length) out.gone++;
      if (kept.some((x) => x.by!.n)) out.moved++;
      write(kept.map(({ p, by }) => {
        const at = p.at.plus(by!), size = (g: typeof old, song: Song, x: Ratio) => g.bars[barAt(g.bars, x.minus(song.start).value)].size, settings: Setting[] = [...p.settings];
        // A length in bars is another one where the bars are others.
        if (c.length && !settings.some(([key]) => key === "length") && size(old, was.song, p.at).compare(size(next, now.song, at))) settings.push(["length", lengthText(c.length)]);
        return clipText(text, place(at), settings);
      }));
    });
    move(clipsIn(before), clipsIn(after), track?.clips ?? []);
    const a = takesIn(before), b = takesIn(after), comp = track?.comps[0];
    if (!a || !b) continue;
    listOf(a).forEach((take, i) => { const to = listOf(b)[i]; if (to) move(clipsOfTake(take), clipsOfTake(to), comp?.takes.find((t) => t.name === take.name.text)?.clips ?? []); });
    const rows = rowsIn(a, old.place).map((r) => ({ ...r, at: r.at.plus(was.song.start) })), lines = rowsAfter(rows, parts).map((r) => ({ ...r, at: r.at.minus(now.song.start) })), start = lines[0]?.at;
    if (start) out.changes.push(...compChange(now.source, b, tidy(start.n > 0 ? [{ at: ZERO, take: null }, ...lines] : lines), next.text).filter((c) => now.source.slice(c.from, c.to).replace(/\s+/g, " ") !== c.text.replace(/\s+/g, " ")));
  }
  return out;
}
/** What is heard of the takes, along the new order. What is new is silent. */
function rowsAfter(rows: readonly Row[], parts: readonly Stretch[]): Row[] {
  const out: Row[] = [];
  let end: Ratio | null = null;
  for (const p of parts.filter((x) => x.by).sort((a, b) => a.from.plus(a.by!).compare(b.from.plus(b.by!)))) {
    const first = p === parts[0], from = first && rows[0].at.compare(p.from) < 0 ? rows[0].at : p.from, begin = from.plus(p.by!), last = rows.findLast((r) => r.at.compare(from) <= 0);
    if (end && end.compare(begin) < 0) out.push({ at: end, take: null });
    out.push({ at: begin, take: last?.take ?? null }, ...rows.filter((r) => r.at.compare(from) > 0 && r.at.compare(p.to) < 0).map((r) => ({ at: r.at.plus(p.by!), take: r.take })));
    end = p.to.plus(p.by!);
  }
  return out;
}

/** An audio track of the sections as one with places of the song. It sounds the same. */
export interface Linear { changes: Change[]; /** Takes that are not heard, and clips of sections that nobody plays. They are no longer in the song. */ takes: number; clips: number; /** The takes became clips. */ flat: boolean }
export function linearized({ source, file, song }: Version, name: string): Linear {
  const t = song.tracks.find((x) => x.name === name) ?? refuse("gone"), ground = songGround(song), place = (at: Ratio) => ground.text(at.minus(song.start)), nodes = new Map<number, A.Clip>(), rows = new Map<number, A.CompRow>();
  walk(file, (n) => { if (n.kind === "clip") nodes.set(n.from, n as never); if (n.kind === "row") rows.set(n.from, n as never); });
  const known = (c: Clip) => (c.sources[0].file === song.tracks[0].sources[0].file && nodes.has(c.sources[0].from) ? nodes.get(c.sources[0].from)! : refuse("copied")), text = (c: Clip) => textOf(source, known(c));
  const heard = song.sections.map((s) => { const here = (at: Ratio) => at.compare(s.start) >= 0 && at.compare(s.end) < 0; return { s, clips: t.clips.filter((c) => here(c.start)), comps: t.comps.filter((c) => c.rows.length && here(c.rows[0].at)) }; }).filter((x) => x.clips.length || x.comps.length);
  const lines: string[] = [], one = heard.length === 1 && heard[0].comps.length === 1 ? heard[0].comps[0] : undefined, used = new Set<number>();
  let takes = "", spare = 0;
  for (const { s, clips, comps } of heard) {
    for (const c of clips) { lines.push(clipText(text(c), place(c.start), [])); used.add(c.sources[0].from); }
    for (const c of comps) {
      c.takes.forEach((x) => x.clips.forEach((y) => used.add(known(y).from)));
      if (!one) lines.push(...flattened(song, s.start, c, text, (at) => place(s.start.plus(at))));
    }
  }
  const parts = sectionsOf(file).flatMap((s) => partIn(s, name) ?? []);
  if (one) {
    const block = parts.map(takesIn).find((x) => x && x.from <= one.sources[0].from && x.to >= one.sources[0].to) ?? refuse("copied"), at = (from: number, node: { at: A.Word } | undefined, to: Ratio) => { if (!node) return refuse("copied"); return { from: node.at.from - block.from, to: node.at.to - block.from, text: place(to) }; };
    takes = patch(textOf(source, block), [...one.takes.flatMap((x) => x.clips).map((c) => at(c.sources[0].from, known(c), c.start)), ...one.rows.map((r) => at(r.source.from, rows.get(r.source.from), r.at))]);
  } else for (const p of parts) { const all = takesIn(p); if (all && clipsIn(p).length + listOf(all).flatMap(clipsOfTake).length) { const heardTakes = new Set(rowsIn(all, () => ZERO).map((r) => r.take)); if (listOf(all).some((x) => clipsOfTake(x).some((c) => used.has(c.from)))) spare += listOf(all).filter((x) => !heardTakes.has(x.name.text)).length; } }
  // What a section keeps only for itself is not heard anywhere.
  const lost = parts.flatMap((p) => { const all = takesIn(p); return [...clipsIn(p), ...(all ? listOf(all).flatMap(clipsOfTake) : [])]; }).filter((c) => !used.has(c.from)).length;
  const body = [...(lines.length || !takes ? [lines.length ? `audio {\n${lines.map((l) => `  ${l.replaceAll("\n", "\n  ")}`).join("\n")}\n}` : "audio {\n}"] : []), ...(takes ? [takes] : [])].join("\n");
  return { changes: [...parts.flatMap((p) => strike(source, p)), ...append(source, channelOf(file, name), body)], takes: spare, clips: lost, flat: !one && heard.some((x) => x.comps.length) };
}
/** Whether a track sounds the same in two songs. */
export function sameSound(a: Song, b: Song, name: string): boolean {
  const all = (song: Song) => { const t = song.tracks.find((x) => x.name === name), at = (r: Ratio) => `${r.minus(song.start)}`, clip = ({ start, length, sources: _, sourceTempo, fadeIn, fadeOut, warp, ...c }: Clip) => JSON.stringify([at(start), `${length ?? ""}`, sourceTempo?.bpm, fadeIn && [fadeIn.seconds, fadeIn.curve], fadeOut && [fadeOut.seconds, fadeOut.curve], warp?.map((w) => JSON.stringify(w, (k, v) => (k === "sources" || k === "source" ? undefined : v))), { ...c, audio: c.audio.sha256 }]); return JSON.stringify([(t?.clips ?? []).map(clip).sort(), (t?.comps ?? []).map((c) => [c.takes.map((x) => [x.name, x.clips.map(clip)]), c.rows.map((r) => [at(r.at), r.take]), c.crossfade])]); };
  return all(a) === all(b);
}
