// The numbers of the sound that an agent gets, against sounds whose numbers are known. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileSong } from "../scripts/songs.ts";
import { Meter, RATE } from "../src/core/evaluate/meter.ts";
import { barsOf, rangeOf, textOfRange } from "../src/core/evaluate/places.ts";
import { type Heard, compared, character, levelOf, measure, resonances, summary, unheard } from "../src/core/evaluate/sound.ts";
import { secondsAt } from "../src/core/timing.ts";

type Sound = [Float32Array, Float32Array];
/** `f(seconds, channel)` for so many seconds. */
const sound = (seconds: number, f: (t: number, c: number, i: number) => number): Sound => [0, 1].map((c) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE, c, i))) as Sound;
const sine = (hz: number, dB = 0, phase = 0) => (t: number) => 10 ** (dB / 20) * Math.sin(2 * Math.PI * hz * t + phase);
let seed = 1;
const noise = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 30 - 1; };
/** A song whose bars have two seconds each, with these sounds in its channels. The last one is the master. */
async function heard(bars: number, channels: Record<string, Sound | { post: Sound; dry: Sound; wet: Sound }>, { tail = 0, notes = "", sizes = [65536] } = {}): Promise<Heard> {
  const names = Object.keys(channels), { song } = await compileSong(`tempo: 120\n${names.slice(0, -1).map((n) => `track ${n} { sound: SoraotoSynth.mono_lead }`).join("\n")}\nsection A ${bars} { ${notes} }`);
  const list = barsOf(song), at = [...list.map((b) => b.from), list.at(-1)!.to].map((b) => Math.round(secondsAt(song, b) * RATE));
  const table = ([l, r]: Sound, between: boolean) => { const m = new Meter(at, l.length, between); for (let i = 0, k = 0; i < l.length; k++) { const n = sizes[k % sizes.length]; m.write(l.subarray(i, i + n), r.subarray(i, i + n)); i += n; } return m.end(); };
  return { song, range: { from: 1, to: bars }, at, tail: tail > 0, channels: names.map((name, i) => { const last = i === names.length - 1, c = channels[name]; return { name, kind: last ? "master" : "track", tables: "post" in c ? { post: table(c.post, last), dry: table(c.dry, false), wet: table(c.wet, false) } : { post: table(c, last) } }; }) };
}
const near = (value: unknown, want: number, off: number, what = "") => assert(Math.abs(Number(value) - want) <= off, `${what} ${value}, not ${want}`);
const all = (h: Heard) => h.range;

test("the loudness is that of BS.1770 and EBU Tech 3341, however the sound comes in pieces", async () => {
  // One channel at full scale has −3.01 LUFS.
  near(measure(await heard(4, { master: sound(8, (t, c) => (c ? 0 : sine(997)(t))) }), { about: "loudness", range: { from: 1, to: 4 }, by: "whole" })[0].lufs, -3.01, 0.06);
  // Test signals 1 and 2, then one whose soft parts the gate leaves out (3).
  for (const [dB, sizes] of [[-23, [65536]], [-33, [128, 5000, 1]]] as const) near(measure(await heard(5, { master: sound(10, sine(1000, dB)) }, { sizes: [...sizes] }), { about: "loudness", range: { from: 1, to: 5 }, by: "whole" })[0].lufs, dB, 0.1);
  const gated = await heard(15, { master: sound(30, (t) => sine(1000, t < 5 || t >= 25 ? -36 : -23)(t)) });
  near(levelOf(gated, "master", all(gated)).lufs, -23, 0.1);
  near(levelOf(gated, "master", { from: 1, to: 2 }).lufs, -36, 0.1);
});

test("the loudness range is that of EBU Tech 3342", async () => {
  for (const [a, b, want] of [[-20, -30, 10], [-20, -15, 5], [-40, -20, 20]]) {
    const h = await heard(20, { master: sound(40, (t) => sine(1000, t < 20 ? a : b)(t)) });
    near(measure(h, { about: "loudness", range: all(h), by: "whole" })[0].range_lu, want, 1, `${a} ${b}`);
  }
});

