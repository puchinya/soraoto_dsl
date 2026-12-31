// A compiled song: every name, chord, repeat and macro is resolved, and times are exact beats from bar 1.
import type { SlotFiles, StateMap } from "./state.ts";
import type { Ease, KeyContext, NoteCurve, Source, Step } from "./events.ts";
import type { EventId } from "./ids.ts";
import type { Ratio } from "./ratio.ts";

export const INFO = ["artist", "composer", "genre", "copyright", "comment"] as const;
export type SongInfo = Partial<Record<(typeof INFO)[number], string>>;
/** The longest title or other text about a song, in bytes of UTF-8. */
export const INFO_BYTES = 8000;

export interface Song {
  title: string;
  /** What the song says of itself. Empty texts are left out. */
  info: SongInfo;
  /** Hertz, bits and the pitch of a4 in hertz. */
  sampleRate: number;
  bitDepth: number;
  tuning: number;
  /** At or before 0: a pickup of the first section begins earlier. */
  start: Ratio;
  end: Ratio;
  sections: PlayedSection[];
  tempo: Segment<number>[];
  meters: { bar: number; at: Ratio; numerator: number; denominator: number }[];
  keys: { at: Ratio; key: KeyContext }[];
  /** What `chords` says, by time. It makes no sound. */
  chords: { at: Ratio; duration: Ratio; symbol: string }[];
  tracks: Track[];
  channels: Channel[];
  renders: Render[];
  midi?: MidiExport;
}
export interface PlayedSection { name: string; occurrence: number; transpose: number; lyrics: number; startBar: number; bars: number; start: Ratio; end: Ratio; sources: Source[] }

/** A value over time. It holds `a`, or goes to `b`, and what follows begins at `to`. Before and between segments the written value holds. */
export interface Segment<T = number | string | boolean> { from: Ratio; to: Ratio; a: T; b: T; ease: Ease }

export type Family = "note" | "guitar" | "bass" | "bowed_string" | "harp" | "accordion" | "organ" | "pedal_steel" | "wind" | "piano" | "vocal";
export interface Track {
  name: string;
  /** Channel that makes the sound: the track itself or a shared instrument. Missing without a sound. */
  channel?: string;
  shared: boolean;
  family: Family;
  options: Record<string, unknown>;
  /** By start, then as written. */
  events: Performance[];
  controls: Control[];
  /** By start, then as written. They sound in the channel with the name of the track. */
  clips: Clip[];
  /** Takes, one for each time that a section with them is played. */
  comps: Comp[];
  sources: Source[];
}
/** What a decoded audio file has. `sha256` is that of its bytes. */
export interface AudioInfo { sha256: string; sampleRate: number; channels: number; frames: number }
export interface Fade { seconds: number; curve: "linear" | "equal_power" | "ease_in" | "ease_out"; source: Source }
/** A part of an audio file on a track (spec §64). Times are seconds of the file, also when it plays backwards. */
export interface Clip {
  start: Ratio;
  /** Beats after which it is cut off. */
  length?: Ratio;
  path: string;
  audio: AudioInfo;
  from: number;
  to: number;
  /** Decibels. */
  gain: number;
  /** It keeps its place, and is not heard. */
  mute: boolean;
  reverse: boolean;
  /** How many times as long it gets. */
  stretch: number;
  /** The tempo of the file, which then follows that of the song. */
  sourceTempo?: { bpm: number; source: Source };
  /** Semitones. The formants stay when the pitch changes, and the other way round. */
  transpose: number;
  formant: number;
  /** `count` has the first pass in it, and may be infinite. */
  loop?: { from: number; to: number; count: number; crossfade: number };
  /** Places of the file, and the beats after the start of the clip where they are heard, in the order in which they sound. */
  warp?: { source: number; target: Ratio; at: Source }[];
  fadeIn?: Fade;
  fadeOut?: Fade;
  sources: Source[];
}
/** Takes of the same place, and which of them is heard from where on (spec §64.10). The last row has no end. */
export interface Comp {
  takes: { name: string; clips: Clip[]; source: Source }[];
  /** By place. `take` is null for silence. */
  rows: { at: Ratio; take: string | null; source: Source }[];
  /** Seconds. */
  crossfade: number;
  sources: Source[];
}
/** One note or drum hit (spec §63). `values` has the fields that only its type has. */
export interface Performance {
  type: "Note" | "Guitar" | "Bass" | "BowedString" | "Harp" | "Accordion" | "Organ" | "PedalSteel" | "Wind" | "Piano" | "Vocal" | "Drum";
  id: EventId;
  start: Ratio;
  duration: Ratio;
  voice: number;
  velocity: number;
  expression: number;
  articulation?: string;
  pitch?: number;
  /** Drum sound, like `Kick`. */
  drum?: string;
  hit?: "normal" | "accent" | "ghost" | "open" | "closed";
  pressure?: number;
  timbre?: number;
  pan?: number;
  curve?: NoteCurve;
  lyric?: Lyric;
  values: Record<string, unknown>;
  sources: Source[];
  made: readonly Step[];
}
export interface Lyric {
  unit: EventId;
  surface: string;
  reading: string;
  language: string;
  wordAfter: boolean;
  phraseStart: boolean;
  phraseEnd: boolean;
  /** Place in a melisma, and how many notes it has. */
  index: number;
  count: number;
}
/** A pedal or another control of a performance, like `pedal.sustain`. */
export interface Control { at: Ratio; target: string; value: number | string | boolean; sources: Source[] }

