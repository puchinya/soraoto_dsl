// Lets the user hear what is under the pointer.
import { catalog, library, session } from "../core/page.ts";
import { type Trial, deviceTrial, drumTrial, pitchTrial } from "../core/audition.ts";

const play = (make: () => Trial | null) => {
  if (!library.shelf.device.listen || session.state.mode !== "idle") return;
  let trial: Trial | null = null;
  // Without a sound there is nothing to hear.
  try { trial = make(); } catch { return; }
  if (trial) void session.audition(trial);
};
export const hear = {
  pitch: (track: string, pitch: number) => play(() => pitchTrial(session.state.source, session.state.file, track, Math.round(pitch))),
  /** A note that a plugin asks for. It ends by itself, or when the plugin ends it. */
  held(track: string, pitch: number) { let trial: Trial | null = null; try { trial = pitchTrial(session.state.source, session.state.file, track, Math.round(pitch)); } catch { return; } if (trial) void session.audition({ ...trial, seconds: 2.4 }); },
  drum: (track: string, lane: string) => play(() => { const { source, file, made } = session.state, names = [...new Set(made?.song.tracks.find((t) => t.name === track)?.events.flatMap((e) => e.drum ?? []) ?? []), lane]; return drumTrial(source, file, track, [...new Set(names)].sort(), lane); }),
  /** A plugin of the user, which `imports` names. */
  installed: (text: string, kind: "instrument" | "effect", imports: string) => void session.audition(deviceTrial(text, kind, false, imports)),
  async device(text: string, plugin: string) { const c = await catalog(), entry = c[plugin]; if (entry) void session.audition(deviceTrial(text, entry.kind as "instrument" | "effect", plugin === "DrumMachine")); },
};