test("the true peak finds what lies between the samples", async () => {
  // Test signals 15 to 19: the samples miss the top of the wave.
  for (const [part, phase, dB] of [[4, 0, -6], [4, 45, -6], [6, 60, -6], [8, 67.5, -6], [4, 45, 3]]) {
    const h = await heard(1, { master: sound(2, (t) => sine(RATE / part, dB, (phase * Math.PI) / 180)(t) * Math.min(1, t * 20, (2 - t) * 20)) }), { true_peak_dbtp } = measure(h, { about: "loudness", range: all(h), by: "whole" })[0];
    assert(Number(true_peak_dbtp) >= dB - 0.4 && Number(true_peak_dbtp) <= dB + 0.2, `${part} ${phase}: ${true_peak_dbtp}`);
  }
});

test("bands, tilt and what stands out", async () => {
  const h = await heard(2, { Lead: sound(4, sine(100, -6)), master: sound(4, (t) => sine(100, -6)(t) + sine(4000, -26)(t)) }), [row] = measure(h, { about: "spectrum", range: all(h), by: "whole" });
  near(row.low, -9, 0.2); near(row.high_mid, -29, 0.2); assert(Number(row.mid) < -80); near(row.centroid_hz, 139, 20);
  // White noise has as much in every hertz, so 3 dB more in each octave.
  const w = await heard(2, { master: sound(4, () => noise() / 4) }), [flat] = measure(w, { about: "spectrum", range: all(w), by: "whole" });
  near(flat.tilt_db_per_octave, 3, 0.4); near(Number(flat.air) - Number(flat.mid), 10 * Math.log10(18000 / 1500), 1);
  const out = resonances([sound(3, (t) => sine(440, -20)(t) + sine(2637.02, -30)(t) + noise() * 0.003)]);
  assert.deepEqual(out.map((r) => r.note), ["a4", "e7"]); near(out[0].hz, 440, 0.2); near(out[0].cents, 0, 1);
  assert.deepEqual(resonances([sound(1, () => 0)]), []);
});

test("both sides: the same, one against the other, and only one of them", async () => {
  const of = async (f: (t: number, c: number, i: number) => number) => { const h = await heard(1, { master: sound(2, f) }); return measure(h, { about: "stereo", range: all(h), by: "whole" })[0]; };
  const same = await of(sine(200, -6)), against = await of((t, c) => sine(80, -6)(t) * (c ? -1 : 1)), left = await of((t, c) => (c ? 0 : sine(200)(t))), apart = await of(() => noise() / 4);
  assert.deepEqual([same.correlation, same.side_minus_mid_db, same.right_minus_left_db], [1, -60, 0]);
  assert.deepEqual([against.correlation, against.side_minus_mid_db, against.correlation_below_120hz], [-1, 60, -1]);
  assert.deepEqual([left.correlation, left.right_minus_left_db], [0, -60]);
  near(apart.correlation, 0, 0.02); near(apart.side_minus_mid_db, 0, 0.3);
});

test("the balance, the crest and the attack", async () => {
  const hits = sound(4, (t) => (t % 0.5 < 0.1 ? sine(300)(t) * Math.exp(-40 * (t % 0.5)) : 0)), pad = sound(4, sine(300, -20));
  const h = await heard(2, { Hits: hits, Pad: pad, master: hits.map((x, c) => x.map((v, i) => v + pad[c][i])) as Sound }), rows = measure(h, { about: "balance", range: all(h), by: "whole" }), sharp = measure(h, { about: "dynamics", range: all(h), by: "channel" });
  assert.deepEqual(rows.map((r) => r.channel), ["Hits", "Pad", "master"]); near(Number(rows[0].share_percent) + Number(rows[1].share_percent), 100, 0.3);
  near(sharp[1].crest_db, 3, 0.1); assert(Number(sharp[0].crest_db) > 12); assert(Number(sharp[0].attack_db) > 20 && Number(sharp[1].attack_db) < Number(sharp[0].attack_db), JSON.stringify(sharp));
});

