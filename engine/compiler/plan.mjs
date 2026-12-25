// Turns a compiled song into the plan of the engine and the plugins it needs. engine/README.md describes the plan.
const STEP = 0, LINEAR = 1;
const SHAPES = { step: 0, linear: 1, ease_in: 2, ease_out: 3, ease_in_out: 4 };
const WAVES = { sine: 0, triangle: 1, square: 2, saw: 3 };
const EFFECTS = {
  gain: "gain", eq: "eq", compressor: "compressor", limiter: "master-limiter", delay: "delay",
  stereodelay: "stereo-delay", sidechain: "sidechain", reverb: "reverb", channelstrip: "channel-strip",
};
/** Pedal: its CC and the parameter of an instrument that has it. */
const PEDALS = { sustain: [64, "sustain_pedal"], sostenuto: [66, "sostenuto_pedal"], una_corda: [67, "una_corda_pedal"], half_pedal: [null, "half_pedal"] };
/** Other spellings of the fader parameters. */
const FADER = { volume: "gain", "stereo.pan": "balance", "stereo.balance": "balance", "stereo.width": "width" };
const SILENT = -200;

const short = (name) => String(name).toLowerCase().replace(/[\s_-]+/g, "");
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const decibels = (gain) => (gain > 0 ? Math.max(SILENT, 20 * Math.log10(gain)) : SILENT);
/** Beats of a written note length such as `1/8d`, or null. */
const noteLength = (text) => {
  const m = /^(\d+)\/(\d+)([dt]?)$/.exec(String(text).trim());
  return m && (4 * m[1]) / m[2] * ({ d: 1.5, t: 2 / 3 }[m[3]] ?? 1);
};

/** Drum sounds as General MIDI pitches (spec §40.7). The first match counts. */
const DRUMS = [
  ["kick", 36], ["bassdrum", 36], ["clap", 39], ["snare", 38], ["rim", 37], ["openhat", 46], ["openhihat", 46], ["hatopen", 46],
  ["pedalhat", 44], ["pedalhihat", 44], ["hat", 42], ["floortomlow", 41], ["lowfloor", 41], ["floor", 43], ["lowtom", 45], ["tomlow", 45],
  ["hightom", 50], ["tomhigh", 50], ["tom", 47], ["ride", 51], ["crash", 49], ["cymbal", 49], ["cowbell", 56], ["tambourine", 54], ["shaker", 82],
];
export function drumPitch(name) {
  const n = short(name).replaceAll(".", "");
  return DRUMS.find(([key]) => n.includes(key))?.[1] ?? null;
}

/** Tempo segments without gaps from beat 0 on. */
function tempoOf(song) {
  const out = [], starts = song.tempoMap.map((s) => s.beat ?? s.startBeat);
  if (starts[0] > 0) out.push([0, starts[0], song.tempo ?? 120, song.tempo ?? 120, STEP]);
  song.tempoMap.forEach((s, i) => {
    const next = starts[i + 1] ?? null;
    if (next === starts[i]) return;
    if (s.kind !== "ramp") { out.push([s.beat, next, s.bpm, s.bpm, STEP]); return; }
    if (next !== null && next < s.endBeat) throw new RangeError("a tempo change lies inside a tempo ramp");
    out.push([s.startBeat, s.endBeat, s.startBpm, s.endBpm, SHAPES[s.curve] ?? LINEAR]);
    if (next !== s.endBeat) out.push([s.endBeat, next, s.endBpm, s.endBpm, STEP]);
  });
  return out;
}

const bpmAt = (tempo, beat) => {
  const [from, to, a, b, shape] = tempo.findLast((s) => s[0] <= beat) ?? tempo[0];
  return shape === STEP || to === null ? a : a + (b - a) * clamp((beat - from) / (to - from), 0, 1);
};

