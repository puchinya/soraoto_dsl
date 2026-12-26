// What an AI agent of the browser can do here (WebMCP). Nothing here deletes a song, saves a file or touches Google Drive.
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import type { Catalog, Diagnostic } from "../../../engine/compiler/index.ts";
import { type Change, sorted } from "../edit/text.ts";
import { titleOf } from "./library.ts";
import { type Made, errorsOf } from "./song.ts";
import type { Studio } from "./studio.ts";

export interface AgentTool {
  name: string; title: string; description: string;
  /** JSON Schema of the input. */
  input: { type: "object"; properties: Record<string, object>; required?: string[]; additionalProperties: false };
  /** Changes nothing, not even what sounds or which song is open. */
  reads: boolean;
  /** Gives texts that somebody else may have written. */
  foreign: boolean;
  run(input: Record<string, unknown>): Promise<object | string>;
}
export interface Around {
  studio: Studio;
  catalog(): Promise<Catalog>;
  /** Compiles a text as if it were the open song. */
  compile(text: string): Promise<Made>;
  /** Reads a file of the skill. */
  skill(file: string): Promise<string>;
  /** Browsers let a page sound only after the user did something in it. */
  maySound(): boolean;
  /** Shows the song instead of the welcome screen. */
  shown(): void;
}

export const TOPICS = ["overview", "notes", "repeats", "drums", "chords", "structure", "fragments", "macros", "mix", "automation", "lyrics", "mistakes"] as const;
/** Characters of one answer. Agents may cut or refuse longer ones. */
export const LIMIT = 1500;
const ROOM = 1100, MOST = 8;

const text = (description: string) => ({ type: "string", description }), whole = (description: string) => ({ type: "integer", minimum: 1, description });
const object = (properties: Record<string, object> = {}, ...required: string[]) => ({ type: "object" as const, properties, ...(required.length && { required }), additionalProperties: false as const });
const cut = (s: string, most: number) => (s.length > most ? `${s.slice(0, most - 1)}…` : s);

/** As many as an answer has room for, and how many are left. */
function some<T>(list: readonly T[], room = ROOM): { shown: T[]; more?: number } {
  const shown: T[] = [];
  for (const x of list) { room -= JSON.stringify(x).length + 1; if (room < 0 && shown.length) break; shown.push(x); }
  return { shown, ...(shown.length < list.length && { more: list.length - shown.length }) };
}
const mistakes = (list: readonly Diagnostic[]) => { const { shown, more } = some(list.slice(0, MOST).map((d) => ({ line: d.line, column: d.column, ...(!d.file.endsWith("/song.soraoto") && { file: d.file }), message: cut(d.message, 200) }))); return { list: shown, more: (more ?? 0) + Math.max(0, list.length - MOST) }; };
function report(made: Made) {
  const errors = errorsOf(made), warnings = made.diagnostics.filter((d) => d.severity !== "error"), wrong = mistakes(errors);
  return { ok: !errors.length, ...(errors.length && { errors: wrong.list, ...(wrong.more && { more_errors: wrong.more }) }), ...(warnings.length && { warnings: warnings.length, ...(!errors.length && { first_warnings: mistakes(warnings.slice(0, 3)).list }) }) };
}
const parameter = (p: CatalogParameter) => `${p.path}: ${p.values ? p.values.join("|") : p.type === "bool" ? "true|false" : `${p.min}..${p.max}${p.unit === "none" ? "" : ` ${p.unit}`}`} = ${p.default}${p.automation === "none" ? " (fixed)" : ""}`;

