// MIDI files of compiled songs, message by message.
import assert from "node:assert/strict";
import { makeCatalog } from "../build-catalog.ts";
import { compile } from "./index.ts";
import { buildMidi, midiFilename } from "./midi.ts";

const catalog = makeCatalog();
interface Message { tick: number; type: string; data: number[]; channel?: number }
function parse(b: Uint8Array) {
  const text = (at: number) => String.fromCharCode(...b.slice(at, at + 4)), long = (at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  assert.equal(text(0), "MThd"); assert.deepEqual([...b.slice(4, 10)], [0, 0, 0, 6, 0, 1]);
  const tracks: Message[][] = [];
  let at = 14;
  while (at < b.length) {
    assert.equal(text(at), "MTrk");
    const end = at + 8 + long(at + 4), list: Message[] = [], number = () => { let v = 0; do v = (v << 7) | (b[i] & 127); while (b[i++] & 128); return v; };
    let i = at + 8, tick = 0;
    while (i < end) {
      tick += number();
      const s = b[i++];
      if (s === 0xff) { const type = b[i++], size = number(); list.push({ tick, type: `meta${type.toString(16)}`, data: [...b.slice(i, i += size)] }); }
      else { const size = (s & 0xf0) === 0xc0 || (s & 0xf0) === 0xd0 ? 1 : 2; list.push({ tick, type: ({ 8: "off", 9: "on", 11: "cc", 13: "pressure", 14: "bend" } as Record<number, string>)[s >> 4], channel: s & 15, data: [...b.slice(i, i += size)] }); }
    }
    assert.equal(i, end); assert.equal(list.at(-1)!.type, "meta2f");
    tracks.push(list); at = end;
  }
  assert.equal(tracks.length, (b[10] << 8) | b[11]);
  return { ppq: (b[12] << 8) | b[13], tracks };
}
const song = (source: string) => { const r = compile(source, { catalog }); assert.deepEqual(r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message), []); return r.song; };
const write = (source: string, options = {}) => parse(buildMidi(song(source), options));
const pick = (list: Message[], type: string) => list.filter((m) => m.type === type).map((m) => [m.tick, ...m.data]), text = (d: number[]) => new TextDecoder().decode(new Uint8Array(d));
const cc = (list: Message[], number: number) => pick(list, "cc").filter((m) => m[1] === number).map((m) => [m[0], m[2]]);

