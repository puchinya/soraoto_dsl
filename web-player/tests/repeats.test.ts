// Repeats bars, names them and takes both back, by hand and at random in every published song. `SEED=5 STEPS=300` for others.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { catalog } from "../scripts/songs.ts";
import { isDrums, partSlots } from "../src/edit/bars.ts";
import { Drums } from "../src/edit/drums.ts";
import { type Mark, type Where, drumMarks, dropBars, makeVariable, marksOf, phrases, putVariable, repeatBars, setTimes, unfold } from "../src/edit/repeats.ts";
import { Notes } from "../src/edit/notes.ts";
import { ownBar, writeOut } from "../src/edit/structure.ts";
import { type Change, Refused, patch } from "../src/edit/text.ts";
import { type Song, sectionsOf, writtenPart } from "../src/edit/tree.ts";

const marks = (source: string, where: Where): Mark[] => { const { file } = parse(source); const w = writtenPart(file, where.section, where.track)!; return isDrums(file, [w.section], w.pattern) ? drumMarks(new Drums(source, file, where)) : marksOf(partSlots(file, where.section, where.track, where.bars, where.voice)); };
const shown = (source: string, where: Where) => marks(source, where).map((m) => `${m.from}-${m.to} ${m.kind}${m.name ? ` ${m.name}` : ""} ${m.size}x${m.times}${m.depth ? ` in ${m.depth}` : ""}${m.lanes ? ` ${m.lanes}` : ""}`);
const song = (clip: string, more = "", bars = 8) => `track T { sound: SoraotoSynth }\n${more}section A ${bars} {\n  T {\n    ${clip}\n  }\n}\narrangement { A }\n`;
const events = (source: string, bar?: [number, number]) => {
  const { song, diagnostics } = compile(source, { catalog });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source);
  return song.tracks.map((t) => t.events.filter((e) => !bar || (e.start.value >= bar[0] && e.start.value < bar[1])).map((e) => `${e.start} ${e.duration} ${e.drum ?? e.pitch} ${e.velocity.toFixed(4)}`).sort());
};
const W: Where = { section: "A", track: "T", bars: 8 }, body = (s: string) => /T \{\n\s*([^]*?)\n\s*\}\n\}\narr/.exec(s)![1].replace(/\s+/g, " ");
const run = (source: string, f: (source: string, file: Song) => Change[]) => patch(source, f(source, parse(source).file));

test("marks name what repeats, how often, and the variable", () => {
  const riff = "let riff = { @4 c4 d e f | g a b c5 | }\n";
  assert.deepEqual(shown(song("@4 ( c4 | d4 | )*2 $riff*2 |", riff), W), ["0-4 repeat 2x2", "4-8 fragment riff 2x2"]);
  assert.deepEqual(shown(song("@4 c4 | %*3 | e4 | loop { $riff | }", riff), W), ["0-4 again 1x4", "5-8 loop 2x0", "5-7 fragment riff 2x1 in 1", "7-8 fragment riff 1x1 in 1"]);
  assert.deepEqual(shown(song("@16 Kick: ( x............... | )*8 Snare: ( x............... | )*8"), W), ["0-8 repeat 1x8"]);
  assert.deepEqual(shown(song("@16 Kick: ( x............... | )*8 Snare: ....x........... | _ |"), W), ["0-8 repeat 1x8 Kick"]);
  assert.deepEqual(shown(song("loop { @16 Kick: x............... | _ | Snare: _ | x............... | }"), W), ["0-8 loop 2x0"]);
  const groove = "let groove = drums { @16 Kick: x............... | _ | }\n";
  assert.deepEqual(shown(song("loop { $groove }", groove), W), ["0-8 loop 2x0", ...[0, 2, 4, 6].map((n) => `${n}-${n + 2} fragment groove 2x1 in 1`)]);
  assert.deepEqual(shown(song("$groove*2 | $groove | ( $groove | )*1", groove), W), ["0-4 fragment groove 2x2", "4-6 fragment groove 2x1", "6-8 fragment groove 2x1"]);
});