/** Seconds of a number of beats, which change with the tempo. */
function secondsOf(tempo, beats) {
  const keys = tempo.flatMap(([from, to, a, b, shape]) => {
    if (shape === STEP || a === b) return [[from, beats * 60 / a, STEP]];
    return Array.from({ length: 16 }, (_, i) => from + (to - from) * i / 16).map((beat) => [beat, beats * 60 / bpmAt(tempo, beat), LINEAR]);
  });
  return keys.every((k) => k[1] === keys[0][1]) ? keys[0][1] : keys;
}

/** Curve from written points. The later of two points on one beat counts. `before` holds until the first point. */
function curve(points, value, { before, shape = LINEAR } = {}) {
  const keys = new Map([...points].sort((a, b) => a.beat - b.beat).map((p) => [Math.max(0, p.beat), [Math.max(0, p.beat), value(p), p.shape ?? shape]]));
  const out = [...keys.values()];
  if (out[0][0] > 0 && before !== undefined) out.unshift([0, before, STEP]);
  return out;
}

/** The pedal as a switch: each point holds until the next one, and CC beats automation. Points `{ beat, down }`. */
function pedalOf(track, name) {
  const [cc] = PEDALS[name], number = (c) => Number(c.value);
  const automation = [], controllers = [];
  for (const c of track.controls ?? []) {
    if (c.type === "automation" && c.target.toLowerCase() === name) automation.push({ beat: c.time, down: number(c) >= 0.5 });
    if (c.type === "cc" && c.cc === cc) controllers.push({ beat: c.time, down: number(c) >= 64 });
  }
  const at = (list, beat) => list.findLast((c) => c.beat <= beat)?.down;
  for (const l of [automation, controllers]) l.sort((a, b) => a.beat - b.beat);
  const out = [];
  for (const beat of [...new Set([...automation, ...controllers].map((c) => c.beat))].sort((a, b) => a - b)) {
    const down = at(controllers, beat) ?? at(automation, beat) ?? false;
    if (down !== (out.at(-1)?.down ?? false)) out.push({ beat, down });
  }
  // A pedal left down is released one beat after the last note.
  if (out.at(-1)?.down) out.push({ beat: Math.max(out.at(-1).beat, ...track.events.map((e) => e.time + (e.duration ?? 0))) + 1, down: false });
  return out;
}

/** The pedal goes down just after the strike, as in playing, so that notes ending on that beat are damped first. */
function pedalCurve(changes, tempo) {
  const keys = changes.map(({ beat, down }, i) => [down ? beat + Math.min(0.05 * bpmAt(tempo, beat) / 60, (changes[i + 1].beat - beat) / 2) : beat, Number(down), STEP]);
  return keys[0]?.[0] > 0 ? [[0, 0, STEP], ...keys] : keys;
}

function heldUntil(pedal, end) {
  const i = pedal.findLastIndex((c) => c.beat <= end);
  return i >= 0 && pedal[i].down ? pedal[i + 1].beat : end;
}

/**
 * `load(module)` returns `{ module, descriptor, memory }` of a plugin file named in the song or of a `builtin:` effect.
 * `choose(track, drums)` returns `{ module, preset }` for a track that names no plugin.
 * Returns the plan, `sources` for `engine.load`, the names behind `plan.channels` and `plan.tracks`, and warnings.
 * Throws an error that lists everything the engine cannot play.
 */
