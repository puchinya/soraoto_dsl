// The sounds that a new track can begin with, in groups for the eye. The catalog has all of them.
const synth = (names: string) => names.split(" ").map((n) => `SoraotoSynth.${n}`);
export const STARTERS: { key: string; names: string[] }[] = [
  { key: "drums", names: "pop rock studio edm lofi".split(" ").map((n) => `SoraotoDrums.${n}`) },
  { key: "bass", names: synth("picked_bass round_bass pluck_bass synth_bass sub_bass acid_bass reese_bass finger_bass slap_bass fretless_bass upright_bass acoustic_bass") },
  { key: "keys", names: synth("concert_grand ep_keys soft_keys lofi_keys ep_bell organ_keys organ_drawbar harpsichord clavinet church_organ celesta accordion") },
  { key: "guitar", names: synth("acoustic_guitar acoustic_guitar_fingerstyle acoustic_guitar_bright nylon_guitar twelve_string_guitar clean_guitar driven_guitar jazz_guitar ukulele mandolin banjo open_back_banjo tenor_banjo koto shamisen sitar") },
  { key: "lead", names: synth("mono_lead soft_lead supersaw_lead octave_lead pulse_lead vintage_lead") },
  { key: "strings", names: synth("strings_wide synth_strings string_pad choir_pad vocal_ah violin viola cello contrabass pizzicato_strings tremolo_strings choir_aah choir_ooh") },
  { key: "wind", names: synth("brass_pop pop_brass warm_brass chord_stab sax_warm flute_air trumpet trombone french_horn tuba concert_flute piccolo recorder pan_flute shakuhachi clarinet oboe bassoon alto_sax tenor_sax harmonica") },
  { key: "pad", names: synth("warm_pad analog_pad airy_pad dark_pad dream_pad") },
  { key: "pluck", names: synth("bright_pluck soft_pluck muted_pluck glass_pluck harp_glass mallet digital_bell arp_sparkle vibraphone marimba xylophone glockenspiel music_box kalimba") },
  { key: "effect", names: synth("filter_motion pulse_motion ring_texture noise_riser") },
];
export const soundWord = (name: string) => name.split(".").at(-1)!;
export const soundLabel = (name: string) => soundWord(name).replaceAll("_", " ");
/** The standard macros as they begin. The ones from chords make a clip. */
export const MACROS: { name: string; text: string; from: "notes" | "chords" }[] = [
  { name: "Humanize", text: "Humanize(timing: 10ms, velocity: 0.05, seed: 1)", from: "notes" }, { name: "Quantize", text: "Quantize(grid: 1/16)", from: "notes" }, { name: "Swing", text: "Swing(amount: 0.5)", from: "notes" }, { name: "Transpose", text: "Transpose(12st)", from: "notes" }, { name: "Accent", text: "Accent(every: 4)", from: "notes" }, { name: "GuitarStrum", text: "GuitarStrum()", from: "notes" },
  { name: "Arpeggio", text: "Arpeggio()", from: "chords" }, { name: "BassRoot", text: "BassRoot(octave: 2)", from: "chords" }, { name: "WalkingBass", text: "WalkingBass(octave: 2)", from: "chords" }, { name: "PianoVoicing", text: "PianoVoicing(range: c3..c5)", from: "chords" }, { name: "PadVoicing", text: "PadVoicing(range: c3..c5)", from: "chords" }, { name: "GuitarVoicing", text: "GuitarVoicing()", from: "chords" },
];
/** The sounds that chords can be heard with. */
export const PITCHED = STARTERS.filter((g) => !["drums", "effect"].includes(g.key));
/** What can be made from chords with one press. `role` is what the sound of a track should be good for, as its author says (spec §30.9), and a new track gets `sound`. */
export interface Card { key: string; text: string; role: string; sound: string; track: string }
export const CARDS: readonly Card[] = [
  { key: "piano", text: "PianoVoicing(range: c3..c5)", role: "chords", sound: "SoraotoSynth.concert_grand", track: "Piano" },
  { key: "strum", text: "GuitarVoicing() |> GuitarStrum()", role: "rhythm", sound: "SoraotoSynth.acoustic_guitar", track: "Guitar" },
  { key: "arpeggio", text: "Arpeggio()", role: "chords", sound: "SoraotoSynth.concert_grand", track: "Arp" },
  { key: "bass", text: "BassRoot(octave: 2)", role: "bass", sound: "SoraotoSynth.round_bass", track: "Bass" },
  { key: "walking", text: "WalkingBass(octave: 2)", role: "bass", sound: "SoraotoSynth.round_bass", track: "Bass" },
];
/** The names of the macros of a card. */
export const macrosOf = (text: string) => text.split("|>").map((x) => x.trim().replace(/\(.*/, ""));
/** The card that a clip comes from, by its macros. */
export const cardOf = (macros: readonly string[]) => CARDS.find((c) => macrosOf(c.text).every((m, i) => macros[i] === m));
