// Instruments of tracks that name no plugin. docs/specs/instrument-resolution.md describes the rules.
const SUPER_SYNTH = "../wasm/plugins/dsp/super-synth/plugin.wasm";
const DRUM_MACHINE = "../wasm/plugins/dsp/drum-machine/plugin.wasm";
const lower = (s) => String(s ?? "").toLowerCase();

/** Preset of the SuperSynth for a track with notes. A written preset wins. */
export function presetFor(track) {
  const written = track.instrumentDescriptor?.params?.preset;
  if (written) return String(written.value);
  const instrument = lower(track.instrument), name = lower(track.name);
  if (instrument.includes("epiano") || name.includes("epiano") || name.includes("electric piano")) return "ep_bell";
  if (instrument.includes("piano")) return "concert_grand";
  if (instrument.includes("bass")) return name.includes("sub") ? "sub_bass" : "picked_bass";
  if (instrument.includes("guitar")) return /drive|dist|rock|rhythm/.test(name) ? "driven_guitar" : "clean_guitar";
  if (name.includes("pad")) return "airy_pad";
  if (/violin|string/.test(instrument)) return "strings_wide";
  if (instrument.includes("organ")) return "organ_drawbar";
  if (instrument.includes("harp")) return "harp_glass";
  if (instrument.includes("sax")) return "sax_warm";
  if (instrument.includes("brass")) return "brass_pop";
  if (/wind|flute/.test(instrument)) return "flute_air";
  if (/vocal|voice/.test(instrument)) return "vocal_ah";
  if (/arp|counter|hook/.test(name)) return "bright_pluck";
  if (/lead|vocalguide/.test(name)) return "supersaw_lead";
  if (/bell|mallet/.test(name)) return "digital_bell";
  return "soft_keys";
}

/** Preset of the drum machine. */
export function drumPresetFor(track) {
  const text = `${lower(track.name)} ${lower(track.instrument)}`;
  if (/edm|techno|electro|club/.test(text)) return "edm";
  if (/rock|metal/.test(text)) return "rock";
  if (/lofi|lo-fi|chill/.test(text)) return "lofi";
  if (/pop|anime|jpop|j-pop/.test(text)) return "pop";
  return "studio";
}

/** What `buildPlan` asks for a track without a plugin. */
export const chooseInstrument = (track, drums) => (drums ? { module: DRUM_MACHINE, preset: drumPresetFor(track) } : { module: SUPER_SYNTH, preset: presetFor(track) });
