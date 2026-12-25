// Edits every published song at random and checks that only what was meant changes. `SEED=5 STEPS=500` for other edits.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import type * as A from "../../engine/compiler/ast.ts";
import { type Song as Compiled, compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { type Ratio, ratio } from "../../engine/compiler/ratio.ts";
import { catalog } from "../scripts/songs.ts";
import { Chords } from "../src/edit/chords.ts";
import { Drums } from "../src/edit/drums.ts";
import { Notes, type WrittenNote } from "../src/edit/notes.ts";
import { type Change, Refused, patch, refuse } from "../src/edit/text.ts";
import { type Song, sectionsOf, writtenPart } from "../src/edit/tree.ts";

const SEED = Number(process.env.SEED ?? 1), STEPS = Number(process.env.STEPS ?? 200), DEEP = 12;
const folder = new URL("../public/songs/", import.meta.url), songs = readdirSync(folder).filter((f) => f.endsWith(".soraoto"));
const randomFrom = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const say = (n: Pick<WrittenNote, "at" | "length" | "pitches" | "sound" | "mark" | "strength" | "attributes">, at = n.at) => `${at} ${n.length} ${n.pitches.join(",")}${n.sound ?? ""} ${n.mark}${n.strength}${n.attributes}`;
const events = (song: Compiled) => song.tracks.map((t) => `${t.name}: ${t.events.map((e) => `${e.start} ${e.duration} ${"pitch" in e ? e.pitch : e.type === "Drum" ? e.drum : ""} ${e.velocity}`).join("|")}`);

for (const name of songs) test(name, () => {
  const source = readFileSync(new URL(name, folder), "utf8"), random = randomFrom(SEED + name.length * 1000), pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const file: Song = parse(source).file, song = compile(source, { catalog }).song, bars = new Map(song.sections.map((s) => [s.name, s.bars]));
  const clips = sectionsOf(file).filter((s) => bars.has(s.name.text)).flatMap((s) => song.tracks.flatMap((t) => { const w = writtenPart(file, s.name.text, t.name); return w ? [{ w, section: s.name.text, track: t.name, bars: bars.get(s.name.text)! }] : []; }));
  const voicesOf = (p: A.Pattern) => { const v = p.items.flatMap((i) => (i.kind === "voice" ? [i.name.text] : [])); return v.length ? v : [""]; };
  let done = 0, refused = 0;
  const check = (what: string, changes: Change[], range: A.Span, touched: (from: number) => boolean) => {
    const next = patch(source, changes);
    for (const c of changes) assert.ok(c.from >= range.from && c.to <= range.to, `${what} changes ${JSON.stringify(source.slice(c.from, c.to))} outside its range`);
    const back = parse(next);
    assert.deepEqual(back.diagnostics.map((d) => d.message), [], `${what}: ${JSON.stringify(changes)}`);
    if (done % Math.ceil(STEPS / DEEP) === 0) {
      // The compiler sees the same notes on every track that does not play the changed text.
      const made = compile(next, { catalog }), old = events(song), now = events(made.song);
      const wrong = made.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
      // A guitar cannot play every note. The page takes such an edit back.
      if (wrong.length && wrong.every((m) => /strings?$/.test(m))) return refuse("mistake", wrong[0]);
      assert.deepEqual(wrong, [], what);
      song.tracks.forEach((t, i) => { if (!t.events.some((e) => e.sources.some((s) => touched(s.from)))) assert.ok(now[i] === old[i], `${what} changes ${t.name}`); });
    }
    return { next, file: back.file };
  };
  for (let n = 0; n < STEPS; n++) {
    const clip = pick(clips), { w, section, track } = clip;
    if (w.pattern.lanes) {
      const drums = new Drums(source, file, clip), lane = pick(drums.lanes), bar = Math.floor(random() * clip.bars), step = Math.floor(random() * drums.steps), was = lane.bars[bar];
      if (!was) continue;
      const cell = pick([".", "x", "X", "g"].filter((c) => c !== was.cells[step])), changes = drums.set(lane.name, bar, step, cell), what = `${section}.${track} ${lane.name} ${bar + 1}:${step} ${cell}`;
      const { next, file: after } = check(what, changes, w.pattern, (from) => from >= w.pattern.from && from < w.pattern.to);
      const again = new Drums(next, after, clip);
      drums.lanes.forEach((l, i) => l.bars.forEach((b, k) => { const expected = b && l.name === lane.name && again.lanes[i].bars[k]!.shared && k === bar ? b.cells.slice(0, step) + cell + b.cells.slice(step + 1) : undefined; if (expected !== undefined) assert.equal(again.lanes[i].bars[k]!.cells, expected, what); else if (l.name !== lane.name || was.shared === 1) assert.equal(again.lanes[i].bars[k]?.cells, b?.cells, what); }));
      done++;
      continue;
    }
    const where = { section, track, bars: clip.bars, voice: pick(voicesOf(w.pattern)) }, notes = new Notes(source, file, where), list = notes.list(), note = pick(list), size = notes.size, end = size.times(ratio(clip.bars));
    if (!note) continue;
    const grid = ratio(1, pick([1, 2, 4, 3])), start = (x: WrittenNote) => x.at, stop = (x: WrittenNote) => x.at.plus(x.length);
    const pitch = note.pitches.length ? pick(note.pitches) : undefined, op = pick(["add", "remove", "up", "octave", "shift", "resize", "strength", "copy"]);
    let expected: string[] | undefined, zone: [Ratio, Ratio] = [start(note), stop(note)], what = `${section}.${track}${where.voice && `.${where.voice}`} ${op} ${say(note)}`;
    const others = (from: Ratio, to: Ratio, gone: (x: WrittenNote) => boolean) => list.filter((x) => !gone(x)).flatMap((x) => (start(x).compare(from) >= 0 && start(x).compare(to) < 0 ? [] : start(x).compare(from) < 0 && stop(x).compare(from) > 0 ? [say({ ...x, length: from.minus(start(x)) })] : [say(x)]));
    try {
      if (op === "add") {
        const at = grid.times(ratio(Math.floor(random() * end.over(grid).floor()))), length = grid.times(ratio(1 + Math.floor(random() * 6))), p = 40 + Math.floor(random() * 40), there = list.find((x) => x.at.compare(at) === 0);
        what += ` at ${at} ${length} ${p}`;
        notes.add(at, length, p);
        zone = [at, at.plus(length)];
        expected = there ? list.map((x) => (x === there ? say({ ...x, pitches: [...x.pitches, p].sort((a, b) => a - b) }) : say(x))) : [...others(...zone, () => false), say({ at, length, pitches: [p], mark: "", strength: "", attributes: "" })];
      } else if (op === "remove") { notes.remove([{ at: note.at, pitch }]); expected = list.flatMap((x) => (x !== note ? [say(x)] : note.pitches.length > 1 ? [say({ ...x, pitches: x.pitches.filter((p) => p !== pitch) })] : [])); }
      else if (op === "up" || op === "octave") { const by = op === "up" ? pick([-3, -1, 1, 2, 5]) : pick([12, -12]); what += ` ${by}`; notes.move([{ at: note.at, pitch }], ratio(0), by); expected = list.map((x) => (x === note ? say({ ...x, pitches: x.pitches.map((p) => (p === pitch ? p + by : p)).sort((a, b) => a - b) }) : say(x))); }
      else if (op === "shift" || op === "copy") {
        const by = grid.times(ratio(pick([-8, -4, -2, -1, 1, 2, 3, 8]))), to = note.at.plus(by), there = list.find((x) => x !== note && x.at.compare(to) === 0);
        what += ` by ${by}`;
        notes.move([{ at: note.at }], by, 0, op === "copy");
        zone = [to, to.plus(note.length)];
        if (!there) expected = [...others(...zone, (x) => op === "shift" && x === note), say(note, to)];
      } else if (op === "resize") { const by = grid.times(ratio(pick([-2, -1, 1, 2, 4, 9]))); what += ` by ${by}`; notes.resize([note.at], by); zone = [note.at, note.at.plus(note.length).plus(by)]; expected = [...others(...zone, (x) => x === note), say({ ...note, length: note.length.plus(by) })]; }
      else { const strength = pick(["!f", "!pp", "!0.42", ""]); notes.mark([note.at], { strength }); expected = list.map((x) => (x === note ? say({ ...x, strength }) : say(x))); }
      const slots = notes.slots.map((s) => s.bar), changes = notes.changes(), spans = slots.flatMap((b) => (b && changes.some((c) => c.from >= b.from && c.to <= b.to) ? [b] : []));
      const { next, file: after } = check(what, changes, { from: 0, to: source.length }, (from) => (from >= w.pattern.from && from < w.pattern.to) || spans.some((b) => from >= b.from && from < b.to));
      for (const c of changes) assert.ok(spans.some((b) => c.from >= b.from && c.to <= b.to), `${what} changes something outside the bars`);
      // A bar that repeats changes everywhere, so only bars that stand once are compared as a whole.
      const once = new Set(spans).size === spans.length;
      if (expected && once) assert.deepEqual(new Notes(next, after, where).list().map((x) => say(x)).sort(), expected.sort(), `${what}\n${changes.map((c) => `${source.slice(c.from, c.to)} => ${c.text}`).join("\n")}`);
      assert.deepEqual([...source.matchAll(/\/\/.*|\/\*[^]*?\*\//g)].map((m) => m[0]), [...next.matchAll(/\/\/.*|\/\*[^]*?\*\//g)].map((m) => m[0]), what);
      done++;
    } catch (e) { if (!(e instanceof Refused)) throw e; refused++; }
  }
  for (const s of sectionsOf(file)) if (bars.has(s.name.text)) {
    const chords = new Chords(source, file, s.name.text, bars.get(s.name.text)!), bar = Math.floor(random() * chords.bars.length);
    if (chords.bars[bar]?.shared !== 1) continue;
    const next = patch(source, chords.set(bar, "Em7 A7")), again = new Chords(next, parse(next).file, s.name.text, chords.bars.length);
    assert.deepEqual(again.bars.map((b) => b?.items), chords.bars.map((b, i) => (i === bar ? ["Em7", "A7"] : b?.items)));
  }
  assert.ok(done > refused * 2, `${done} done, ${refused} refused`);
});