test("bars repeat, more often and less, and stand alone again", () => {
  const s = song("@4 c4 | d4 | e4 | f4 | g4 | a4 | b4 | c5 |"), two = run(s, (a, f) => repeatBars(a, f, W, 1, 1, 3));
  assert.equal(body(two), "@4 c4 | ( d4 | )*3 g4 | a4 | b4 | c5 |");
  const [m] = marks(two, W);
  assert.equal(body(run(two, (a, f) => setTimes(a, f, W, m, 2))), "@4 c4 | ( d4 | )*2 _ | g4 | a4 | b4 | c5 |");
  assert.equal(body(run(two, (a, f) => setTimes(a, f, W, m, 5))), "@4 c4 | ( d4 | )*5 b4 | c5 |");
  assert.equal(body(run(two, (a, f) => setTimes(a, f, W, m, "end"))), "@4 c4 | loop { d4 | }");
  assert.equal(body(run(two, (a, f) => unfold(a, f, W, m))), "@4 c4 | d4 | d4 | d4 | g4 | a4 | b4 | c5 |");
  assert.equal(body(run(two, (a, f) => dropBars(a, f, W, m))), "@4 c4 | _ | _ | _ | g4 | a4 | b4 | c5 |");
  assert.equal(body(run(song("@4 c4 | loop { d4 | e4 | }"), (a, f) => repeatBars(a, f, W, 0, 1, 3))), "@4 ( c4 | )*3 loop { d4 | e4 | }", "a loop goes on where one of its times begins");
  assert.throws(() => run(s, (a, f) => repeatBars(a, f, W, 6, 2, 2)), Refused);
});

test("bars become a variable, and it plays elsewhere", () => {
  const s = song("@8 !f c4:8 | d4:8 | e4:8 | f4:8 | g4:8 | a4:8 | b4:8 | c5:8 |"), named = run(s, (a, f) => makeVariable(a, f, W, 2, 2, "riff"));
  assert.match(named, /let riff = \{\n {2}@8 !f e4:8 \| f4:8 \|\n\}/);
  assert.equal(body(named), "@8 !f c4:8 | d4:8 | $riff | g4:8 | a4:8 | b4:8 | c5:8 |");
  assert.deepEqual(events(named), events(s));
  assert.deepEqual(phrases(parse(named).file, false), ["riff"]);
  const again = run(named, (a, f) => repeatBars(a, f, W, 2, 2, 3));
  assert.equal(body(again), "@8 !f c4:8 | d4:8 | $riff*3 |");
  assert.equal(body(run(again, (a, f) => setTimes(a, f, W, marks(a, W)[0], 2))), "@8 !f c4:8 | d4:8 | $riff*2 | _ | _ |");
  assert.equal(body(run(named, (a, f) => putVariable(a, f, W, 6, "riff"))), "@8 !f c4:8 | d4:8 | $riff | g4:8 | a4:8 | $riff |");
  assert.throws(() => run(named, (a, f) => makeVariable(a, f, W, 0, 1, "riff")), Refused, "the name is taken");
  assert.throws(() => run(named, (a, f) => putVariable(a, f, W, 7, "riff")), Refused, "it does not fit");
});

