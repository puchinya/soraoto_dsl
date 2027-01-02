// The syntax tree. Every node says where it was written, so a tool can replace one part and keep the rest of the text.

/** Offsets in UTF-16 units: `source.slice(from, to)`. Children are in the order of the text and inside their parent. */
export interface Span { from: number; to: number }
/** A word of the text as it was written. */
export interface Word extends Span { text: string }
/** Something that could not be read. The rest goes on after it. */
export interface Bad extends Span { kind: "bad" }

// Values. `text` is as written, and values.ts reads it.
export type Atom = Word & { kind: "number" | "fraction" | "pitch" | "path" | "position" | "key" };
export type Text = Span & { kind: "string"; value: string };
export type Call = Span & { kind: "call"; name: Word; args: Argument[] };
export type Ref = Span & { kind: "ref"; name: string; args?: Argument[] };
export type Argument = Span & { name?: Word; value: Expr };
export type Component = Span & { kind: "component"; path: Atom; settings: Settings };
export type Block = Span & { kind: "block"; lets: Let[]; result: Expr };
export type Expr =
  | Atom | Text | Call | Ref
  | Span & { kind: "list"; items: Expr[] }
  | Span & { kind: "group"; of: Expr }
  | Span & { kind: "range"; low: Expr; high: Expr }
  | Span & { kind: "unary"; op: string; of: Expr }
  | Span & { kind: "binary"; op: string; left: Expr; right: Expr }
  | Span & { kind: "field"; of: Expr; name: Word }
  | Span & { kind: "index"; of: Expr; at: Expr }
  | Span & { kind: "with"; of: Expr; updates: { name: Word; value: Expr }[] }
  | Span & { kind: "if"; test: Expr; then: Block; else: Block | Expr }
  | Span & { kind: "match"; of: Expr; arms: Arm[] }
  | Span & { kind: "pipe"; of: Expr; stages: Stage[] };
export type Arm = Span & { pattern: Word & { kind: "any" | "name" | "number" | "string" }; test?: Expr; body: Block };
export type Stage = Span & { name: Word; args?: Argument[]; parameters?: Word[]; body?: Block };
export type Value = Expr | Component;

// Settings and mixing
export type Setting<More = never> = Span & { kind: "setting"; name: Word; value: Value | Settings | More };
export type Settings<More = never> = Span & { kind: "settings"; items: (Setting<More> | State | Files | Slots | Bad)[] };
/** What stands in braces after a note. A curve may stand there as it is. */
export type Attributes = Settings<Curve>;
/** What a plugin keeps in the song beside its parameters (spec §70.5). state.ts reads the values. */
export type State = Span & { kind: "state"; record: Record };
export type Files = Span & { kind: "files"; items: (Span & { kind: "file"; name: Text; hash: Text } | Bad)[] };
/** Files of the user that the plugin shares between songs (spec §70.6). */
export type Slots = Span & { kind: "slots"; items: (Span & { kind: "slot"; name: Word; files: Files } | Bad)[] };
export type Record = Span & { kind: "record"; items: (Span & { kind: "entry"; key: Word | Text; value: Data } | Bad)[] };
export type Data = Text | Record | Word & { kind: "data_number" | "constant" } | Span & { kind: "data_list"; items: Data[] } | Span & { kind: "bytes"; of: Text };
/** One place of a `.soraoto.user` file (spec §70.11). */
export type Place = Span & { kind: "place"; name: Word; plugin: Word; view?: Record; state?: Record };
export type Effects = Span & { kind: "effects"; items: (Component | Atom | Ref | Bad)[] };
export type Send = Span & { kind: "send"; target: Word; amount: Expr; pre: boolean };
/** An output of the instrument beside the main one, and where it goes. */
export type Output = Span & { kind: "output"; output: Word; target: Word };
export type Duck = Span & { kind: "duck"; source: Atom; amount: Expr; settings?: Settings };
export type Modulation = Span & { kind: "modulation"; target: Atom; amount: Expr; settings: Settings };
export type MixItem =
  | Setting | Bad
  | Span & { kind: "humanize"; settings: Settings }
  | Span & { kind: "apply"; calls: Call[] }
  | Effects
  | Span & { kind: "sends"; items: (Send | Bad)[] }
  | Span & { kind: "outputs"; items: (Output | Bad)[] }
  | Span & { kind: "ducks"; items: (Duck | Bad)[] }
  | Span & { kind: "modulations"; items: (Modulation | Bad)[] }
  /** What a linear track plays (spec §41.1). */
  | Audio | Takes;
export type Track = Span & { kind: "track"; name: Word; base?: Word; items: MixItem[] };
export type Group = Span & { kind: "group"; name: Word; items: (Track | Group | MixItem)[] };
export type Strip = Span & { kind: "bus" | "instrument"; name: Word; items: MixItem[] } | Span & { kind: "master"; items: MixItem[] };

// Definitions
export type TypeName = Span & { name: Word; of?: TypeName };
export type Parameter = Span & { name: Word; type?: TypeName; default?: Expr };
export type Piped<T> = Span & { kind: "piped"; of: T; stages: Call[] };
export type LetValue = Value | Block | Piped<Pattern> | Piped<Chords> | Lyrics | Curve | Effects;
/** `sort` is the word before the braces: `notes`, `drums`, `chords`, `lyrics`, `curve` or `effects`. */
export type Let = Span & { kind: "let"; name: Word; parameters?: Parameter[]; sort?: string; value: LetValue };
export type Macro = Span & { kind: "macro"; name: Word; parameters: Parameter[]; type: TypeName; body: Block };

