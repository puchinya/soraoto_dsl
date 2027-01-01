// What an AI is asked for in the benchmark, and what can be checked without ears. The tasks stay as they are, or old results mean nothing.
export interface Wanted {
  bars?: [number, number]; tempo?: [number, number]; tracks?: number; sections?: number; meter?: string;
  /** Units of lyrics on one channel. */
  lyrics?: number; chords?: boolean;
  /** Sections of the first text whose notes must stay as they are. */
  keeps?: string[]; changes?: string[];
}
export interface Task {
  id: string; kind: "instrumental" | "vocal" | "long" | "edit" | "repair";
  prompt: string;
  /** The song that is open at the beginning: a sample, or a text. */
  sample?: string; text?: string;
  wanted: Wanted;
}
const BROKEN = `title: "Mend Me"
tempo: 96
key: A.minor

track Lead { sound: SoraotoSynth.soft_lead  gain: -4db }
track Keys { sound: SoraotoSynth.ep_keyz  gain: -6db }
track Bass { sound: SoraotoSynth.pluck_bass  gain: 14db }
track Drums { sound: SoraotoDrums.pop  gain: -4db }

section Verse 4 {
  chords { Am | F | C | G | }
  Lead { @8 a4:2 c5:2 b4:2 a4:2 | c5:4 a4:4 | g4:2 e5:2 d5:2 c5:3 | b4:6 _:2 | }
  Keys { [a3 c4 e4]:4 | [f3 a3 c4]:4 | [e3 g3 c4]:4 | [g3 b3 d4]:4 | }
  Bass { @8 a1:4 a1:4 | f1:4 f#1:4 | c2:4 c2:4 | g1:4 g1:4 | }
  Drums { @16 Kick: x...x...x...x... | % | % | % | }
}
section Chorus 4 {
  chords { F | G | Am | Am | }
  Lead { @8 c5:2 d5:2 e5:4 | d5:4 b4:4 | c5:8 | a4:8 | }
  Bass { @8 f1:8 | g1:8 | a1:8 | a1:8 | }
}
arrangement { Verse Chorus Vers }
`;
export const TASKS: readonly Task[] = [
  { id: "jazz-short", kind: "instrumental", prompt: "Compose an original jazz trio piece of 16 bars with a swing feel: a melody instrument, a walking bass and drums, with written chords. About 140 BPM. It should have a clear theme that comes back changed.", wanted: { bars: [16, 18], tempo: [125, 155], tracks: 3, chords: true } },
  { id: "game-loop", kind: "instrumental", prompt: "8小節から16小節の、くり返して流せるゲームの戦闘曲を作ってください。オリジナルの曲で、160 BPM前後、短調、4トラック以上。最後から最初へ自然につながるようにしてください。", wanted: { bars: [8, 16], tempo: [145, 180], tracks: 4 } },
  { id: "edm-drop", kind: "instrumental", prompt: "Compose an original EDM track of 32 bars at 128 BPM with an intro, a build-up, a drop and a short outro. The drop must clearly be the loudest and fullest part.", wanted: { bars: [32, 32], tempo: [126, 130], tracks: 4, sections: 4 } },
  { id: "jpop-vocal", kind: "vocal", prompt: "オリジナルのJ-POPを作ってください。イントロ、Aメロ、サビがあり、16〜24小節。歌のトラックを1つ作り、Aメロとサビに日本語のオリジナルの歌詞を付けてください(音源はSoraotoSynthの歌声の音色でかまいません)。歌が伴奏に埋もれないようにしてください。", wanted: { bars: [16, 24], tracks: 4, sections: 3, lyrics: 30, chords: true } },
  { id: "anime-long", kind: "long", prompt: "アニメのオープニングのような、オリジナルのインスト曲を作ってください。60〜80小節、170 BPM前後。イントロ、Aメロ、Bメロ、サビ、間奏、最後のサビのある、フル尺の構成にしてください。サビに向けて盛り上げ、最後のサビは転調か編曲で変化を付けてください。", wanted: { bars: [60, 80], tempo: [160, 185], tracks: 6, sections: 5, chords: true } },
  { id: "edit-section", kind: "edit", sample: "jazz-blue-lantern", prompt: "開いている曲の、PianoSoloのセクションだけを、もっと盛り上がるように直してください。ほかのセクションの音符と、曲の長さは変えないでください。", wanted: { bars: [88, 88], keeps: ["Head", "SaxSolo", "HeadOut"], changes: ["PianoSolo"] } },
  { id: "repair", kind: "repair", text: BROKEN, prompt: "The open song has mistakes and does not compile. Mend it, also fix notes that clash with the written chords and tracks that are far too loud, and then add drums and keys to the chorus. Keep the melody and the order of the sections.", wanted: { bars: [12, 12], tempo: [96, 96], tracks: 4, sections: 2, chords: true } },
];
/** What every task says besides its own words. */
export const RULES = "Use only the tools of the server `soraoto`: an app that composes songs from a text. Nobody can answer questions, so decide by yourself. The song that is open in the app when you stop is your result. Check it, listen to its numbers, and improve it before you stop. Do not copy an existing song.";
