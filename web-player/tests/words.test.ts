// Words that follow their notes, and words that are typed on them.
import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { type Ratio, ratio } from "../../engine/compiler/ratio.ts";
import { catalog } from "../scripts/songs.ts";
import { Notes } from "../src/edit/notes.ts";
import { type Change, Refused, patch } from "../src/edit/text.ts";
import { type Around, type Sung, shift, sing, typed, versesOf, wordsOf } from "../src/edit/words.ts";

const HEAD = "tempo: 120\nmeter: 4/4\ntrack V { sound: SoraotoSynth.vocal_ah performance: vocal }\n", at = (n: number, d = 1): Ratio => ratio(n, d);
const song = (body: string, more = "") => `${HEAD}${more}${body}\n`;
const around = (bars: number, language = "ja"): Around => ({ bars: () => bars, language });
/** What each sung note says, as the compiler sees it. */
function sung(source: string, verse = 1, track = "V") {
  const { song: made, diagnostics } = compile(source.includes("arrangement") ? source : `${source}arrangement { A${verse > 1 ? `(lyrics: ${verse})` : ""} }`, { catalog });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error").map((d) => d.message), [], source);
  return made.tracks.find((t) => t.name === track)!.events.map((e) => (e.lyric ? (e.lyric.index ? "-" : e.lyric.surface || `{${e.lyric.reading}}`) : ".")).join(" ");
}
interface Options { bars?: number; voice?: string; section?: string; language?: string }
function edit(source: string, run: (n: Notes) => Notes, { bars = 1, voice, section = "A", language }: Options = {}) { const changes = run(new Notes(source, parse(source).file, { section, track: "V", bars, ...(voice && { voice }), around: around(bars, language) })).changes(); return patch(source, changes); }
function put(source: string, make: (source: string, file: ReturnType<typeof parse>["file"], where: Sung, a: Around) => Change[], { bars = 1, voice, section = "A", language }: Options = {}, verse = 1) { return patch(source, make(source, parse(source).file, { section, track: "V", verse, ...(voice && { voice }) }, around(bars, language))); }
const refused = (reason: string) => (e: unknown) => e instanceof Refused && e.reason === reason;
const FOUR = song('section A 1 { V { @4 c4 d e f | } V.lyrics { "き み/の|" "こ" } }');

