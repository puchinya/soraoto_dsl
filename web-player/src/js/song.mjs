// Compiles a song and its plan for the player, and says what the screen shows of it.
// The modules of the engine are arguments because browsers and Node find them in different places.

/** Where the text of the editor lies in the project. Imports are relative to it. */
const SONG = "songs/song.soraoto";

/**
 * `describe(uri)` promises the descriptor of a plugin that a song imports. The result is a function that compiles a text.
 * It gives everything that has no mistake, and all mistakes in `diagnostics`.
 */
export function songCompiler({ compile, buildPlan, catalogEntry, catalog, describe }) {
  const plugins = new Map();
  return async (source) => {
    for (const [uri, entry] of plugins) if (!entry) plugins.delete(uri);
    for (;;) {
      const missing = new Set(), plugin = (uri) => { if (!plugins.has(uri)) missing.add(uri); return plugins.get(uri) ?? undefined; };
      const { song, diagnostics } = compile(source, { catalog, uri: SONG, plugin });
      if (missing.size) {
        await Promise.all([...missing].map(async (uri) => plugins.set(uri, await describe(uri).then((d) => catalogEntry(d, uri), () => null))));
        continue;
      }
      const { problems, ...built } = buildPlan(song, [...Object.values(catalog), ...plugins.values()].filter(Boolean));
      return { song, ...built, diagnostics: [...diagnostics, ...problems.map((p) => ({ ...p, ...placeOf(source, p.from) }))] };
    }
  };
}

export const errorsOf = ({ diagnostics }) => diagnostics.filter((d) => d.severity === "error");

/** Line and column of a place in a text, both from 1. */
export function placeOf(source, at) {
  const lines = source.slice(0, at).split("\n");
  return { line: lines.length, column: [...lines.at(-1)].length + 1 };
}

/** What the screen shows, in beats from the first sound. A pickup lies before the first bar. */
export function viewOf({ song, plan }) {
  const at = (time) => time.minus(song.start).value, bars = [], device = (d) => (d.preset ? `${d.name}.${d.preset}` : d.name);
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
        name: t.name, sound: channel?.sound ? device(channel.sound) : "no sound", shared: t.shared ? t.channel : null, effects: t.shared ? 0 : channel?.effects.length ?? 0,
        events: t.events.map((e) => ({ start: at(e.start), duration: e.duration.value, ...(e.type === "Drum" ? { drum: e.drum } : { pitch: e.pitch }) })),
      };
    }),
    channels: song.channels.filter((c) => c.kind !== "track").map((c) => ({ name: c.name, kind: c.kind, effects: c.effects.map(device) })),
    ducks: song.channels.reduce((n, c) => n + c.ducks.length, 0),
  };
}
