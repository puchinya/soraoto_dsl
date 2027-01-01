// Listening to one note, the metronome and the loudness, which are beside the song.
import assert from "node:assert";
import { test } from "node:test";
import { blocks, db, loudness } from "../../engine/host/loudness.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { RATE, compileSong, engine, render, sourcesOf } from "../scripts/songs.ts";
import { deviceTrial, drumTrial, pitchTrial } from "../src/core/audition.ts";
import { Metronome, beatFrom, countIn } from "../src/core/clicks.ts";
import { errorsOf } from "../src/core/song.ts";

const SONG = `let soft = !p
instrument Shared { sound: SoraotoSynth.ep_keys }
track Keys { sound: Shared  effects { EQ { band1_gain: 1db } } send { Room: -6db } }
track Drums { sound: SoraotoDrums.pop }
bus Room { effects { Reverb { mix: 1.0 } } }
section A 4 { Keys { @4 $soft c4 e g c5 | } Drums { @4 Kick: x... | } bar 3 { meter: 3/4 } }
`;
const file = parse(SONG).file;
const loud = (x: Float32Array[], from = 0, to = x[0].length) => db(x.reduce((t, c) => t + c.subarray(from, to).reduce((s, v) => s + v * v, 0), 0) / (to - from));
async function hear(source: string, beat: number, seconds: number) {
  const made = await compileSong(source); assert.deepStrictEqual(errorsOf(made).map((d) => d.message), []);
  const song = await engine.load(made.plan, sourcesOf(made.sources)), x = await render(song, song.sampleAt(beat), Math.floor(seconds * RATE / 128) * 128); await song.dispose(); return x;
}
/** How often the wave goes through zero, as a rough pitch. */
const crossings = (x: Float32Array) => { let n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return n / (x.length / RATE); };

test("one note sounds with the sound of its track, at its own pitch", async () => {
  const heard: number[] = [];
  for (const pitch of [48, 60, 72]) { const t = pitchTrial(SONG, file, "Keys", pitch)!, x = await hear(t.source, t.beat, t.seconds); assert(loud(x) > -50, `${pitch} sounds`); heard.push(crossings(x[0])); }
  assert(heard[0] < heard[1] && heard[1] < heard[2], heard.join());
  assert.deepStrictEqual([pitchTrial(SONG, file, "Keys", 8), pitchTrial(SONG, file, "Room", 60)], [null, null]);
  // The screen of the drums plays them by their keys.
  for (const key of [36, 52, 82]) { const t = pitchTrial(SONG, file, "Drums", key)!; assert(loud(await hear(t.source, t.beat, t.seconds)) > -60, `drum ${key} sounds`); }
});
test("one drum and one device sound", async () => {
  const drum = drumTrial(SONG, file, "Drums", ["Kick", "Snare", "Hat"], "Hat")!; assert(loud(await hear(drum.source, drum.beat, drum.seconds)) > -60);
  for (const t of [deviceTrial("SoraotoSynth.mono_lead", "instrument", false), deviceTrial("SoraotoDrums.pop", "instrument", true), deviceTrial("Reverb.hall", "effect", false)]) assert(loud(await hear(t.source, t.beat, t.seconds)) > -50, t.source);
});

test("the metronome and the bar before", async () => {
  const { song } = await compileSong('tempo: 120\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 2 { A { _ | _ | } }\nsection Y 2 { meter: 3/4  A { _ | _ | } }'), strong: number[] = [];
  for (let b = 0; b < 14; b++) { const x = beatFrom(song, b); assert.strictEqual(x.at, b); if (x.strong) strong.push(b); }
  assert.deepStrictEqual(strong, [0, 4, 8, 11]);
  assert.deepStrictEqual([countIn(song, 0).seconds, countIn(song, 8).clicks.length], [2, 3]);
  const clicks: number[] = [], context = { currentTime: 0, destination: {}, createOscillator: () => ({ frequency: { value: 0 }, connect() {}, start: (at: number) => clicks.push(+at.toFixed(3)), stop() {}, disconnect() {} }), createGain: () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }) };
  // Two beats of the song are one second. The loop goes from beat 4 to beat 8, twice.
  const metronome = new Metronome();
  for (let now = 0; now < 4; now += 1 / 60) { context.currentTime = now; const beats = now * 2, place = 4 + (beats % 4), base = now - (beats % 4) / 2; metronome.tick(context as unknown as AudioContext, song, place, { from: 4, to: 8 }, 0.5, (b) => base + (b - 4) / 2); }
  assert.deepStrictEqual(clicks.map((c) => Math.round(c * 2) / 2), [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4].slice(0, clicks.length)); assert(clicks.length >= 8);
});

test("the loudness on the page is the one of BS.1770", async () => {
  for (const rate of [48000, 44100]) {
    const sent: number[][] = []; let Weigher!: new () => { process(x: Float32Array[][]): boolean; port: unknown };
    Object.assign(globalThis, { AudioWorkletProcessor: class { port = { postMessage: (m: number[]) => sent.push(m) }; }, sampleRate: rate, registerProcessor: (_: string, c: typeof Weigher) => { Weigher = c; } });
    await import(`../src/core/loudness.worklet.ts?rate=${rate}`);
    // A sine of 997 Hz at 0 dBFS in one channel has −3.01 LUFS.
    const x = Float32Array.from({ length: rate * 4 }, (_, i) => Math.sin((2 * Math.PI * 997 * i) / rate)), zero = new Float32Array(x.length), w = new Weigher();
    for (let i = 0; i + 128 <= x.length; i += 128) w.process([[x.subarray(i, i + 128), zero.subarray(i, i + 128)]]);
    const powers = sent.map(([p]) => p), list = powers.slice(3).map((_, i) => powers.slice(i, i + 4).reduce((a, b) => a + b) / 4);
    assert(Math.abs(loudness(list) + 3.01) < 0.05, `${rate}: ${loudness(list)}`); assert(Math.abs(sent[5][1] - 1) < 0.01);
    if (rate === 48000) assert(Math.abs(loudness(list) - loudness(blocks([x, zero]))) < 0.01);
  }
});