// Bars. The items of a bar are `T`; a bar that could not be read has `bad`.
export type Bar<T> = Span & { kind: "bar"; items: T[]; /** `%` or `%*3`. */ again?: number; bad?: true };
export type Repeat<T> = Span & { kind: "repeat"; bars: (Bar<T> | Repeat<T>)[]; times: number };
/** What follows the last bar line. */
export type Tail<T> = Span & { kind: "tail"; items: T[] };
export type Unit = Word & { kind: "unit" };
export type Strength = Word & { kind: "strength" };
export type Pitch = Word & { kind: "pitch" };
export type Stack = Span & { kind: "stack"; pitches: Pitch[] };
export type Note = Span & {
  kind: "note"; sound: Pitch | Word & { kind: "tone" | "chord" } | Stack | Ref;
  duration?: Word; mark?: Word; strength?: Word; attributes?: Attributes; times: number;
};
export type Hold = Span & { kind: "rest"; duration?: Word } | Span & { kind: "tie"; duration?: Word };
export type NoteItem = Note | Hold | Unit;

export type Common =
  | Span & { kind: "loop"; pattern: Pattern }
  | Span & { kind: "pickup"; pattern: Pattern }
  | Span & { kind: "at"; first: number; last: number; pattern: Pattern }
  | Span & { kind: "voice"; name: Word; pattern: Pattern }
  | Span & { kind: "voicing"; value: Expr }
  | Span & { kind: "free"; items: (FreeNote | Bad)[] }
  | Audio
  | Takes;
export type FreeNote = Span & { kind: "free_note"; at: Atom; sound: Pitch | Stack | Word & { kind: "lane" }; length: Atom; strength?: Word; attributes?: Attributes };
export type Audio = Span & { kind: "audio"; items: (Clip | Bad)[] };
export type Clip = Span & { kind: "clip"; at: Atom; file: Text; settings?: Settings<Warp> };
/** Markers that say where places of a file are heard (spec §64.6). */
export type Warp = Span & { kind: "warp"; items: (WarpMarker | Bad)[] };
export type WarpMarker = Span & { kind: "marker"; source: Expr; target: Expr };
export type Takes = Span & { kind: "takes"; items: (Take | Comp | Span & { kind: "crossfade"; value: Expr } | Bad)[] };
export type Take = Span & { kind: "take"; name: Word; items: (Clip | Bad)[] };
/** `take` is `_` for silence. */
export type CompRow = Span & { kind: "row"; at: Atom; take: Word };
export type Comp = Span & { kind: "comp"; items: (CompRow | Bad)[] };
export type Cells = Word & { kind: "cells" } | Hold;
export type Lane = Span & { kind: "lane"; name: Word; bars: (Bar<Cells> | Repeat<Cells>)[] };
export type PatternItem = Common | Unit | Strength | Bar<NoteItem> | Repeat<NoteItem> | Tail<NoteItem> | Lane | Ref | Bad;
/** With `lanes`, the items are lanes, and the first one may be the fragment that they change. */
export type Pattern = Span & { kind: "pattern"; items: PatternItem[]; lanes: boolean };

export type ChordItem = Word & { kind: "symbol"; duration?: Word } | Ref & { duration?: Word } | Hold;
export type Chords = Span & { kind: "chords"; items: (Bar<ChordItem> | Repeat<ChordItem> | Tail<ChordItem> | Span & { kind: "loop"; chords: Chords })[] };
export type Point = Span & { kind: "point"; level: Expr; goal?: Expr; duration?: Word; ease?: Word };
export type CurveItem = Point | Hold | Unit;
export type Curve = Span & { kind: "curve"; items: (Bar<CurveItem> | Repeat<CurveItem> | Tail<CurveItem>)[] };
export type Lyrics = Span & { kind: "lyrics"; items: (Text | Ref | Setting | Bad)[] };

// Sections
/** Where a copied part comes from: a path, or the chords of the section. */
export type Source = Atom | Span & { kind: "section_chords" };
export type SectionItem =
  | Let | Bad
  | Span & { kind: "part"; name: Word; value: Pattern | Source; stages: Call[] }
  | Span & { kind: "harmony"; value: Chords | Atom; stages: Call[] }
  /** `target` is `tempo`, `meter` or a path. */
  | Span & { kind: "automation"; target: Word; value: Expr | Curve }
  | Span & { kind: "words"; target: Word; verse?: number; lyrics: Lyrics };
export type Section = Span & { kind: "section"; name: Word; bars?: number; base?: Word; items: SectionItem[] };
export type Arrangement = Span & { kind: "arrangement"; items: (Span & { kind: "play"; name: Word; args?: Argument[]; times: number } | Bad)[] };

export type Top =
  | Span & { kind: "song_setting"; name: Word; value: Expr }
  | Span & { kind: "import"; file: Text; plugin?: Word; /** `file` is the ID of a plugin, without quotes. */ byId?: true }
  | Span & { kind: "render"; name: Word; settings: Settings }
  | Span & { kind: "export"; settings: Settings }
  | Let | Track | Group | Strip | Section | Arrangement | Macro | Bad;
export type File = Span & { kind: "file"; items: Top[] };