{ // Notes, names, tempo, meter, key and levels.
  const { ppq, tracks } = write(`title: "Fil" tempo: 120 meter: 3/4 key: E.minor
    track P { sound: SoraotoSynth.ep_keys gain: -12db pan: -1 }
    section A 2 { P { @4 !f pickup { @4 b3 } e4 g:2 | [e4 b]:3 | } P.gain { -12db | -200db | } }`), [first, p] = tracks;
  assert.equal(ppq, 960); assert.equal(text(pick(first, "meta3")[0].slice(1)), "Fil"); assert.equal(text(pick(p, "meta3")[0].slice(1)), "P");
  assert.deepEqual(pick(first, "meta51"), [[0, 7, 161, 32]]);
  assert.deepEqual(pick(first, "meta58"), [[0, 1, 2, 24, 8], [960, 3, 2, 24, 8]]); assert.deepEqual(pick(first, "meta59"), [[960, 1, 1]]);
  assert.deepEqual(pick(p, "on").map((n) => n.slice(0, 2)), [[0, 59], [960, 64], [1920, 67], [3840, 64], [3840, 71]]);
  assert.deepEqual(pick(p, "off").map((n) => n.slice(0, 2)), [[960, 59], [1920, 64], [3840, 67], [6720, 64], [6720, 71]]);
  assert.deepEqual(cc(p, 7), [[0, 64], [3840, 0]]); assert.deepEqual(cc(p, 10), [[0, 0]]);
  assert.ok(!p.some((m) => m.type === "undefined"), "no guess of a program");
}
{ // The copyright comes first, and nothing else about the song is there.
  const about = 'title: "T" artist: "A" composer: "C" genre: "G" comment: "N"\ntrack P { sound: SoraotoSynth.ep_keys }\nsection A 1 { P { c4 | } }', [first] = write(`copyright: "© 作者" ${about}`).tracks;
  assert.deepEqual([first[0].type, text(first[0].data), first[1].type, text(first[1].data)], ["meta2", "© 作者", "meta3", "T"]);
  assert.deepEqual(write(about).tracks[0], first.slice(1));
}
{ // Half of a tick goes to the even one, a note is never empty, and the file may say its resolution and tracks.
  const { ppq, tracks } = write("export midi { ppq: 97 tracks: [B] }\ntrack A { sound: SoraotoSynth.ep_keys } track B { sound: SoraotoSynth.ep_keys }\nsection S 1 { A { c4 | } B { @8 _ c4 _ c4 _:4 | } }");
  assert.deepEqual([ppq, tracks.length], [97, 2]); assert.deepEqual(pick(tracks[1], "on").map((n) => n[0]), [48, 146]);
}
{ // Drums have channel 10 and the keys of General MIDI.
  const source = "track D { sound: SoraotoDrums.pop }\nsection A 1 { D { @4 Kick: x... | Hat: xo.. | Clap: ..x. | } }", d = write(source).tracks[1];
  assert.ok(d.filter((m) => m.type === "on").every((m) => m.channel === 9)); assert.deepEqual(pick(d, "on").map((n) => n.slice(0, 2)), [[0, 36], [0, 42], [960, 46], [1920, 39]]);
  assert.throws(() => write(source.replace("Clap", "Gong")), /no drum sound Gong/);
}
{ // Two hands of one instrument share a channel, one key for each pitch, and the highest pedal.
  const hands = (more = "") => write(`tempo: 60
    instrument Grand { sound: SoraotoSynth.concert_grand gain: -12db ${more} } track R { sound: Grand } track L { sound: Grand }
    section A 1 { R { @4 !f c4 e:3 | } L { @4 !p c4:3 e | } L.sustain { 1 | } R.sustain { 0 1 0.5 0 | } }`).tracks, [, r, l] = hands();
  assert.deepEqual(new Set([...r, ...l].filter((m) => m.type === "on").map((m) => m.channel)), new Set([0]));
  assert.deepEqual([pick(r, "on"), pick(r, "off")].map((x) => x.map((n) => n.slice(0, 2))), [[[0, 60], [960, 64]], [[2879, 64], [2880, 60]]]);
  assert.deepEqual([pick(l, "on"), pick(l, "off")].map((x) => x.map((n) => n.slice(0, 2))), [[[2880, 64]], [[3840, 64]]]);
  assert.deepEqual([cc(r, 64), cc(l, 64), cc(r, 7), cc(l, 7)], [[[0, 127], [3840, 0]], [], [[0, 64]], []]);
  const [, a, b] = hands("same_key: independent");
  assert.deepEqual([a, b].map((x) => [pick(x, "on").length, x.find((m) => m.type === "on")!.channel, cc(x, 64).length]), [[2, 0, 2], [2, 1, 2]]);
}
{ // Notes with their own pitch need MPE: a channel for each, and the range of the bends.
  const source = (more: string) => `${more}\nlet up = curve { 0st -> 2st }\ntrack P { sound: SoraotoSynth.ep_keys } track Q { sound: SoraotoSynth.ep_keys }\nsection A 1 { P { @2 c4{ pitch_curve: $up } [e4 g4]{ pressure: 0.5 } | } Q { c4 | } }`, [, p, q] = write(source("")).tracks, on = p.filter((m) => m.type === "on");
  assert.deepEqual(on.map((m) => m.channel), [1, 2, 3]); assert.deepEqual(cc(p, 6)[0], [0, 15]); assert.ok(cc(p, 6).slice(1).every((m) => m[1] === 48));
  const bends = p.filter((m) => m.type === "bend" && m.channel === 1).map((m) => m.data[0] + m.data[1] * 128);
  assert.ok(bends[0] === 8192 && bends.at(-1)! > 8520 && bends.at(-1)! <= 8533, String(bends.at(-1)));
  assert.deepEqual(p.filter((m) => m.type === "pressure").map((m) => m.data[0]), [0, 64, 64]);
  assert.ok(q.every((m) => m.type !== "bend")); assert.notDeepEqual(pick(p, "meta21"), pick(q, "meta21"));
  assert.throws(() => write(source("export midi { mpe: off }")), /need mpe: auto/);
  assert.throws(() => write("track P { sound: SoraotoSynth.ep_keys }\nsection A 1 { P { c4{ pan: 1 } | } }"), /no pan/);
}
{ // A ramp of the tempo stays within half a millisecond.
  const { ppq, tracks: [first] } = write("track P { sound: SoraotoSynth.ep_keys }\nsection A 4 { P { c4 | } tempo { 60 -> 180 } }"), marks = pick(first, "meta51").map(([tick, a, b, c]) => [tick, (a << 16) | (b << 8) | c]);
  let most = 0;
  for (let tick = 0, at = 0, i = 0; tick <= 16 * ppq; tick++) {
    const beat = tick / ppq, exact = (60 * 16) / 120 * Math.log((60 + (120 * beat) / 16) / 60);
    most = Math.max(most, Math.abs(at - exact));
    while (marks[i + 1]?.[0] <= tick) i++;
    at += marks[i][1] / 1e6 / ppq;
  }
  assert.ok(most <= 0.0005, `${most} s`);
}
{ // Words stand at their first note.
  const { tracks: [, v] } = write('track V { sound: SoraotoSynth.vocal_ah }\nsection A 1 { V { @4 c4 d e f | } V.lyrics { "そ ら お と" } }');
  assert.deepEqual(pick(v, "meta5").map((m) => [m[0], text(m.slice(1)).trim()]), [[0, "そ"], [960, "ら"], [1920, "お"], [2880, "と"]]);
}
assert.throws(() => write(`${Array.from({ length: 33 }, (_, i) => `track T${i} { sound: SoraotoSynth.ep_keys }`).join("\n")}\nsection A 1 { ${Array.from({ length: 33 }, (_, i) => `T${i} { c4 | }`).join(" ")} }`, { garageBand: true }), /at most 32/);
assert.equal(midiFilename(" A / B: C ", true), "A-B-C-garageband.mid");
console.log("PASS MIDI of compiled songs");
