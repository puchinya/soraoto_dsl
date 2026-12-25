// Every published song: the catalog, its notes, its arrangement and its mix. songs-sound.test.ts renders them.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { type Performance, type PlayedSection, type Track, compile } from "../../engine/compiler/index.ts";
import { buildPlan, valueOf } from "../../engine/compiler/plan.ts";
import { catalog } from "../scripts/songs.ts";
import type { PublishedSong } from "../src/core/session.ts";

const folder = new URL("../public/songs/", import.meta.url);
const { songs }: { songs: PublishedSong[] } = JSON.parse(readFileSync(new URL("index.json", folder), "utf8")), count: Record<string, number> = {};
for (const s of songs) count[s.category] = (count[s.category] ?? 0) + 1;
assert.deepStrictEqual(count, { "J-POP": 4, Anime: 4, "Game Battle": 2, "Game Field": 2, Techno: 4, Jazz: 2, Chopin: 4 });

/** Beats, seconds and mean strength of the piano pieces. */
const CHOPIN: Record<string, { title: string; beats: number; notes: number; seconds: number[]; strength: number[] }> = {
  "chopin-prelude-op28-no4": { title: "Chopin — Prelude in E minor, Op. 28 No. 4", beats: 101, notes: 590, seconds: [110, 127], strength: [0.38, 0.55] },
  "chopin-prelude-op28-no7": { title: "Chopin — Prelude in A major, Op. 28 No. 7", beats: 49, notes: 160, seconds: [48, 60], strength: [0.4, 0.58] },
  "chopin-prelude-op28-no20": { title: "Chopin — Prelude in C minor, Op. 28 No. 20", beats: 52, notes: 280, seconds: [84, 96], strength: [0.62, 0.78] },
  "chopin-waltz-a-minor-b150": { title: "Chopin — Waltz in A minor, B. 150", beats: 241, notes: 590, seconds: [126, 136], strength: [0.45, 0.62] },
};
/** Representative songs of each kind, with every sort of automation. */
const FULL = ["jpop-blue-hour-signal", "jpop-zero-gravity-heart", "anime-starforge-opening", "anime-soft-comet-ending", "game-crimson-phase", "game-break-the-core", "field-wind-over-lumeria", "field-ruins-under-glass", "techno-midnight-grid", "techno-vector-pulse", "jazz-blue-lantern", "jazz-minor-steps-cafe"];
/** Effects of motion, which make no lead. */
const MOTION = ["ring_texture", "noise_riser", "filter_motion", "pulse_motion"];

for (const { id, file, title, category, tempo } of songs) {
  const text = readFileSync(new URL(file, folder), "utf8"), { song, diagnostics } = compile(text, { catalog }), { plan, sources, problems } = buildPlan(song, Object.values(catalog));
  assert.deepStrictEqual([...diagnostics, ...problems].map((d) => d.message), [], id);
  assert.strictEqual(plan.plugins.length, sources.length, id);
  assert(plan.tracks.every((t) => t.notes.length), `${id}: a track without notes`);
  assert(plan.channels.at(-1) && plan.edges.every((e) => e.sidechain || Number.isFinite(valueOf(e.gain ?? 0, 0))), `${id}: a send without a level`);
  const track = (name: string) => song.tracks.find((t) => t.name === name)!, channel = (name?: string) => song.channels.find((c) => c.name === name)!;
  const master = channel("master").effects.map((e) => e.name), inside = (s: PlayedSection, e: Performance) => e.start.compare(s.start) >= 0 && e.start.compare(s.end) < 0;
  assert.strictEqual(master.at(-1), "Limiter", `${id}: the master ends with a limiter`);

  if (category === "Chopin") {
    const want = CHOPIN[id], [piano] = song.tracks, { events } = piano;
    assert.strictEqual(title, want.title);
    assert.strictEqual(song.title, title);
    // One track is one instrument: both hands must sound in it, or their strings cannot resonate together.
    assert(song.tracks.length === 1 && channel(piano.channel).sound!.preset === "concert_grand", `${id}: both hands on one piano`);
    assert(/voice RightHand/.test(text) && /voice LeftHand/.test(text), `${id}: both hands`);
    assert.strictEqual(plan.length, want.beats, id);
    assert(events.length >= want.notes, `${id}: ${events.length} notes`);
    const strength = events.reduce((sum, e) => sum + e.velocity, 0) / events.length;
    assert(strength > want.strength[0] && strength < want.strength[1], `${id}: strength ${strength}`);
    // The tempo changes in steps.
    const seconds = plan.tempo.reduce((sum, [from, , bpm], i) => sum + ((plan.tempo[i + 1]?.[0] ?? plan.length) - from) * 60 / bpm, 0);
    assert(plan.tempo.every((s) => s[4] === 0) && seconds > want.seconds[0] && seconds < want.seconds[1], `${id}: ${seconds} s`);
    continue;
  }

  assert.strictEqual(song.tempo[0].a, tempo, `${id}: tempo of the list`);
  assert(song.chords.length && song.tracks.length >= 4, `${id}: chords and at least 4 tracks`);
  const lead = track("Lead"), notes = lead.events;
  assert(notes.length >= 120, `${id}: ${notes.length} notes in the lead`);
  assert(new Set(notes.map((e) => e.pitch! % 12)).size >= 7, `${id}: few pitches in the lead`);
  assert(new Set(notes.map((e) => e.duration.value)).size >= 2, `${id}: one length in the lead`);
  assert(!MOTION.includes(channel("Lead").sound!.preset!), `${id}: ${channel("Lead").sound!.preset!} as the lead`);
  const [hook, last] = ["Hook", "Final"].map((n) => song.sections.find((s) => s.name === n));
  if (hook && last) {
    const line = (s: PlayedSection) => notes.filter((e) => inside(s, e)).map((e) => [e.start.minus(s.start).value, e.pitch, e.duration.value].join()).join(" ");
    assert.notStrictEqual(line(hook), line(last), `${id}: Final repeats Hook`);
  }

  const drums = song.tracks.filter((t) => t.events[0]?.type === "Drum"), sounds = new Set(drums.flatMap((t) => t.events.map((e) => e.drum)));
  const needs = ({ "J-POP": ["MidTom", "Crash", "OpenHat"], Anime: ["MidTom", "Crash", "OpenHat"], "Game Battle": ["MidTom", "Crash", "OpenHat"], Techno: ["Clap", "OpenHat"], Jazz: ["Ride"] } as Record<string, string[]>)[category] ?? [];
  for (const n of needs) assert(sounds.has(n), `${id}: no ${n}`);
  if (needs.length) assert(new Set(track("Drums").events.map((e) => e.velocity)).size > 20, `${id}: drums as from a machine`);

  const moves: string[] = song.channels.flatMap((c) => c.automation.filter((a) => a.segments.length).map((a) => a.target.kind));
  assert(moves.length >= (FULL.includes(id) ? 6 : 3), `${id}: ${moves.length} automations`);
  if (FULL.includes(id)) {
    for (const kind of ["sound", "width", "send", "effect"]) assert(moves.includes(kind), `${id}: nothing moves ${kind}`);
    const density = (tracks: Track[]) => { const all = song.sections.map((s) => tracks.reduce((n, t) => n + t.events.filter((e) => inside(s, e)).length, 0)).filter(Boolean); return Math.max(...all) / Math.min(...all); };
    assert(song.sections.length >= 4 && density(song.tracks) >= 1.15 && density(drums) >= 1.08, `${id}: the sections are alike`);
  }
}
console.log("PASS published songs", count);