test("words go with their notes", () => {
  assert.equal(sung(FOUR), "き み の こ");
  const gone = edit(FOUR, (n) => n.remove([{ at: at(1) }]));
  assert.equal(sung(gone), "き の こ");
  assert.ok(gone.includes('"き/の|" "こ"'), gone);
  assert.equal(sung(edit(FOUR, (n) => n.move([{ at: at(0) }], at(0), 2))), "き み の こ");
  assert.equal(edit(FOUR, (n) => n.move([{ at: at(0) }], at(0), 2)).includes('"き み/の|" "こ"'), true);
  assert.equal(sung(edit(FOUR, (n) => n.resize([at(3)], at(-1, 2)))), "き み の こ");
  // The first note goes behind the second one.
  assert.equal(sung(edit(song('section A 1 { V { @8 c4 _ d _ _ _ e f | } V.lyrics { "きみのこ" } }'), (n) => n.move([{ at: at(0) }], at(2), 0))), "み き の こ");
});
test("a new note sings the first word of the language", () => {
  const two = song('section A 1 { V { @4 c4 _ e f | } V.lyrics { "きみの" } }');
  assert.equal(sung(edit(two, (n) => n.add(at(1), at(1), 62))), "き ら み の");
  assert.equal(sung(edit(song('section A 1 { V { @4 c4 _ e f | } V.lyrics { "Hel lo, / world" } }'), (n) => n.add(at(1), at(1), 62), { language: "en" })), "Hel la lo, world");
  assert.equal(sung(edit(two, (n) => n.add(at(1), at(1), 62, "", "そ"))), "き そ み の");
  assert.equal(sung(edit(two, (n) => n.move([{ at: at(0) }], at(1), 0, true))), "き き み の");
  assert.equal(sung(edit(song('section A 1 { V { @4 c4 _ e f | } V.lyrics { alignment: prefix "き" } }'), (n) => n.add(at(1), at(1), 62))), "き . . .");
});
test("a note of a chord does not change the words", () => assert.equal(sung(edit(FOUR, (n) => n.add(at(1), at(1), 74))), "き み み の こ"));
test("a held note", () => {
  const held = song('section A 1 { V { @4 c4 d e f | } V.lyrics { "き み _ の" } }');
  assert.equal(sung(edit(held, (n) => n.remove([{ at: at(1) }]))), "き - の");
  assert.equal(sung(edit(song('section A 1 { V { @4 c4 d e f | } V.lyrics { "き _ み の" } }'), (n) => n.remove([{ at: at(0) }]))), "ら み の");
  assert.equal(sung(edit(FOUR, (n) => n.split(at(1), at(3, 2), ["", ""]))), "き み - の こ");
  assert.equal(sung(edit(song('section A 1 { V { @4 c4 d e f | } V.lyrics { "き . み の" } }'), (n) => n.split(at(1), at(3, 2), ["", ""]))), "き . . み の");
});
test("bars that repeat, verses, voices, fragments and a pickup", () => {
  const twice = song('section A 2 { V { ( @4 c4 _ e f | )*2 } V.lyrics { "あいう" "かきく" } V.lyrics 2 { "さしす たちつ" } }'), more = edit(twice, (n) => n.add(at(1), at(1), 62), { bars: 2 });
  assert.equal(sung(more), "あ ら い う か ら き く");
  assert.equal(sung(more, 2), "さ ら し す た ら ち つ");
  assert.equal(sung(edit(twice, (n) => n.remove([{ at: at(2) }]), { bars: 2 })), "あ う か く");
  const loop = song('section A 2 { V { loop { @4 c4 _ e f | } } V.lyrics { "あいうかきく" } }');
  assert.equal(sung(edit(loop, (n) => n.add(at(1), at(1), 62), { bars: 2 })), "あ ら い う か ら き く");
  const voices = song('section A 1 { V { voice hi { @4 c5 d e f | } voice lo { @2 c4 e | } } V.lyrics { voice: hi "あいうえ" } V.lyrics { voice: lo "かき" } }'), next = edit(voices, (n) => n.remove([{ at: at(1) }]), { voice: "hi" });
  assert.ok(next.includes('voice: hi "あうえ"') && next.includes('voice: lo "かき"'), next);
  const early = song('section I 1 { V { c4 | } }\nsection A 1 { V { pickup { @8 g3 b } @4 c4 d e f | } V.lyrics { "あの きみのこ" } }\narrangement { I A }');
  assert.ok(edit(early, (n) => n.remove([{ at: at(0) }])).includes('"あの みのこ"'));
  const inline = song('section A 1 { V { @4 $two e4 f | } V.lyrics { "きみのこ" } }', "let two = { @4 c4 d }\n");
  assert.equal(sung(edit(inline, (n) => n.remove([{ at: at(2) }]))), "き み こ");
});
test("sections that share notes or words", () => {
  const bars = 'let line = { @4 c4 _ e f | }\n', shared = song('section A 1 { V { $line } V.lyrics { "あいう" } }\nsection B 1 { V { $line } V.lyrics { "かきく" } }\narrangement { A B }', bars);
  assert.equal(sung(edit(shared, (n) => n.add(at(1), at(1), 62))), "あ ら い う か ら き く");
  const same = song('section A 1 { V { @4 c4 _ e f | } V.lyrics { $w } }\nsection B 1 { V { @4 c4 _ e f | } V.lyrics { $w } }\narrangement { A B }', 'let w = lyrics { "あいう" }\n');
  assert.throws(() => edit(same, (n) => n.add(at(1), at(1), 62)), refused("words"));
  assert.equal(sung(put(same, (...a) => sing(...a, 1, "き"))), "あ き う あ き う");
  assert.throws(() => put(song('section A 1 { V { @4 c4 _ e f | } V.lyrics { alignment: prefix $w } }\nsection B 1 { V { @4 c4 _ _ f | } V.lyrics { $w } }\narrangement { A B }', 'let w = lyrics { "あい" }\n'), (...a) => sing(...a, 2, "き")), refused("words"));
});
test("typing on a note", () => {
  assert.deepEqual(typed("きゃっと-ら"), ["きゃ", "っ", "と", "_", "ら"]);
  assert.deepEqual(typed("a-b lo/ |今日{きょう} - ."), ["a-b", "lo/|", "今日{きょう}", "_", "."]);
  assert.equal(sung(put(FOUR, (...a) => sing(...a, 1, "そら"))), "き そ ら こ");
  assert.equal(sung(put(FOUR, (...a) => sing(...a, 2, "-"))), "き み - こ");
  assert.ok(put(FOUR, (...a) => sing(...a, 1, "み/")).includes('"き み/の|" "こ"'));
  assert.ok(put(FOUR, (...a) => sing(...a, 1, "み")).includes('"き みの|" "こ"'));
  assert.equal(sung(put(FOUR, (...a) => sing(...a, 1, ""))), "き . の こ");
  assert.equal(sung(put(FOUR, (...a) => sing(...a, 0, '"\\'))).split(" ")[0], '"\\');
  assert.throws(() => put(FOUR, (...a) => sing(...a, 2, "あいう")), refused("long"));
  assert.throws(() => put(FOUR, (...a) => sing(...a, 0, "-")), refused("hold"));
  assert.throws(() => put(FOUR, (...a) => sing(...a, 0, "{")), refused("word"));
  const short = song('section A 1 { V { @4 c4 d e f | } V.lyrics { alignment: prefix "き" } }');
  assert.equal(sung(put(short, (...a) => sing(...a, 2, "の"))), "き . の .");
});
test("the first words of a part", () => {
  const none = song("section A 2 { V { @4 c4 d e f | c4:4 | } }"), ja = put(none, (...a) => sing(...a, 1, "きみ"), { bars: 2 });
  assert.equal(sung(ja), "ら き み ら ら");
  assert.ok(ja.includes('V.lyrics { "らきみら" "ら" }'), ja);
  assert.equal(sung(put(none, (...a) => sing(...a, 1, "Hel lo"), { bars: 2, language: "en" })), "la Hel lo la la");
  assert.equal(sung(put(ja, (...a) => sing(...a, 0, "そ"), { bars: 2 }, 2), 2), "そ ら ら ら ら");
  const voices = song("section A 1 { V { voice hi { @2 c5 d | } voice lo { @1 c4 | } } }");
  assert.ok(put(voices, (...a) => sing(...a, 0, "き"), { voice: "hi" }).includes('V.lyrics { voice: hi "きら" }'));
});
test("moving words along", () => {
  assert.equal(sung(put(FOUR, (...a) => shift(...a, 1, true))), "き ら み の");
  assert.equal(sung(put(FOUR, (...a) => shift(...a, 1, false))), "き の こ ら");
});
test("what the page shows", () => {
  const source = song('section A 1 { V { @4 c4 d e f | } V.lyrics { "今日{きょう} _ ." } V.lyrics 3 { alignment: prefix "a" } }'), { file } = parse(source), all = wordsOf(source.replace('" }', ' あ" }'), parse(source.replace('" }', ' あ" }')).file, { section: "A", track: "V" }, around(1));
  assert.deepEqual(all.notes, [{ kind: "unit", text: "今日{きょう}", surface: "今日", reading: "きょう", marks: "" }, { kind: "hold", text: "-", surface: "", reading: null, marks: "" }, { kind: "skip", text: ".", surface: "", reading: null, marks: "" }, { kind: "unit", text: "あ", surface: "あ", reading: null, marks: "" }]);
  assert.deepEqual(versesOf(file, { section: "A", track: "V" }), [1, 3]);
  assert.equal(wordsOf(source, file, { section: "A", track: "V", verse: 3 }, around(1)).notes[1], null);
  const free = song('section A 1 { V { @4 c4 | free { 1.2 d4 1/8 } } V.lyrics { "あい" } }');
  assert.equal(wordsOf(free, parse(free).file, { section: "A", track: "V" }, around(1)).known, false);
  assert.throws(() => put(free, (...a) => sing(...a, 0, "き")), refused("cannot"));
});
test("comments and other lines stay", () => {
  const source = song('section A 1 {\n  V { @4 c4 d e f | }\n  V.lyrics { // first line\n    "きみ" // two\n    "のこ" // more\n  }\n}');
  assert.equal(edit(source, (n) => n.remove([{ at: at(3) }])), source.replace("e f |", "e _ |").replace('"のこ"', '"の"'));
});
test("random edits never move a word to another note", () => {
  let seed = 7;
  const random = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; }, names = [..."あいうえおかきくけこさしすせそたちつてと"];
  let source = song(`section A 5 { V { @4 ${Array.from({ length: 5 }, (_, b) => ["c4", "d4", "e4", "f4"].map((x) => (b % 2 ? `${x}:1/2 _:1/2` : x)).join(" ")).join(" | ")} | } V.lyrics { "${names.slice(0, 12).join("")}" "${names.slice(12).join(" ")}" } }`);
  const list = () => { const { file } = parse(source), notes = new Notes(source, file, { section: "A", track: "V", bars: 5 }).list(), { notes: words } = wordsOf(source, file, { section: "A", track: "V" }, around(5)); assert.equal(notes.length, words.length); return notes.map((n, i) => ({ n, word: words[i]?.kind === "hold" ? "-" : words[i]?.surface || words[i]?.reading || undefined })); };
  let done = 0;
  for (let i = 0; i < 250; i++) {
    const all = list();
    if (!all.length) break;
    const one = all[random(all.length)], kind = random(5), by = at(random(9) - 4, 2), free = at(random(40), 2);
    let next: string;
    try { next = edit(source, (n) => (kind === 0 ? n.add(free, at(1, 2), 80) : kind === 1 && all.length > 8 ? n.remove([{ at: one.n.at }]) : kind === 2 ? n.move([{ at: one.n.at }], by, 0) : kind === 3 ? n.resize([one.n.at], at(random(3) - 1, 4)) : n.move([{ at: one.n.at }], at(0), 1)), { bars: 5 }); } catch (e) { if (e instanceof Refused) continue; throw e; }
    if (next === source) continue;
    source = next;
    done++;
    // Whoever is still at its place has its word. What was moved has it at the new place.
    const after = list(), moved = kind === 2 ? one.n.at.plus(by) : undefined;
    for (const { n, word } of all) { const to = moved && n === one.n ? moved : n.at, there = after.find((x) => x.n.at.compare(to) === 0); if (there && !(moved && to.compare(moved) === 0 && all.some((x) => x.n !== one.n && x.n.at.compare(moved) === 0)) && !(kind === 0 && n.at.compare(free) === 0)) assert.equal(there.word, word, `${i} ${kind} ${to}`); }
    if (i % 25 === 0) sung(source);
  }
  assert.ok(done > 100, String(done));
});