test("the effects are the difference between before and after them", async () => {
  const dry = sound(2, (t) => sine(1000, -20)(t)), wet = sound(2, (t, c) => sine(1000, -14)(t) + (c ? -1 : 1) * sine(8000, -30)(t)), h = await heard(1, { Lead: { post: wet, dry, wet }, Pad: dry, master: wet }), rows = measure(h, { about: "effects", range: all(h), by: "whole" });
  assert.deepEqual(rows.map((r) => r.channel), ["Lead"]); near(rows[0].mid_db, 6, 0.1); near(rows[0].loudness_db, 6, 0.4); assert(Number(rows[0].air_db) > 40 && Number(rows[0].width_db) > 40);
});

test("masking: two that need the same band, and two that do not", async () => {
  const low = sound(4, sine(100, -12)), also = sound(4, (t) => (t < 2 ? sine(102, -12)(t) : 0)), high = sound(4, sine(5000, -12)), sum = [0, 1].map((c) => low[c].map((v, i) => v + also[c][i] + high[c][i])) as Sound;
  const h = await heard(2, { Bass: low, Kick: also, Bell: high, master: sum }), rows = measure(h, { about: "masking", range: all(h), by: "whole" });
  assert.deepEqual(rows.map((r) => [r.channels, r.mostly_at_hz, r.most_in_bar]), [["Bass + Kick", 100, 1]]); near(rows[0].shared_percent, 100 / 3, 1.5);
  near(measure(h, { about: "masking", range: { from: 1, to: 1 }, by: "whole" })[0].shared_percent, 50, 2); assert.deepEqual(measure(h, { about: "masking", range: { from: 2, to: 2 }, by: "whole" }), []);
});

test("faults: too loud, clicks, an offset, silence, and notes that nobody hears", async () => {
  const saw = (t: number) => 0.4 * (((t * 220) % 1) * 2 - 1), clean = sound(8, saw);
  const click = sound(8, (t) => 0.3 * Math.sin(2 * Math.PI * 100 * t + (t < 3 ? 0 : 1.5)));
  const h = await heard(4, { Saw: clean, Click: click, Off: sound(8, () => 0.1), Quiet: sound(8, () => 0), master: sound(8, (t) => (t < 4 ? 0 : 1.2 * sine(200)(t))) }), rows = measure(h, { about: "faults", range: all(h), by: "whole" }), of = (f: string) => rows.filter((r) => r.fault === f);
  assert.deepEqual(of("above 0 dBFS").map((r) => [r.channel, r.bars, r.peak_db]), [["master", "3-4", 1.6]]);
  assert.deepEqual(of("silent").map((r) => [r.channel, r.bars]), [["master", "1-2"]]);
  assert.deepEqual(of("offset from zero").map((r) => [r.channel, r.bars]), [["Off", "1-4"]]);
  assert.deepEqual(of("never sounds").map((r) => r.channel), ["Quiet"]);
  assert(of("click").some((r) => r.channel === "Click" && r.bars === "2") && of("click").every((r) => r.channel !== "Saw"), JSON.stringify(of("click")));
  assert.deepEqual([summary(h).bars_above_0_dbfs, summary(h).silent_bars, summary(h).channels_without_sound], ["3-4", "1-2", "Quiet"]);
  // A hit begins with a jump, too. It is only a click where no note is written.
  const hit = await heard(1, { Hit: sound(2, (t) => (t < 1 ? 0 : 0.5 * Math.cos(2 * Math.PI * 60 * (t - 1)))), master: clean }, { notes: "Hit { @4 _:2 c4:2 | }" }), late = await heard(1, { Hit: sound(2, (t) => (t < 1 ? 0 : 0.5 * Math.cos(2 * Math.PI * 60 * (t - 1)))), master: clean }, { notes: "Hit { @4 c4:4 | }" });
  assert.deepEqual([hit, late].map((x) => measure(x, { about: "faults", range: { from: 1, to: 1 }, by: "whole", channel: "Hit" }).map((r) => r.fault)), [[], ["click"]]);
  const n = await heard(2, { Lead: sound(4, (t) => (t < 1 ? sine(440, -10)(t) : 0)), master: sound(4, sine(440)) }, { notes: "Lead { @4 c4 _ d4 _ | e4:4 | }" });
  assert.deepEqual(unheard(n, all(n)).map((x) => [x.track, x.bar, x.beat, x.pitch]), [["Lead", 1, 3, 62], ["Lead", 2, 1, 64]]);
});