export async function buildPlan(song, { load, choose }) {
  const tempo = tempoOf(song), graph = song.audioGraph;
  const plan = {
    tempo, meter: song.meterMap.map((m) => [m.beat, ...m.meter]), length: song.length,
    channels: [], master: -1, edges: [], plugins: [], tracks: [],
  };
  const sources = [], loaded = [], channels = [], tracks = [], errors = [], warnings = [];
  /** `id` stays the same when other parts of the song are edited. */
  const add = async (id, module, more, { preset, params = {} } = {}) => {
    const { descriptor, ...source } = await load(module);
    sources.push({ id, ...source, preset, params });
    loaded.push(descriptor);
    plan.plugins.push(more);
    return sources.length - 1;
  };
  const channel = (name, more) => { channels.push(name); plan.channels.push({ id: name, inserts: [], ...more }); return channels.length - 1; };

  /** Sets a written property of plugin `index`. A note length follows the tempo. */
  const set = (where, index, path, prop) => {
    const p = loaded[index].parameters.find((p) => p.path === path);
    if (!p) { errors.push(`${where}: ${loaded[index].name} has no parameter ${path}`); return; }
    const beats = p.unit === "seconds" ? noteLength(prop.raw ?? prop.value) : null;
    if (beats !== null) {
      const seconds = secondsOf(tempo, beats);
      if (typeof seconds === "number") sources[index].params[path] = seconds;
      else automate(index, path, { curves: [seconds] });
      return;
    }
    const value = plain(p, prop.type, prop.raw ?? prop.value, prop.value);
    if (value === null) errors.push(`${where}: ${path} cannot be ${prop.raw ?? prop.value}`);
    else sources[index].params[path] = value;
  };
  const automate = (index, path, a) => { (plan.plugins[index].automation ??= {})[path] = a; };

  /** Automation of a node by path, whichever form the compiler left it in. */
  const automationOf = (node, owner) => {
    const out = new Map();
    const put = (path, point) => { const key = FADER[path] ?? path.replace(/^effects?\./, ""); if (!out.has(key)) out.set(key, []); out.get(key).push(point); };
    for (const c of owner?.controls ?? []) if (c.type === "automation") put(c.target, { beat: c.time, value: Number(c.value), shape: c.target in PEDALS ? STEP : undefined });
    const lines = owner ? owner.timelineAutomation ?? [] : song.automations.filter((a) => a.target.startsWith(`${node.id}.`)).map((a) => ({ ...a, target: a.target.slice(node.id.length + 1) }));
    for (const a of lines) for (const p of a.points) put(a.target, p);
    for (const c of owner?.controls ?? []) {
      if (c.type !== "cc") continue;
      if (c.cc === 7) put("gain", { beat: c.time, value: c.value / 127, shape: STEP });
      if (c.cc === 11) put("expression", { beat: c.time, value: c.value / 127, shape: STEP });
      if (c.cc === 10) put("pan", { beat: c.time, value: (c.value - 64) / (c.value < 64 ? 64 : 63), shape: STEP });
    }
    return out;
  };

  const automatePlugin = (where, index, path, points) => {
    const p = loaded[index].parameters.find((p) => p.path === path);
    if (!p) { errors.push(`${where}: ${loaded[index].name} has no parameter ${path}`); return; }
    const values = points.map((x) => ({ beat: x.beat, value: plain(p, x.type, x.value, x.value) }));
    if (values.some((v) => v.value === null)) { errors.push(`${where}: ${path} has a value it cannot take`); return; }
    automate(index, path, { curves: [curve(values, (v) => v.value, { before: sources[index].params[path], shape: p.type === "float" ? LINEAR : STEP })] });
  };

  /** Effects of a node, in order. Structure that the compiler reports as effects is left out. */
  const effectsOf = (node) => (node.effects ?? []).flatMap((e) => (e.name === "effects" ? e.children : [e])).filter((e) => !["stereo", "automation", "modulation"].includes(short(e.name)));
  const keyed = [];
  const effect = async (where, fx, nth) => {
    const own = fx.kind === "plugin" && fx.module, name = short(fx.name), builtin = EFFECTS[name];
    if (!own && !builtin) { errors.push(`${where}: there is no effect ${fx.name}`); return null; }
    const { preset, ...props } = fx.props;
    const index = await add(`${where}/${name}#${nth}`, own || `builtin:soraoto/${builtin}`, {}, { preset: preset && String(preset.value) });
    if (!own) lower(name, fx, props, (source) => keyed.push([where, source, index]), (message) => errors.push(`${where}: ${message}`));
    for (const [path, prop] of Object.entries(props)) set(where, index, path, prop);
    return index;
  };

  const instruments = new Map();
  /** Adds the instrument of a track or a shared instrument. */
  const instrument = async (node, more, drums = false) => {
    const d = node.instrument;
    const { module, preset, params } = d?.module && !drums ? { module: d.module, preset: d.params.preset?.value, params: d.params } : choose(node.owner, drums);
    const index = await add(`${node.id}/${drums ? "drums" : "instrument"}`, module, more, { preset });
    for (const [path, prop] of Object.entries(params ?? {})) if (path !== "preset") set(node.id, index, path, prop);
    return index;
  };

  const settings = new Map(), owners = new Map([...song.tracks, ...song.instruments].map((t) => [t.name, t]));
  for (const node of graph.nodes) {
    const owner = owners.get(node.id), where = node.id;
    if (owner?.sharedInstrument !== undefined) continue;
    if (owner?.audioClips?.length) errors.push(`${where}: this engine cannot play audio clips yet`);
    const automation = automationOf(node, owner);
    settings.set(node.id, automation);
    const take = (path) => { const p = automation.get(path); automation.delete(path); return p; };

    const at = channel(node.id, {}), c = plan.channels[at];
    if (node.kind === "master") plan.master = at;
    const events = owner?.events ?? [], notes = events.some((e) => e.type === "note"), drums = events.some((e) => e.type === "drum");
    const explicit = !!node.instrument?.module, own = { ...node, owner };
    if (node.kind === "instrument" || notes || (explicit && drums)) {
      c.source = await instrument(own, node.sameKey === "merge" ? { merge: true } : {});
      instruments.set(node.id, c.source);
    }
    // Drums next to notes get an instrument of their own that joins the track before its effects.
    if (drums && !explicit) {
      const source = await instrument(own, {}, true);
      if (c.source === undefined) c.source = source;
      else plan.edges.push({ id: `${node.id}/drums`, from: channel(`${node.id}/drums`, { source }), to: at });
      instruments.set(`${node.id}/drums`, source);
    }

    // Expression belongs to the performance, so it comes before the effects.
    const expression = take("expression");
    if (expression) {
      const gain = await add(`${node.id}/expression`, "builtin:soraoto/gain", {});
      automate(gain, "gain", { curves: [curve(expression, (p) => clamp(decibels(p.value), -96, 0), { before: 0 })] });
      c.inserts.push(gain);
    }
    const effects = [];
    for (const fx of effectsOf(node)) {
      const index = await effect(where, fx, effects.filter(([name]) => name === short(fx.name)).length);
      if (index !== null) { c.inserts.push(index); effects.push([short(fx.name), index]); }
    }

    const balance = clamp((node.pan ?? 0) + (node.stereo?.balance ?? 0), -1, 1), width = node.stereo?.width ?? 1, gain = decibels(node.gain ?? 1);
    const gains = take("gain"), pan = take("pan"), offset = take("balance"), widths = take("width");
    if (pan && offset) errors.push(`${where}: pan and stereo.balance cannot both be automated`);
    c.gain = gains ? curve(gains, (p) => decibels(p.value), { before: gain }) : gain;
    c.balance = pan ? curve(pan, (p) => clamp(p.value + (node.stereo?.balance ?? 0), -1, 1), { before: balance })
      : offset ? curve(offset, (p) => clamp(p.value + (node.pan ?? 0), -1, 1), { before: balance }) : balance;
    c.width = widths ? curve(widths, (p) => clamp(p.value, 0, 2), { before: width }) : width;

    for (const [path, points] of [...automation]) {
      const [head, ...rest] = path.split("."), inner = rest.join(".");
      if (head === "send" || path in PEDALS) continue;
      automation.delete(path);
      const target = head === "instrument" ? c.source : effects.find(([name]) => name === short(head))?.[1];
      if (inner && target !== undefined) automatePlugin(where, target, inner, points);
      else if (path === "modulation" || path === "mod") warnings.push(`${where}: ${path} automation has no effect`);
      else errors.push(`${where}: ${path} cannot be automated`);
    }
    for (const m of song.modulations) {
      if (!m.target.startsWith(`${node.id}.`)) continue;
      const path = m.target.slice(node.id.length + 1).replace(/^effects?\./, ""), [head, ...rest] = path.split("."), inner = rest.join(".");
      const target = head === "instrument" ? c.source : effects.find(([name]) => name === short(head))?.[1];
      if (!inner || target === undefined) errors.push(`${where}: ${path} cannot be modulated`);
      else modulate(where, target, inner, m.source);
    }
    for (const cc of new Set((owner?.controls ?? []).filter((x) => x.type === "cc" && ![7, 10, 11, 64, 66, 67].includes(x.cc)).map((x) => x.cc))) warnings.push(`${where}: CC ${cc} has no effect`);
  }

  function modulate(where, index, path, { shape, rate, amount }) {
    const p = loaded[index].parameters.find((p) => p.path === path);
    if (!p) { errors.push(`${where}: ${loaded[index].name} has no parameter ${path}`); return; }
    const hertz = /^([\d.]+)hz$/i.exec(rate), beats = hertz ? tempo[0][2] / 60 / hertz[1] : noteLength(rate), wave = WAVES[shape];
    if (hertz && tempo.some((t) => t[2] !== t[3] || t[2] !== tempo[0][2])) errors.push(`${where}: an LFO in Hz needs a constant tempo; write a note length`);
    if (!(beats > 0) || wave === undefined) { errors.push(`${where}: LFO ${shape} at ${rate} is not available`); return; }
    const base = plan.plugins[index].automation?.[path]?.curves ?? (sources[index].params[path] === undefined ? null : [sources[index].params[path]]);
    if (!base) { errors.push(`${where}: write a value for ${path}, which the LFO moves`); return; }
    // An amount without a unit is a share of the value for frequencies.
    const relative = amount.type === "Float" && p.unit === "hz";
    automate(index, path, { curves: base, lfo: [wave, beats, plain(p, amount.type, amount.raw, amount.value) ?? 0, relative] });
  }

  // Routing. Anything without a main route goes to the master.
  const index = new Map(channels.map((name, i) => [name, i]));
  const route = (edge) => {
    const [from, to] = [index.get(edge.from), index.get(edge.to)];
    if (from === undefined || to === undefined) { errors.push(`Routing: there is no ${from === undefined ? edge.from : edge.to}`); return; }
    const sends = settings.get(edge.from), path = `send.${edge.to}`, points = edge.kind === "send" ? sends.get(path) : undefined;
    if (points) sends.delete(path);
    const gain = decibels(edge.gain), pre = edge.mode === "pre_fader";
    plan.edges.push({ id: `${edge.from}->${edge.to}:${pre ? "pre" : "post"}:${plan.edges.length}`, from, to, pre, gain: points ? curve(points, (p) => decibels(p.value), { before: gain }) : gain });
  };
  graph.edges.filter((e) => e.kind !== "event").forEach(route);
  for (const node of graph.nodes) if (node.kind !== "master" && index.has(node.id) && !graph.edges.some((e) => e.kind === "audio" && e.from === node.id)) route({ from: node.id, to: "Master", gain: 1 });
  for (const [where, source, plugin] of keyed) {
    const from = index.get(source), key = loaded[plugin].audio_buses.find((b) => b.direction === "input" && b.role === "sidechain");
    if (from === undefined) errors.push(`${where}: the sidechain source ${source} does not exist`);
    else plan.edges.push({ id: `${source}->${where}:key:${plan.edges.length}`, from, sidechain: [plugin, key.id] });
  }
  for (const [name, automation] of settings) for (const path of automation.keys()) if (path.startsWith("send.")) errors.push(`${name}: there is no ${path}`);

  for (const track of song.tracks) {
    const main = instruments.get(track.sharedInstrument ?? track.name), side = instruments.get(`${track.name}/drums`);
    if (main !== undefined && side === undefined) await part(track, track.name, main, track.events);
    else for (const [id, at, type] of [[track.name, main, "note"], [`${track.name}/drums`, side, "drum"]]) {
      if (at !== undefined) await part(track, id, at, track.events.filter((e) => e.type === type));
    }
  }

  /** The notes of one track on one instrument. */
  async function part(track, id, instrument, events) {
    const has = (path) => loaded[instrument].parameters.some((p) => p.path === path);
    let sustain = [];
    for (const [name, [, path]] of Object.entries(PEDALS)) {
      const changes = pedalOf(track, name);
      if (!changes.length) continue;
      if (has(path)) ((plan.plugins[instrument].automation ??= {})[path] ??= { curves: [] }).curves.push(pedalCurve(changes, tempo));
      else if (name === "sustain") sustain = changes;
      else warnings.push(`${track.name}: ${loaded[instrument].name} has no ${name} pedal`);
    }
    const notes = [];
    for (const e of [...events].sort((a, b) => a.time - b.time)) {
      if (e.type === "drum") {
        const pitch = drumPitch(e.drum);
        if (pitch === null) errors.push(`${track.name}: there is no drum sound ${e.drum}`);
        else notes.push([e.time, e.duration || 0.1, pitch, clamp(e.velocity ?? 0.7, 0, 1), 0xffff, 0, []]);
      } else if (e.type === "note") {
        const length = heldUntil(sustain, e.time + e.duration) - e.time;
        const expressions = (e.noteExpressions ?? []).filter((x) => x.offset <= e.duration).sort((a, b) => a.offset - b.offset).map((x) => [x.offset, x.id, x.value]);
        for (const pitch of e.pitches) notes.push([e.time, length, pitch, clamp(e.velocity, 0, 1), 0xffff, 0, expressions]);
      }
    }
    const bends = (track.controls ?? []).filter((c) => c.type === "pitchBend").map((c) => ({ beat: c.time, value: c.semitones }));
    const own = channels.indexOf(id);
    tracks.push(track.name);
    plan.tracks.push({ id, instrument, ...(own < 0 ? {} : { channel: own }), bend: bends.length ? curve(bends, (p) => p.value, { before: 0 }) : 0, notes });
  }

  if (errors.length) throw new Error([...new Set(errors)].join("\n"));
  return { plan, sources, channels, tracks, warnings: [...new Set(warnings)] };
}

