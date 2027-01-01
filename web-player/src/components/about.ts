// Where the screen leads in the manual.
/** The page about each area of the screen. */
export const ABOUT = {
  notes: "notes", drums: "drums", audio: "audio-clips#arrange", singing: "lyrics", clip: "clips", sound: "sounds", route: "sends", automation: "automation", track: "tracks", section: "sections#settings", record: "recording", chords: "chords",
  sections: "sections", mixer: "mix", definitions: "variables", lyrics: "lyrics#show", song: "song-settings",
} as const;
/** The page about each instrument and effect of the app. */
export const DEVICES: Record<string, string> = {
  SoraotoSynth: "soraotosynth", SoraotoDrums: "soraotodrums", EQ: "eq", ChannelStrip: "channel-strip", Compressor: "compressor", Limiter: "limiter", Gain: "gain", Reverb: "reverb", Delay: "delay-effect", StereoDelay: "stereo-delay", Sidechain: "sidechain", Distortion: "distortion", Chorus: "chorus", NoiseGate: "noise-gate", Flanger: "flanger", Phaser: "phaser", Tremolo: "tremolo", AutoFilter: "auto-filter", Expander: "expander", DeEsser: "de-esser", Enveloper: "enveloper", MultibandCompressor: "multiband-compressor", AmpSimulator: "amp-simulator", Bitcrusher: "bitcrusher", Exciter: "exciter", PitchShifter: "pitch-shifter",
};
/** How to install the sound server. */
export const INSTALL = "sound-server#install";
/** What the compiler says, and where the manual tells how to correct it. */
const FIXES: [RegExp, string][] = [
  [/^This bar is \S+ beats? (?:short|too long)/, "mistakes#beats"], [/^\S+ has \d+ of the \d+ bars|^\S+ has \d+ bars?, and this is bar/, "mistakes#bars"],
  [/^There is another /, "mistakes#twice"], [/^There is no |^\S+ has no preset |^\S+ has no \S+(?:\. Did you mean|$)/, "mistakes#unknown"],
  [/^The first note of a bar needs an octave/, "mistakes#octave"], [/^Chords make no sound/, "mistakes#chords"], [/^Nothing (?:uses|plays) /, "mistakes#unused"],
  [/^\S+ has \d+ notes? for \d+ parts of the words/, "mistakes#words"], [/the text ends too early|this \S has no \S|^A bar ends with/, "mistakes#open"],
  [/^The plugin .+ is not installed\. Download it from the Plugins tab\./, "plugins#more"],
  [/^The plugin \S+ is in the sound server|the sound server is not connected|^\S+ is not loaded/, "mistakes#plugins"],
];
export const fixOf = (message: string) => FIXES.find(([says]) => says.test(message))?.[1];