test("rows for sections and bars, the difference to other bars, and only the worst", async () => {
  const h = await heard(4, { master: sound(8, (t) => sine(1000, t < 4 ? -30 : -20)(t)) }), about = "loudness" as const;
  assert.deepEqual(measure(h, { about, range: all(h), by: "bar" }).map((r) => [r.bar, Math.round(Number(r.lufs))]), [[1, -30], [2, -30], [3, -20], [4, -20]]);
  near((measure(h, { about, range: { from: 3, to: 4 }, by: "whole", compare: { from: 1, to: 2 } })[0].delta as Record<string, number>).lu, 10, 0.1);
  assert.deepEqual(measure(h, { about, range: all(h), by: "bar" }, true).slice(0, 2).map((r) => r.bar), [3, 4]);
  assert.deepEqual(measure(h, { about, range: all(h), by: "section" }).map((r) => [r.section, r.bars]), [["A", "1-4"]]);
});

test("two renders: what changed comes first, with the loudness matched", async () => {
  const lead = (dB: number, more: number) => sound(4, (t) => sine(300, dB)(t) + sine(4000, more)(t)), pad = sound(4, sine(1000, -20));
  const a = await heard(2, { Lead: lead(-20, -40), Pad: pad, master: lead(-14, -40) }), b = await heard(2, { Lead: lead(-14, -34), Pad: pad, Bell: pad, master: lead(-14, -28) });
  const { rows } = compared(a, b, a.range, 0.1);
  assert.deepEqual(rows[0], { channel: "Bell", now_sounds: true });
  const own = rows.find((r) => r.channel === "Lead")!; near(own.loudness_db, 6, 0.1); assert.equal(own.high_mid_db, undefined); assert(!rows.some((r) => r.channel === "Pad"));
  near(rows.find((r) => r.channel === "master")!.high_mid_db, 11.5, 0.7);
  assert.deepEqual(compared(a, a, a.range, 0.1).rows, []);
});

test("one sound: how fast it comes and how long it rings", async () => {
  const h = await heard(1, { Pad: sound(5, (t) => (t < 0.4 ? t / 0.4 : t < 1.5 ? 1 : 10 ** (-(t - 1.5) * 3)) * sine(500, -6)(t)) }, { tail: 3 }), c = character(h, 1.5 * RATE);
  near(c.attack_ms, 360, 20); near(c.rings_ms, 1000, 40); assert.equal(c.rings_longer, undefined);
});

test("bars, sections and seconds, with a pickup and another meter", async () => {
  const { song } = await compileSong("tempo: 60\nmeter: 3/4\ntrack L { sound: SoraotoSynth.mono_lead }\nsection A 2 { L { pickup { c4 } c4:3 | d4:3 | } }\nsection B 1 { L { e4:3 | } }\narrangement { A B A }"), bars = barsOf(song);
  assert.deepEqual([bars[0].bar, bars[0].to - bars[0].from], [0, 1], JSON.stringify(bars));
  assert.deepEqual(rangeOf(song, { section: "A 2" }), { from: 4, to: 5 }); assert.deepEqual(rangeOf(song, { section: "B" }), { from: 3, to: 3 });
  assert.match((rangeOf(song, { section: "C" }) as { error: string }).error, /A 1, B, A 2/); assert("error" in rangeOf(song, { from_bar: 9 })); assert("error" in rangeOf(song, { from_bar: 1, to_bar: 4 }, { from: 1, to: 2 }));
  assert.deepEqual(textOfRange(song, { from: 3, to: 3 }), { bars: "3", sections: "B", seconds: "7-10" });
});