/** What a parameter is set to. A length in beats follows the tempo. */
export type Level = number | string | boolean | { beats: Ratio };
export interface Device {
  /** The name in the song and the entry of the catalog. */
  name: string;
  id: string;
  module: string;
  preset?: string;
  /** Of the preset and of the song, by path. */
  values: Record<string, Level>;
  /** What the plugin keeps in the song beside its parameters. */
  state?: StateMap;
  /** SHA-256 of its files by name. */
  files?: Record<string, string>;
  /** Files of the user that it uses, by the place in the plugin. */
  slots?: SlotFiles;
  sources: Source[];
}
export interface Channel {
  name: string;
  kind: "track" | "instrument" | "group" | "bus" | "master";
  /** The channel that this one goes into. Only the master has none. */
  to?: string;
  /** Decibels. */
  gain: number;
  mute: boolean;
  pan: number;
  balance?: number;
  width?: number;
  sound?: Device;
  /** For a shared instrument. */
  sameKey?: "merge" | "independent";
  effects: Device[];
  /** Ducking stands after the effects, one behind another. */
  ducks: { device: Device; from: string; lane?: string }[];
  /** Outputs of the instrument that do not go into the channel. `id` is the audio bus. */
  outputs: { output: string; id: number; to: string; sources: Source[] }[];
  sends: { to: string; gain: number; pre: boolean; sources: Source[] }[];
  automation: { target: Target; segments: Segment[] }[];
  modulation: Modulation[];
  sources: Source[];
}
/** Seconds, and a level from 0 to 1. The notes of the channel start and release it (spec §48.3). */
export interface Envelope { attack: number; decay: number; sustain: number; release: number; trigger?: "multi" | "single" }
export interface Lfo { lfo: "sine" | "triangle" | "saw" | "square" | "sample_hold"; rate: { hz: number } | { beats: Ratio }; phase: number; seed?: number }
export type Modulation = { target: Target; amount: number; sources: Source[] } & ((Lfo & { envelope?: undefined }) | { envelope: Envelope; lfo?: undefined });
export type Target =
  | { kind: "gain" | "mute" | "pan" | "balance" | "width" }
  | { kind: "send"; to: string }
  | { kind: "sound"; path: string }
  /** `index` counts in `effects`. */
  | { kind: "effect"; index: number; path: string };

/** How the whole song is turned to a peak (spec §52.3). */
export type Normalize = "off" | "overload_only" | "on";
export interface Render { name: string; format: "wav" | "flac" | "wavpack"; sampleRate: number; bitDepth: number; normalize: Normalize; /** Noise that hides the steps of the bit depth (spec §52.4). */ dither: "none" | "tpdf"; /** Same bits each time (spec §60.3). */ deterministic: boolean; ditherSeed: number; /** Seconds. */ tailLimit: number; /** Channels to write one by one, or the whole song. */ channels?: string[]; /** Where the single channels are taken (spec §52.5). */ tap: Tap }
export type Tap = "post_fader" | "pre_fader" | "pre_effects";
export interface MidiExport { tracks?: string[]; ppq: number; mpe: "off" | "on" | "auto" }