/** A written value in the unit of parameter `p`, or null. Gains arrive from the compiler as factors. */
function plain(p, type, raw, value) {
  if (p.type === "enum") {
    const name = p.enum_values.indexOf(String(value));
    return name >= 0 ? p.enum_values[name] : null;
  }
  const number = type !== "Db" ? Number(value) : p.unit === "db" ? decibels(value) : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Properties of the standard effects that are not simply parameters of the same name (spec §44, §45, §65). */
function lower(name, fx, props, key, fail) {
  const child = (wanted) => fx.children.find((c) => short(c.name) === wanted);
  if (name === "sidechain") {
    if (props.source) key(String(props.source.value)); else fail("Sidechain needs a source");
    delete props.source;
  } else if (name === "stereodelay") {
    const mode = String(props.mode?.value ?? "stereo");
    if (mode !== "stereo" && mode !== "ping_pong") fail(`StereoDelay has no mode ${mode}`);
    delete props.mode;
    props.ping_pong = { value: mode === "ping_pong" };
    props.mix ??= { value: 0.25 };
    const filter = child("feedbackfilter")?.props ?? {};
    for (const side of ["high_pass", "low_pass"]) if (filter[side]) props[`feedback_${side}`] = filter[side];
  } else if (name === "eq") {
    const bands = fx.children.map((c) => c.props);
    if (props.frequency) {
      const { frequency, q, gain, type } = props;
      bands.unshift(Object.fromEntries(Object.entries({ frequency, q, gain, type }).filter(([, v]) => v)));
      for (const k of ["frequency", "q", "gain", "type"]) delete props[k];
    }
    if (bands.length > 8) fail("EQ has at most 8 bands");
    bands.slice(0, 8).forEach((band, i) => {
      props[`band${i + 1}_enabled`] = { value: true };
      for (const [k, v] of Object.entries(band)) props[`band${i + 1}_${k}`] = v;
    });
  }
}