export function agentTools({ studio, catalog, compile, skill, maySound, shown }: Around): AgentTool[] {
  const { session, library } = studio, none = { error: "No song is open. Use list_songs and open_song, or create_song." }, busy = { error: "The app is busy, for example with an export. Try again soon." };
  /** The open song after everything that was typed is compiled. */
  const open = async () => { if (!studio.desk.song || !session.document) return null; await session.settle(); return session.document.text; };
  const title = () => session.state.made?.song.title || titleOf(studio.desk.song!);

  return [{
    name: "read_soraoto_skill", title: "Read the soraotoDSL skill", reads: true, foreign: false,
    description: "Explains soraotoDSL, the text language that songs are written in, with examples. Read the overview before you write or change a song, then the topics that you need.",
    input: object({ topic: { type: "string", enum: [...TOPICS], description: "What to read. Begin with overview." } }),
    async run({ topic = "overview" }) {
      if (!TOPICS.includes(topic as never)) return { error: `Unknown topic. Topics: ${TOPICS.join(", ")}` };
      return skill(topic === "overview" ? "SKILL.md" : `references/${topic}.md`);
    },
  }, {
    name: "list_sounds", title: "List sounds and effects", reads: true, foreign: false,
    description: "Lists the instruments and effects that a song can use, with their presets. With a name, lists the parameters of that one: range and default.",
    input: object({ name: text("An instrument or effect, such as SuperSynth or Reverb."), find: text("Only parameters with this in their name, such as filter.") }),
    async run({ name, find = "" }) {
      const all = await catalog();
      if (name === undefined) return Object.fromEntries(["instrument", "effect"].map((kind) => [`${kind}s`, Object.fromEntries(Object.entries(all).filter(([, e]) => e.kind === kind).map(([n, e]) => [n, Object.keys(e.presets).join(" ")]))]));
      const entry = all[String(name).split(".")[0]];
      if (!entry) return { error: `Unknown name. Names: ${Object.keys(all).join(", ")}` };
      const { shown: parameters, more } = some(entry.parameters.filter((p) => p.path.includes(String(find))).map(parameter));
      return { parameters, ...(more && { more, hint: "Use find to see the others." }) };
    },
  }, {
    name: "list_songs", title: "List songs", reads: true, foreign: true,
    description: "Lists the songs of the user and the samples of the app, with the ids that open_song takes.",
    input: object({ find: text("Only songs with this in their title.") }),
    async run({ find = "" }) {
      const all = [...library.shelf.songs.filter((s) => !s.gone).map((s) => ({ id: s.id, title: titleOf(s), kind: "own" })), ...(studio.desk.samples ?? []).map((s) => ({ id: s.id, title: s.title, kind: "sample" }))];
      const { shown: songs, more } = some(all.filter((s) => s.title.toLowerCase().includes(String(find).toLowerCase())).map((s) => ({ ...s, title: cut(s.title, 80) })));
      return { songs, ...(more && { more, hint: "Use find to see the others." }) };
    },
  }, {
    name: "open_song", title: "Open a song", reads: false, foreign: true,
    description: "Opens a song in the app in place of the one that is open. The other one stays saved.",
    input: object({ id: text("An id from list_songs.") }, "id"),
    async run({ id }) {
      if (session.busy) return busy;
      if (library.song(String(id)) && !library.song(String(id))!.gone) await studio.openSong(String(id));
      else if (studio.desk.samples?.some((s) => s.id === id)) await studio.openSample(String(id));
      else return { error: "No song has this id. Use list_songs." };
      if (await open() === null) return { error: "The song could not be opened." };
      shown();
      return { opened: title() };
    },
  }, {
    name: "read_song", title: "Read the open song", reads: true, foreign: true,
    description: "Reads the text of the open song. Without from_line, gives the title, the mistakes and an outline with line numbers. With from_line, gives the text from there and the line to go on with.",
    input: object({ from_line: whole("The first line to read, from 1.") }),
    async run({ from_line }) {
      const source = await open(), { made } = session.state;
      if (source === null) return none;
      const lines = source.split("\n");
      if (from_line === undefined) {
        const parts = lines.flatMap((line, i) => { const at = /^\s*(let|track|group|bus|master|instrument|section|arrangement|macro)\b\s*([^\s={(]*)/.exec(line); return at ? [`${i + 1} ${at[1]} ${at[2]}`.trim()] : []; }), { shown: outline, more } = some(parts, 700);
        return { title: cut(title(), 80), lines: lines.length, playing: session.state.mode === "playing", outline, ...(more && { more_in_outline: more }), ...(made && some(report(made).errors ?? [], 400).shown.length && { errors: some(report(made).errors!, 400).shown }) };
      }
      const first = Number(from_line);
      if (!(first >= 1 && first <= lines.length)) return { error: `The song has the lines 1 to ${lines.length}.` };
      const { shown: part } = some(lines.slice(first - 1)), next = first + part.length;
      return { text: part.join("\n"), ...(next <= lines.length && { next_line: next }) };
    },
  }, {
    name: "check_song", title: "Check a text", reads: true, foreign: false,
    description: "Checks a whole song in soraotoDSL without changing anything. Gives the line and column of each mistake.",
    input: object({ text: text("The whole text of the song.") }, "text"),
    async run({ text }) { return report(await compile(String(text))); },
  }, {
    name: "create_song", title: "Create a song", reads: false, foreign: false,
    description: "Saves a text in soraotoDSL as a new song of the user and opens it. No other song changes. A text with mistakes is refused and the mistakes are listed.",
    input: object({ text: text("The whole text of the song, with title, tracks and at least one section.") }, "text"),
    async run({ text }) {
      if (session.busy) return busy;
      const found = report(await compile(String(text))), before = studio.desk.song?.id;
      if (!found.ok) return { created: false, ...found };
      await studio.addSong(String(text));
      if (!studio.desk.song || studio.desk.song.id === before) return { created: false, error: "The song could not be saved." };
      shown();
      await open();
      session.say("ok", "said.agentMade");
      return { created: true, title: title(), ...found };
    },
  }, {
    name: "edit_song", title: "Change the open song", reads: false, foreign: false,
    description: "Replaces parts of the open song, all in one step that the user can undo. Each old_text must be in the song exactly once, so copy it from read_song with enough around it. A change that brings a new mistake is refused.",
    input: object({ edits: { type: "array", minItems: 1, description: "The replacements.", items: object({ old_text: text("Text of the song, exactly as it is."), new_text: text("What to put there. Empty to delete it.") }, "old_text", "new_text") } }, "edits"),
    async run({ edits }) {
      const source = await open();
      if (source === null) return none;
      if (!Array.isArray(edits) || !edits.length) return { error: "edits must be a list with old_text and new_text." };
      const changes: Change[] = [];
      for (const [i, e] of edits.entries()) {
        const was = String(e?.old_text ?? ""), from = was ? source.indexOf(was) : -1;
        if (from < 0 || source.indexOf(was, from + 1) >= 0) return { changed: false, error: `edits[${i}].old_text is ${from < 0 ? "not in the song" : "in the song more than once"}.` };
        changes.push({ from, to: from + was.length, text: String(e.new_text ?? "") });
      }
      const order = sorted(changes);
      if (order.some((c, i) => i && c.from < order[i - 1].to)) return { changed: false, error: "Two edits touch the same text." };
      const next = order.reduceRight((all, c) => all.slice(0, c.from) + c.text + all.slice(c.to), source);
      if (next === source) return { changed: false, error: "The new text is the same." };
      let moved = false;
      const refused = await session.edit((now) => { moved = now !== source; return moved ? [] : order; }, { said: { key: "said.agentEdited" } });
      if (moved) return { changed: false, error: "The user changed the song just now. Read it again." };
      if (refused) return { changed: false, ...report(await compile(next)) };
      return { changed: true, ...(session.state.made && report(session.state.made)) };
    },
  }, {
    name: "play_song", title: "Play", reads: false, foreign: false,
    description: "Plays the open song aloud, from the beginning or from a section. Use it when the user wants to hear the song.",
    input: object({ section: text("The name of a section to begin with.") }),
    async run({ section }) {
      if (await open() === null) return none;
      if (session.busy) return busy;
      if (!maySound()) return { playing: false, error: "The browser allows sound only after the user has clicked in the page. Ask them to press Play." };
      const { made } = session.state, at = section === undefined ? undefined : made?.song.sections.find((s) => s.name === section);
      if (section !== undefined && !at) return { playing: false, error: `No such section plays. Sections: ${[...new Set(made?.song.sections.map((s) => s.name))].join(", ")}` };
      shown();
      await session.play(at ? at.start.minus(made!.song.start).value : 0);
      const playing = session.state.mode === "playing";
      return { playing, ...(!playing && { error: "The song cannot play now.", ...(session.state.made && report(session.state.made)) }) };
    },
  }, {
    name: "stop_song", title: "Stop", reads: false, foreign: false,
    description: "Stops the playing song.",
    input: object(),
    async run() { if (session.state.mode === "playing") await session.stop(); return { playing: session.state.mode === "playing" }; },
  }];
}

// Two shapes of the same thing. Chrome has the first and is moving to the second, which is the one in the draft of the specification.
interface ModelContext { registerTool(tool: object): Promise<unknown> }
interface ToolManager { registerTool(tool: object): Promise<unknown> }
/** Offers the tools to the browser. False when it has no WebMCP. */
export async function offer(tools: readonly AgentTool[], { document, window }: { document: { modelContext?: ModelContext }; window: { toolManager?: ToolManager } }) {
  const { toolManager } = window, { modelContext } = document;
  if (!toolManager && !modelContext) return false;
  for (const { name, title, description, input: inputSchema, reads, foreign, run } of tools) {
    const execute = (input?: Record<string, unknown>) => run(input ?? {});
    if (toolManager) await toolManager.registerTool({ name, naturalLanguageProperties: { title, description, inputSchema, outputSchema: {}, annotations: { effectHint: reads ? "none" : "modifies", outputTrustHint: foreign ? "untrusted" : "trusted" } }, execute });
    else await modelContext!.registerTool({ name, title, description, inputSchema, annotations: { readOnlyHint: reads, untrustedContentHint: foreign }, execute });
  }
  return true;
}
