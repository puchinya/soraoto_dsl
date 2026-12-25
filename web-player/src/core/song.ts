// Compiles a song and its plan for the player, and says what the screen shows of it.
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import { compile } from "../../../engine/compiler/index.ts";
import type { Catalog, CatalogEntry, Device, Diagnostic, Song } from "../../../engine/compiler/index.ts";
import { type Built, buildPlan } from "../../../engine/compiler/plan.ts";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import type { Descriptor } from "../../../engine/host/engine.ts";

/** Where the text of the editor lies in the project. Imports are relative to it. */
const SONG = "songs/song.soraoto";

export interface Made extends Omit<Built, "problems"> { song: Song; diagnostics: Diagnostic[] }
export type Compiler = (source: string) => Promise<Made>;

/**
 * `describe(uri)` promises the descriptor of a plugin that a song imports. The result is a function that compiles a text.
 * It gives everything that has no mistake, and all mistakes in `diagnostics`.
 */
export function songCompiler({ catalog, describe }: { catalog: Catalog; describe(uri: string): Promise<Descriptor> }): Compiler {
  const plugins = new Map<string, CatalogEntry | null>();
  return async (source) => {
    for (const [uri, entry] of plugins) if (!entry) plugins.delete(uri);
    for (;;) {
      const missing = new Set<string>(), plugin = (uri: string) => { if (!plugins.has(uri)) missing.add(uri); return plugins.get(uri) ?? undefined; };
      const { song, diagnostics } = compile(source, { catalog, uri: SONG, plugin });
      if (missing.size) {
        await Promise.all([...missing].map(async (uri) => plugins.set(uri, await describe(uri).then((d) => catalogEntry(d, uri), () => null))));
        continue;
      }
      const { problems, ...built } = buildPlan(song, [...Object.values(catalog), ...plugins.values()].filter((entry) => entry !== null));
      return { song, ...built, diagnostics: [...diagnostics, ...problems.map((p) => ({ ...p, ...placeOf(source, p.from) }))] };
    }
  };
}

export const errorsOf = ({ diagnostics }: Pick<Made, "diagnostics">) => diagnostics.filter((d) => d.severity === "error");

/** Line and column of a place in a text, both from 1. */
export function placeOf(source: string, at: number) {
  const lines = source.slice(0, at).split("\n");
  return { line: lines.length, column: [...lines.at(-1)!].length + 1 };
}

export interface ViewEvent { start: number; duration: number; pitch?: number; drum?: string }
export interface View {
  title: string;
  tempo: number;
  length: number;
  bars: number[];
  sections: { name: string; bars: number; start: number; end: number }[];
  chords: { start: number; duration: number; symbol: string }[];
  /** `sound` is null for a track without a sound. */
  tracks: { name: string; sound: string | null; shared: string | null; effects: number; events: ViewEvent[] }[];
  channels: { name: string; kind: string; effects: string[] }[];
  ducks: number;
}

/** What the screen shows, in beats from the first sound. A pickup lies before the first bar. */
export function viewOf({ song, plan }: Pick<Made, "song" | "plan">): View {
  const at = (time: Ratio) => time.minus(song.start).value, bars: number[] = [], device = (d: Device) => (d.preset ? `${d.name}.${d.preset}` : d.name);
  song.meters.forEach((m, i) => {
    const end = song.meters[i + 1]?.at ?? song.end, length = 4 * m.numerator / m.denominator;
    for (let n = 0; n * length < end.minus(m.at).value - 1e-9; n++) bars.push(at(m.at) + n * length);
  });
  return {
    title: song.title, tempo: song.tempo[0]?.a ?? 120, length: plan.length, bars,
    sections: song.sections.map((s) => ({ name: s.occurrence ? `${s.name} ${s.occurrence + 1}` : s.name, bars: s.bars, start: at(s.start), end: at(s.end) })),
    chords: song.chords.map((c) => ({ start: at(c.at), duration: c.duration.value, symbol: c.symbol })),
    tracks: song.tracks.map((t) => {
      const channel = song.channels.find((c) => c.name === t.channel);
      return {
        name: t.name, sound: channel?.sound ? device(channel.sound) : null, shared: t.shared ? t.channel! : null, effects: t.shared ? 0 : channel?.effects.length ?? 0,
        events: t.events.map((e) => ({ start: at(e.start), duration: e.duration.value, ...(e.type === "Drum" ? { drum: e.drum } : { pitch: e.pitch }) })),
      };
    }),
    channels: song.channels.filter((c) => c.kind !== "track").map((c) => ({ name: c.name, kind: c.kind, effects: c.effects.map(device) })),
    ducks: song.channels.reduce((n, c) => n + c.ducks.length, 0),
  };
}
