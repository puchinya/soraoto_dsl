import type { Messages } from "./ja.ts";

export const en: Messages = {
  mode: { idle: "Stopped", loading: "Loading", compiling: "Compiling", starting: "Preparing", playing: "Playing", stopping: "Stopping", rendering: "Rendering", exporting: "Exporting", tail: "Tail" },
  doing: {
    loading: "Loading song…", compiling: "Compiling…", compilingToPlay: "Compiling before playback…", compilingToRender: "Compiling before the export…",
    preparing: "Preparing audio…", stopping: "Stopping audio…", midi: "Preparing MIDI…", garageBand: "Preparing GarageBand MIDI…", rendering: "Rendering {detail} · {percent}%",
  },
  status: {
    ready: "Ready", loadingSongs: "Loading song list…", loadedSongs: "Loaded {count} songs · {categories} categories", songsFailed: "Song list load failed: {message}",
    loading: "Loading {title}…", loaded: "Loaded · {title} · ready to play", loadFailed: "Song load failed: {message}",
    edited: "Edited · Compile or Play to apply changes", compiling: "Compiling…", compileFailed: "Compile failed: {message}",
    mistakes: "{errors} error(s), {warnings} warning(s)", compiled: "Compiled: {events} events · {tracks} tracks · {sections} sections", compiledWarnings: "Compiled: {events} events · {tracks} tracks · {sections} sections · {warnings} warnings",
    preparing: "Preparing audio…", blocked: "Audio start was blocked: {message}", playFailed: "Playback failed: {message}", playing: "Playing · {title}", pluginFailed: "{plugin} failed", engineStopped: "{plugin} stopped the engine",
    finished: "Playback finished", stopped: "Stopped", seekFailed: "Seek failed: {message}",
    keepsLast: "{errors} error(s) · the last version keeps playing", restPlays: "{errors} error(s) · the rest keeps playing", applied: "Playing · {title} · edit applied", notApplied: "Edit not applied · the last version keeps playing",
    exported: "Exported {name}", exportFailed: "Export failed: {message}", rendering: "Rendering {rate} Hz / {detail}…", rendered: "Rendered {name} · {size} MB", renderFailed: "Render failed: {message}",
  },
  song: { controls: "Song controls", label: "Song", waiting: "Loading…", failed: "Failed to load", load: "Load", compile: "Compile", other: "Other" },
  transport: { play: "Play", stop: "Stop" },
  view: { label: "Player view", mixer: "Mixer", source: "Source", tools: "Tools" },
  tools: { refresh: "Refresh songs", midi: "Export MIDI", garageBand: "GarageBand MIDI", wav: "Render WAV", opus: "Render Opus", opusHint: "Small lossy file, royalty-free format", log: "Debug Log", language: "言語" },
  log: { clear: "Clear", copy: "Copy" },
  source: { title: "soraotoDSL source", hint: "Editable" },
  mixer: { title: "Timeline / Mixer", hint: "overview", timeline: "Timeline", chords: "Chords", section: "Section · {bars} bars", noSound: "no sound", events: "{count} events", effects: "{count} fx", noEffects: "no fx", ducks: "{count} ducks", track: "TRACK", out: "OUT", mute: "Mute {track}", solo: "Solo {track}", instrument: "INSTRUMENT", group: "GROUP", bus: "BUS", master: "MASTER" },
  problems: { none: "No diagnostics", error: "ERROR", warning: "WARNING", cannotPlay: "This page cannot play: {reason}" },
};
