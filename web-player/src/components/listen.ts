// Lets the user hear what is under the pointer.
import { LEVELS } from "../../../engine/compiler/notes.ts";
import type { WindowSound } from "../../../engine/host/remote.ts";
import { catalog, library, session } from "../core/page.ts";
import { type Trial, type Voice, chordTrial, chordsTrial, deviceTrial, drumTrial, liveTrial, pitchTrial } from "../core/audition.ts";

/** Seconds of a note that nobody holds, and of one that the screen of a plugin asks for. */
const ONCE = 0.7, HELD = 2.4;
const free = () => library.shelf.device.listen && session.state.mode === "idle";
/** Without a sound there is nothing to hear. */
const tried = <T>(make: () => T | null) => { try { return make(); } catch { return null; } };
const play = (make: () => Trial | null) => { if (!free()) return; const trial = tried(make); if (trial) void session.audition(trial); };
const liveOf = (track: string) => tried(() => liveTrial(session.state.source, session.state.file, track));
/** A note until the answer is called, where the instrument can do that. Else, or when nobody `holds` it, it has its own length. */
function held(track: string, pitch: number, strength: number, seconds: number, holds = true): () => void {
  const { source, file } = session.state, note = Math.round(pitch), trial = () => tried(() => { const t = pitchTrial(source, file, track, note); return t && { ...t, seconds }; }), live = liveOf(track);
  return live && trial() ? session.press(live, note, strength, trial, holds ? undefined : seconds) : () => {};
}
export const hear = {
  /** Until the answer is called. */
  press: (track: string, pitch: number, strength = LEVELS.mf) => (free() ? held(track, pitch, strength, ONCE) : () => {}),
  pitch(track: string, pitch: number) { const up = hear.press(track, pitch); setTimeout(up, ONCE * 1000); },
  /** A note that the screen of a plugin asks for. It ends by itself, or, when the user `holds` something there, when the plugin ends it. */
  held: (track: string, pitch: number, holds: boolean) => held(track, pitch, LEVELS.mf, HELD, holds),
  /** The user looks at the notes of a track, so that the first one need not wait. */
  prepare(track: string) { const live = free() ? liveOf(track) : null; if (live) session.prepare(live); },
  leave: () => session.unprepare(),
  /** The window of the instrument of a track: that it may open, and what sounds there. The user lets it sound there, so the setting of this device does not count. */
  attend(track: string) { const live = liveOf(track); if (live) session.attend(live); },
  window: (track: string, sound: WindowSound) => session.heard(() => liveOf(track), sound),
  drum: (track: string, lane: string) => play(() => { const { source, file, made } = session.state, names = [...new Set(made?.song.tracks.find((t) => t.name === track)?.events.flatMap((e) => e.drum ?? []) ?? []), lane]; return drumTrial(source, file, track, [...new Set(names)].sort(), lane); }),
  /** A plugin of the user, which `imports` names. */
  installed: (text: string, kind: "instrument" | "effect", imports: string) => void session.audition(deviceTrial(text, kind, false, imports)),
  /** One chord, as it is written. */
  chord: (chord: string, voice: Voice) => play(() => chordTrial(session.state.source, session.state.file, chord, voice)),
  /** One bar of the chords of a section. */
  bar: (section: string, voice: Voice, size: { bars: number; size: number }, bar: number) => play(() => chordsTrial(session.state.source, session.state.file, section, voice, { ...size, first: bar, last: bar + 1 })),
  /** The chords of a section, also played by a macro. The user asks for just this, so the setting of this device does not count. `heard` gets the beat, and null when it is over. */
  chords(section: string, voice: Voice, how: Parameters<typeof chordsTrial>[4], heard: (beat: number | null) => void) { const { source, file, mode } = session.state, trial = mode === "idle" ? tried(() => chordsTrial(source, file, section, voice, how)) : null; if (trial) void session.audition(trial, heard); },
  stop: () => session.hush(),
  async device(text: string, plugin: string) { const c = await catalog(), entry = c[plugin]; if (entry) void session.audition(deviceTrial(text, entry.kind as "instrument" | "effect", plugin === "SoraotoDrums")); },
};