test("drums, too", () => {
  const s = song("@16 Kick: x...x...x...x... | % | % | x............... | Snare: ....x.......x... | %*3 | Hat: _ |", "", 4), w = { ...W, bars: 4 }, named = run(s, (a, f) => makeVariable(a, f, w, 0, 2, "groove"));
  assert.match(named, /let groove = drums \{\n {2}@16\n {2}Kick: x\.\.\.x\.\.\.x\.\.\.x\.\.\. \| % \|\n {2}Snare: /);
  assert.deepEqual(events(named), events(s));
  assert.deepEqual(shown(named, w).filter((m) => m.includes("groove")), ["0-2 fragment groove 2x1 Kick,Snare"]);
  const [m] = marks(named, w).filter((x) => x.name === "groove");
  assert.deepEqual(events(run(named, (a, f) => unfold(a, f, w, m))), events(s));
  const twice = run(named, (a, f) => putVariable(a, f, w, 2, "groove"));
  assert.deepEqual(shown(twice, w).filter((x) => x.includes("groove")), ["0-2 fragment groove 2x1 Kick,Snare", "2-4 fragment groove 2x1 Kick,Snare"]);
  assert.deepEqual(events(run(s, (a, f) => ownBar(a, f, w, 1))), events(s));
  assert.deepEqual(events(run(s, (a, f) => writeOut(a, f, w))), events(s));
  assert.deepEqual(events(run(s, (a, f) => repeatBars(a, f, w, 0, 1, "end")), [0, 16])[0].length, 24);
});

const SEED = Number(process.env.SEED ?? 1), STEPS = Number(process.env.STEPS ?? 24), folder = new URL("../public/songs/", import.meta.url);
const randomFrom = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
for (const name of readdirSync(folder).filter((f) => f.endsWith(".soraoto"))) test(name, () => {
  const source = readFileSync(new URL(name, folder), "utf8"), { file } = parse(source), { song } = compile(source, { catalog }), random = randomFrom(SEED + name.length * 77), pick = <T>(l: readonly T[]) => l[Math.floor(random() * l.length)];
  const clips = [...new Map(song.sections.map((s) => [s.name, s.bars]))].flatMap(([section, bars]) => song.tracks.flatMap((t) => { const w = sectionsOf(file).length ? writtenPart(file, section, t.name) : undefined; return w ? (w.pattern.items.some((i) => i.kind === "voice") ? w.pattern.items.flatMap((i) => (i.kind === "voice" ? [i.name.text] : [])) : [undefined]).map((voice) => ({ section, track: t.name, bars, ...(voice && { voice }) })) : []; }));
  const plays = (text: string) => { const made = compile(text, { catalog }), wrong = made.diagnostics.filter((d) => d.severity === "error"); return { wrong: wrong.map((d) => d.message), tracks: made.song.tracks.map((t) => t.events.map((e) => `${e.start} ${e.duration} ${e.drum ?? e.pitch}`).sort().join("|")) }; };
  const was = plays(source).tracks;
  let done = 0, refused = 0;
  for (let n = 0; n < STEPS; n++) {
    const where: Where = pick(clips), a = Math.floor(random() * where.bars), count = 1 + Math.floor(random() * Math.min(4, where.bars - a)), what = pick(["name", "name", "unfold", "own", "out"]);
    let next: string;
    try {
      const all = marks(source, where).filter((m) => !m.depth);
      if (what === "unfold" && !all.length) continue;
      next = run(source, (s, f) => (what === "name" ? makeVariable(s, f, where, a, count, "named") : what === "unfold" ? unfold(s, f, where, pick(all)) : what === "own" ? ownBar(s, f, where, a) : writeOut(s, f, where)));
    } catch (e) { if (!(e instanceof Refused)) throw e; refused++; continue; }
    const now = plays(next), label = `${what} ${JSON.stringify(where)} ${a} ${count}`;
    // The page takes an edit back that the compiler does not accept.
    if (now.wrong.length) { refused++; if (process.env.SHOW) console.log(label, now.wrong[0]); continue; }
    now.tracks.forEach((t, i) => assert.ok(t === was[i], `${label} changes ${song.tracks[i].name}`));
    done++;
  }
  console.log(name, done, "done", refused, "refused");
  assert.ok(done > refused, `${done} done, ${refused} refused`);
});

test("only later times of a repeat count as copies", () => {
  const notes = song("@4 ( c4:4 | d4:4 | )*2 e4:4 | %*2 | f4:4 |"), drums = song("@16 Kick: ( x............... | )*2 X............... | % |", "", 4);
  assert.deepEqual(new Notes(notes, parse(notes).file, W).list().map((n) => !!n.again), [false, false, true, true, false, true, true, false]);
  assert.deepEqual(new Drums(drums, parse(drums).file, { ...W, bars: 4 }).lanes[0].bars.map((b) => b?.again), [false, true, false, true]);
});
