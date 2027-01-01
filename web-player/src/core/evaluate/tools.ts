// The tools that let an AI agent judge the open song: what they take, and answers that are short enough.
import type { Song } from "../../../../engine/compiler/song.ts";
import type { AgentTool } from "../agent.ts";
import { EDITS, type Failure, ROOM, classed, cut, fail, object, report, some, text, whole } from "../answers.ts";
import type { OpenWriter } from "../formats.ts";
import { revisionOf } from "../excerpt.ts";
import { type Job, Jobs } from "../jobs.ts";
import { type Made, errorsOf } from "../song.ts";
import type { Studio } from "../studio.ts";
import { LABELS, type Question, type Questions, trimmed } from "./ask.ts";
import type { Hands } from "./hands.ts";
import { lineOf, differentLines } from "./lines.ts";
import { LISTENS, type Listen, MODES, type Mode, around, listen, besideIn, mostSeconds, pieces, voiceIn } from "./listen.ts";
import { RATE, WIDTH } from "./meter.ts";
import { COMPARED, NOTE_ABOUT, type NoteAbout, readNotes, readNumbers } from "./notes.ts";
import { type Range, barsOf, noteName, rangeOf, sectionName, textOfRange } from "./places.ts";
import type { Kept, Outcome, RenderJob, Renders } from "./renders.ts";
import { fitted } from "./short.ts";
import { type Row, SOUND_ABOUT, type SoundAbout, character, compared, perEffect, faults, levelOf, measure, resonances, summary, unheard } from "./sound.ts";
import { HOW, type NoteSaid, SAID_COLUMNS, allSaid, said, saidCompared, saidFindings, saidRows } from "./phonemes.ts";
import { COLUMNS, COUNTS, type NoteSung, findings, noteRows, overall, stretch, sungCompared, tracksIn, vocal } from "./vocal.ts";
import { CLEAR_COLUMNS, LIMITS, type NoteClear, allClear, clearCompared, clearRows, clearly, unclear } from "./words.ts";
import { PHRASE_NAMES, type Phrase } from "./trial.ts";
import type { Voice } from "./voice.ts";

export interface Judged { studio: Studio; renders: Renders; asks: Questions; hands: Pick<Hands, "read" | "voice" | "beside">; writers(): { open: OpenWriter; close(): void }; /** The text of the open song once it is compiled. */ open(): Promise<string | null>; /** A text or changes that are not in the song, compiled. Undefined when the input has neither. */ playable(input: Record<string, unknown>): Promise<{ source: string; base: string; made: Made } | { error: string } | undefined> }
const NONE = fail("no_song", "No song is open. Use list_songs and open_song, or create_song."), FIRST = "Nothing is rendered. Call render_song first.";
const EMPTY = fail("song_has_mistakes", "The song has no bars yet, or mistakes. Use check_song.");
/** Seconds that a call may wait for a render. Some agents give up a call after about 20. */
const WAIT = 8;
const BY = ["whole", "section", "bar", "channel"] as const, EFFECT = "effect";
const ABOUT = [...SOUND_ABOUT, "vocal", "words", "phonemes", ...NOTE_ABOUT];
/** Topics of one call. More would leave too little room for each. */
const TOGETHER = 6;
/** Topics about the sound that give no difference to other bars. */
const ALONE = ["masking", "faults"];
const round = (x: number, digits = 2) => +x.toFixed(digits);
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Of a question: characters of it and of a choice, and seconds of its sounds. */
const ASKED = 200, CHOICE = 40, HEARD = 60;
const BARS = { from_bar: { type: "integer", minimum: 0, description: "The first bar. A pickup is bar 0." }, to_bar: { type: "integer", minimum: 0, description: "The last bar, which is included." } };
const SECTION = text("A section instead of the bars, such as Chorus, or Chorus 2 for its second time.");
const RENDER = text("The number of a render, such as r1. The newest one when left out.");

/** `41-56 Hook`. */
const called = (song: Song, range: Range) => { const { bars, sections } = textOfRange(song, range); return cut(sections ? `${bars} ${sections}` : bars, 60); };
/** 160 Hz, where what tells of speech begins, among the bands of the tables. */
const THIRD_OF_SPEECH = 9;
/** Rows from the place that the last answer named, as many as there is room for. */
function rowsFrom(rows: readonly Row[], from: unknown, room = ROOM) {
  const first = Math.max(1, Math.trunc(Number(from)) || 1), { shown, more } = some(rows.slice(first - 1), room);
  return { rows: shown, ...(more && { next_from: first + shown.length, more }) };
}

export function evaluateTools({ studio, renders, asks, hands, writers, open, playable }: Judged): AgentTool[] {
  const { session } = studio;
  /** Rendering takes all threads. */
  const engaged = () => { const { mode } = session.state; return mode === "playing" || mode === "starting" ? fail("user_plays", "The user is playing the song. Try again when it has stopped.") : mode !== "idle" ? fail("busy", "The app is busy, for example with an export. Try again soon.") : undefined; };
  /** Neither a song nor a candidate that was rendered. */
  const nothing = async () => await open() === null && !renders.all.length;
  /** A song that can be rendered now, or why not. */
  const ready = async () => {
    if (await open() === null) return NONE;
    const { made } = session.state, not = engaged();
    if (not) return not;
    if (!made || errorsOf(made).length) return { ...fail("song_has_mistakes", "The song has mistakes. Mend them first."), ...(made && report(made)) };
    return { made };
  };
  /** `revision` is that of what was rendered. When the song is another one now, its own comes with it. */
  const marks = (k: Kept) => ({ revision: revisionOf(k.source), ...(k.kind === "range" && { draft: true }), ...(k.base !== undefined && !renders.current(k) && { candidate: true }), ...(renders.outdated(k) && { outdated: true, song_is_now: revisionOf(session.document?.text ?? "") }) });
  const find = (id: unknown): Kept | Failure => {
    const k = id === undefined || id === "" ? renders.latest() : renders.get(String(id));
    return k ?? (renders.all.length ? fail("not_found", `There is no such render. Kept: ${renders.all.map((x) => x.id).join(", ")}`) : fail("not_rendered", FIRST));
  };
  const channelIn = (k: Kept, name: unknown): string | Failure => {
    const names = k.heard.channels.map((c) => c.name);
    if (name === undefined || name === "") return names.at(-1)!;
    return names.find((n) => n === name) ?? names.find((n) => n.toLowerCase() === String(name).toLowerCase()) ?? fail("not_found", `No such channel. Channels: ${cut(names.join(", "), 800)}`);
  };
  /** Lines are only true for the song as it is now, and those of a candidate for its own text. */
  const linesOf = (k?: Kept) => { const source = k?.source ?? session.state.source; return !k || k.base !== undefined || renders.current(k) ? lineOf(source, studio.parts(source).map((m) => [m.name, m.text])) : () => undefined; };
  /** What a job made, in the words of the tool that began it. */
  const words = new WeakMap<RenderJob, (out: Outcome) => object>();
  /** What a job of render_song does or did. What the instruments themselves keep cannot be seen from here. */
  const processing = (job: RenderJob) => {
    const from = renders.originOf(job);
    return from && { processing: "kept" in from ? { kind: "kept_render", ...(from.kept.job && { made_by_job: from.kept.job }) } : { kind: "new_render", why: from.why, ...(from.like && { same_request_as: from.like }), instrument_cache: "unknown" } };
  };
  /** How a job goes, in the same words for all that asks. */
  const stateOf = (job: RenderJob): object => {
    const { id, end } = job;
    if (!end) return { job: id, state: "running", percent: Math.min(99, Math.floor(100 * job.share)), seconds: Math.round(job.took / 1000), ...processing(job), next: "Call get_render_status with this job until state is not running." };
    job.told = true;
    return "result" in end ? { job: id, state: "done", ...words.get(job)!(end.result), ...processing(job) } : "error" in end ? { job: id, state: "failed", ...fail("render_failed", cut(end.error, 800)) } : { job: id, state: "cancelled", reason: end.cancelled };
  };
  /** The answer to the call that wants a job. One that an earlier call began is told as such. */
  const begun = (job: RenderJob, say: (out: Outcome) => object): object => {
    const joined = words.has(job) && !!renders.originOf(job), kind = job.end ? "finished_job" : "running_job";
    if (!words.has(job)) words.set(job, say);
    return { ...stateOf(job), ...(joined && { processing: { kind } }) };
  };
  const jobOf = (id: unknown): RenderJob | Failure => renders.jobs.get(id === undefined || id === "" ? undefined : String(id)) ?? fail("job_lost", `${id ? "There is no such job" : "No render was begun"}. The page may have been loaded anew, or another song opened. Call render_song.`);
  const lost = ({ missing }: Kept) => missing.length > 0 && { missing_files: cut(missing.join(", "), 200), note: "Plugins without their files do not sound as the song says." };
  const place = (v: unknown) => { const at = /^(\d+)(?:-(\d+))?$/.exec(String(v)); return at ? { from_bar: Number(at[1]), to_bar: Number(at[2] ?? at[1]) } : { section: v }; };

  /** The notes of a channel as they are sung, from the sound before its effects where that is kept. */
  const sungIn = async (k: Kept, channel: unknown, range: Range): Promise<{ name: string; from: string; notes: NoteSung[]; voice: Voice; start: number } | Failure> => {
    const able = k.heard.channels.filter((c) => tracksIn(k.heard, c.name).length).map((c) => c.name), name = channel === undefined || channel === "" ? undefined : channelIn(k, channel);
    if (typeof name === "object") return name;
    if (name === undefined || !able.includes(name)) return fail("not_measurable", `vocal and words need a channel with notes of one voice. Channels: ${cut(able.join(", "), 800)}`);
    if (!k.sound) return fail("sound_not_kept", `The sound of ${k.id} is not kept. ${k.silent ?? ""} Call render_song again.`);
    const dry = k.sound.before.get(name), [from, to] = stretch(k.heard, range), { voice, start } = await voiceIn(hands, k, dry ?? k.sound.taps.get(name)!, from, to);
    return { name, from: dry !== undefined ? "before its effects" : k.heard.channels.find((c) => c.name === name)!.tables.dry ? "after its effects" : "no effects", notes: vocal(k.heard, name, range, voice, start), voice, start };
  };
  /** The same notes, and how clearly their words come through beside the other tracks. */
  const clearIn = async (k: Kept, channel: unknown, range: Range): Promise<{ name: string; from: string; notes: NoteClear[] } | Failure> => {
    const sung = await sungIn(k, channel, range);
    if ("error" in sung) return sung;
    const master = k.heard.channels.at(-1)!.name, alone = k.heard.channels.length < 2, near = alone ? undefined : {
      ...await besideIn(hands, k, k.sound!.taps.get(sung.name)!, k.sound!.taps.get(master)!, ...stretch(k.heard, range)),
      cover: (bar: number, band: number) => { const at = (bar - k.heard.range.from) * WIDTH + band + THIRD_OF_SPEECH, others = k.heard.channels.filter((c) => (c.kind === "track" || c.kind === "instrument") && c.name !== sung.name).map((c) => ({ name: c.name, power: c.tables.post.left[at] + c.tables.post.right[at] })); return others.filter((o) => o.power > 0).sort((a, b) => b.power - a.power)[0]?.name; },
    };
    return { name: sung.name, from: sung.from, notes: clearly(sung.notes, sung.voice, sung.start, near) };
  };

  /** What the voice of a channel said. It needs no sound, so it is there even when that is not. */
  const saidOf = (k: Kept, channel: unknown, range: Range): { name: string; notes: NoteSaid[] } | Failure => {
    const { song, channels } = k.heard, telling = new Set(k.said.map((p) => p.track)), able = channels.filter((c) => song.tracks.some((t) => t.channel === c.name && telling.has(t.name))).map((c) => c.name), name = channel === undefined || channel === "" ? undefined : channelIn(k, channel);
    if (typeof name === "object") return name;
    if (name === undefined || !able.includes(name)) return fail("not_measurable", able.length ? `phonemes needs a channel whose instrument tells them. Channels: ${cut(able.join(", "), 800)}` : "No instrument of this song tells its phonemes. about: words estimates from the sound how clear the words are.");
    return { name, notes: said(song, range, song.tracks.filter((t) => t.channel === name && telling.has(t.name)).map((t) => t.name), k.said) };
  };

  /** One topic of measure_song. */
  const one = async ({ about, render, from_bar, to_bar, section, channel, by = "whole", worst, compare_to, from }: Record<string, unknown>): Promise<object> => {
    const notes = NOTE_ABOUT.includes(about as NoteAbout), words = about === "words", speaks = about === "phonemes", sings = words || speaks || about === "vocal", ways: readonly string[] = sings ? ["whole", "note"] : about === "effects" ? [...BY, EFFECT] : BY;
    if (!ABOUT.includes(about as string)) return { error: `Topics: ${ABOUT.join(", ")}` };
    if (!ways.includes(by as string)) return { error: `by is one of ${ways.join(", ")}` };
    if (sings && compare_to !== undefined && compare_to !== "") return { error: `${about} does not compare bars. compare_renders with about: ${about} compares two renders.` };
    if (await nothing()) return NONE;
    const k = notes && (render === undefined || render === "") ? undefined : find(render);
    if (k && "error" in k) return k;
    const song = k?.heard.song ?? session.state.made?.song;
    if (!song || !barsOf(song).length) return EMPTY;
    const within = k?.heard.range, range = rangeOf(song, { from_bar, to_bar, section }, within), other = compare_to === undefined || compare_to === "" ? undefined : rangeOf(song, place(compare_to), within);
    if ("error" in range) return range;
    if (other && "error" in other) return other;
    const compares = notes ? COMPARED.has(about as string) : !ALONE.includes(about as string), how = by as (typeof BY)[number], most = worst === undefined ? undefined : Math.max(1, Number(worst) || 1), head = { ...(k && { render: k.id }), ...textOfRange(song, range), ...(other && (compares ? { comparison: { current: called(song, range), reference: called(song, other), delta: "current - reference" } } : { compared: false })), ...(k && marks(k)) }, line = linesOf(k);
    if (notes) {
      const track = channel === undefined || channel === "" ? undefined : song.tracks.find((t) => t.name.toLowerCase() === String(channel).toLowerCase())?.name;
      if (channel && track === undefined) return fail("not_found", `No such track. Tracks: ${cut(song.tracks.map((t) => t.name).join(", "), 800)}`);
      const { rows, missing, top } = readNumbers(song, { about: about as NoteAbout, range, channel: track, by: how, compare: other }, line, most !== undefined);
      return { ...head, ...(from === undefined && top), ...rowsFrom(most ? rows.slice(0, most) : rows, from, 850), ...(missing && { not_measured: missing }), ...(!rows.length && !missing && { note: "Nothing found." }) };
    }
    if (speaks) {
      const out = saidOf(k!, channel, range);
      if ("error" in out) return out;
      const top = { ...head, channel: out.name };
      if (!out.notes.length) return { ...top, note: "No notes in these bars." };
      if (by === "note") {
        const first = Math.max(1, Math.trunc(Number(from)) || 1), { shown, more } = some(saidRows(out.notes, line).slice(first - 1, most === undefined ? undefined : first - 1 + most), 850);
        return { ...top, ...(from === undefined && { how: HOW }), columns: SAID_COLUMNS, rows: shown, ...(more && { next_from: first + shown.length, more }) };
      }
      const rows = saidFindings(out.notes, line);
      return { ...top, ...(from === undefined && allSaid(out.notes)), ...rowsFrom(most ? rows.slice(0, most) : rows, from, 850), hint: "by: note lists the phonemes of every note." };
    }
    if (words) {
      const out = await clearIn(k!, channel, range);
      if ("error" in out) return out;
      const top = { ...head, channel: out.name };
      if (!out.notes.length) return { ...top, note: "No notes in these bars." };
      if (by === "note") {
        const list = most === undefined ? out.notes : [...out.notes].sort((a, b) => (a.clear.audible ?? 101) - (b.clear.audible ?? 101)).slice(0, most), first = Math.max(1, Math.trunc(Number(from)) || 1), { shown, more } = some(clearRows(list, line).slice(first - 1), 850);
        return { ...top, columns: CLEAR_COLUMNS, rows: shown, ...(more && { next_from: first + shown.length, more }) };
      }
      const rows = unclear(out.notes, line), all = { ...allClear(out.notes), limits: LIMITS, estimate: "Numbers from the sound, not a test with ears." }, room = 1330 - JSON.stringify({ ...top, ...all }).length;
      return { ...top, ...(from === undefined && all), ...rowsFrom(most ? rows.slice(0, most) : rows, from, from === undefined ? room : 900), ...(!rows.length && { note: "Nothing stands out." }) };
    }
    if (sings) {
      const out = await sungIn(k!, channel, range);
      if ("error" in out) return out;
      const top = { ...head, channel: out.name, sound: out.from };
      if (!out.notes.length) return { ...top, note: "No notes in these bars." };
      if (by === "note") {
        const list = most === undefined ? out.notes : [...out.notes].sort((a, b) => Math.abs(b.sung.cents ?? 0) - Math.abs(a.sung.cents ?? 0)).slice(0, most), first = Math.max(1, Math.trunc(Number(from)) || 1), { shown, more } = some(noteRows(list, line).slice(first - 1), 900);
        return { ...top, columns: COLUMNS, rows: shown, ...(more && { next_from: first + shown.length, more }) };
      }
      const clicks = faults(k!.heard, range, out.name).filter((f) => f.fault === "click").map(({ fault, count, bars }) => ({ found: fault, count, bars })), rows = [...findings(out.notes, line), ...clicks], all = overall(out.notes), room = 1330 - JSON.stringify({ ...top, ...all }).length;
      return { ...top, ...(from === undefined && all), smallest_reported: COUNTS, ...rowsFrom(most ? rows.slice(0, most) : rows, from, from === undefined ? room : 900), ...(!rows.length && { note: "Nothing stands out." }) };
    }
    const name = channelIn(k!, channel);
    if (typeof name !== "string") return name;
    if (by === EFFECT) {
      const kept = k!.heard.channels.find((c) => c.tables.steps), own = channel === undefined || channel === "" ? kept : k!.heard.channels.find((c) => c.name === name);
      if (!own?.tables.steps) return fail("not_rendered", `${k!.id} did not measure each effect${own ? ` of ${own.name}` : ""}.`, `Call render_song with each_effect: ${own?.name ?? "the channel"}.`);
      if (other) return { error: "by: effect does not compare bars. Ask for each of them." };
      const rows = perEffect(k!.heard, own.name, range);
      return { ...head, channel: own.name, ...(from === undefined && { how: "Heard before and behind each effect. gain_db: out against in for each 10 ms, with make-up gain." }), ...rowsFrom(most ? rows.slice(0, most) : rows, from, 1050) };
    }
    const one = channel === undefined || channel === "" ? undefined : name, rows = measure(k!.heard, { about: about as SoundAbout, range, channel: one, by: how, compare: other }, most !== undefined);
    if (about === "faults") rows.push(...unheard(k!.heard, range, one).map((n) => ({ fault: "note not heard", track: n.track, bar: n.bar, beat: round(n.beat), note: n.drum ?? noteName(n.pitch ?? 0), line: line(n.event) })));
    let peaks: object = {};
    if (about === "spectrum" && how === "whole" && !other) {
      if (!k!.sound) peaks = { stands_out: cut(k!.silent ?? "", 150) };
      else try {
        const at = k!.heard.at, a = at[range.from - k!.heard.range.from], b = at[range.to - k!.heard.range.from + 1];
        peaks = { stands_out: resonances(await pieces(hands, k!, k!.sound.taps.get(name)!, a, b)) };
      } catch (e) { peaks = { stands_out: cut(messageOf(e), 150) }; }
    }
    return { ...head, ...(one && { channel: one }), ...rowsFrom(most ? rows.slice(0, most) : rows, from, "stands_out" in peaks ? 500 : 900), ...peaks, ...(!rows.length && { note: about === "effects" ? "No channel here has effects." : "Nothing found." }) };
  };
  /** Several topics in one answer. What they need of the sound is made once, as it is kept with the render. */
  const analyses = new Jobs<object>();
  let measured = session.document;
  session.listen(() => { if (session.document !== measured) { measured = session.document; analyses.clear("Another song was opened."); } });
  const several = (topics: readonly string[], input: Record<string, unknown>, id: string | undefined) => analyses.begin(JSON.stringify([topics, input, id, revisionOf(session.document?.text ?? "")]), "Another analysis was asked for.", async (progress, signal) => {
    const whole: Record<string, Record<string, unknown>> = {};
    let top: Record<string, unknown> = {};
    /** A topic, and what it says of the bars and the render, which is the same for all. */
    const topic = async (about: string, more: object = {}) => {
      let out: Record<string, unknown>;
      try { out = classed(await one({ ...input, ...more, about, ...(id !== undefined && { render: id }) })) as typeof out; } catch (e) { out = { ...fail("failed", cut(messageOf(e), 200)) }; }
      const { render, revision, draft, candidate, outdated, song_is_now, bars, sections, seconds, comparison, ...own } = out;
      return { shared: "error" in out ? {} : Object.fromEntries(Object.entries({ render, revision, draft, candidate, outdated, song_is_now, bars, sections, comparison }).filter(([, v]) => v !== undefined)), own };
    };
    for (const [i, about] of topics.entries()) {
      if (signal.aborted) throw new Error("stopped");
      const { shared, own } = await topic(about);
      top = { ...top, ...shared }; whole[about] = own;
      progress((i + 1) / topics.length);
    }
    // What a short one leaves is room for the long ones.
    const results: Record<string, object> = Object.fromEntries(topics.map((t) => [t, {}])), long = (t: string) => JSON.stringify(whole[t]).length;
    let room = 1330 - JSON.stringify(top).length - topics.join("").length - 5 * topics.length;
    for (const [i, t] of [...topics].sort((a, b) => long(a) - long(b)).entries()) {
      const part = Math.floor(room / (topics.length - i));
      // Where only some rows can stay, they are the most remarkable ones. A voice has them in this order already.
      if (long(t) > part && input.worst === undefined && t !== "vocal" && t !== "words" && t !== "phonemes" && Array.isArray(whole[t].rows) && whole[t].rows.length + Number(whole[t].more ?? 0) > 1) { const { own } = await topic(t, { worst: Number.MAX_SAFE_INTEGER }); if (!("error" in own)) whole[t] = own; }
      results[t] = fitted(whole[t], part, t); room -= JSON.stringify(results[t]).length;
    }
    const failed = topics.filter((t) => "error" in results[t]);
    return { ...top, results, ...(failed.length && { failed }), ...(topics.some((t) => "shortened" in results[t]) && { hint: "shortened: only the most remarkable rows. For all, call it with about: that topic alone." }) };
  });
  const analysis = (job: Job<object>): object => {
    const { id, end } = job;
    if (!end) return { job: id, state: "running", percent: Math.min(99, Math.floor(100 * job.share)), seconds: Math.round(job.took / 1000), next: "Call get_render_status with this job until state is not running." };
    job.told = true;
    return "result" in end ? { job: id, state: "done", ...end.result } : "error" in end ? { job: id, state: "failed", ...fail("failed", cut(end.error, 800)) } : { job: id, state: "cancelled", reason: end.cancelled };
  };

  return [{
    name: "render_song", title: "Render the song to judge it", reads: true, foreign: true,
    description: "Renders the open song silently, measures it and keeps the sound. With edits or text it renders a candidate and the song stays; restore_render takes one over. It answers at once with a job. Call get_render_status with it until state is done: it gives a number such as r1 for the other tools. What is kept is not rendered again, unless again is true or a sound server plays; processing tells what was done. A new render stops the one that goes on. Render the whole song at the end.",
    input: object({ ...BARS, edits: EDITS("A candidate: the open song with these replacements, as for edit_song."), text: text("A candidate: the whole text of a song. It needs no open song."), revision: text("The revision of the open song that the candidate is for."), before_effects: text("A channel whose sound before its effects is kept, too, to listen to."), each_effect: text("A channel whose effects are measured one by one, for measure_song with by: effect."), again: { type: "boolean", description: "Renders even what is kept once more, under a new number, to see how much a sound differs by itself." } }),
    async run({ from_bar, to_bar, before_effects, each_effect, again, edits, text, revision }) {
      const candidate = engaged() ?? await playable({ edits, text, revision });
      if (candidate && "error" in candidate) return candidate;
      const now = candidate ?? await ready();
      if ("error" in now) return now;
      const { song } = now.made, some = from_bar !== undefined || to_bar !== undefined, range = some ? rangeOf(song, { from_bar, to_bar }) : undefined;
      if (!barsOf(song).length) return fail("song_has_mistakes", "The song has no bars yet.", "Add a section with notes.");
      if (range && "error" in range) return range;
      const called = (v: unknown) => (v ? song.channels.find((c) => c.name.toLowerCase() === String(v).toLowerCase()) : undefined), name = called(before_effects)?.name, chain = called(each_effect);
      if (chain && !chain.effects.length && !chain.ducks.length) return fail("not_measurable", `${chain.name} has no effects.`);
      if ((before_effects && name === undefined) || (each_effect && !chain)) return fail("not_found", `No such channel. Channels: ${cut(song.channels.map((c) => c.name).join(", "), 800)}`);
      return begun(renders.song({ range, before: name === undefined ? [] : [name], each: chain?.name, again: again === true, candidate }), ({ kept: [k] }) => {
        const seconds = k.heard.channels[0].tables.post.frames / RATE;
        return { render: k.id, ...textOfRange(k.heard.song, k.heard.range), length_seconds: round(seconds, 1), ...summary(k.heard), ...(name !== undefined && { before_effects: name }), ...(chain && { each_effect: chain.name }), ...(k.varies.length > 0 && { may_vary: cut(k.varies.join(", "), 200) }), ...marks(k), ...(lost(k) || {}), ...(!k.sound && { sound_not_kept: cut(k.silent ?? "", 200) }) };
      });
    },
  }, {
    name: "get_render_status", title: "Ask how far a render is", reads: true, foreign: true,
    description: "Tells how a job of render_song or audition_sound goes: state is running with percent, done with what the render gives (processing: whether it was new or kept), failed with error, or cancelled with reason. It only looks and begins nothing, so ask as often as you like. If you lost the job, leave it out.",
    input: object({ job: text("The job that render_song or audition_sound gave. The one that goes on, or else the newest, when left out."), wait_seconds: { type: "number", minimum: 0, maximum: WAIT, description: `Answers when the job ends, or after so many seconds. 0 to ${WAIT}; 0, which is at once, when left out.` } }),
    async run({ job: id, wait_seconds = 0 }) {
      const measuring = id ? analyses.get(String(id)) : undefined;
      if (measuring) { await analyses.wait(measuring, 1000 * Math.min(WAIT, Number(wait_seconds) || 0)); return analysis(measuring); }
      const job = jobOf(id);
      if ("error" in job) return job;
      await renders.jobs.wait(job, 1000 * Math.min(WAIT, Number(wait_seconds) || 0));
      return stateOf(job);
    },
  }, {
    name: "cancel_render", title: "Stop a render", reads: true, foreign: false,
    description: "Stops a job of render_song or audition_sound that goes on. What was rendered before stays.",
    input: object({ job: text("The job. The one that goes on when left out.") }),
    async run({ job: id }) {
      const measuring = id ? analyses.get(String(id)) : undefined;
      if (measuring) { const stops = !measuring.end; if (stops) analyses.cancel("The agent stopped it."); return stops ? analysis(measuring) : { job: measuring.id, state: "result" in measuring.end! ? "done" : "error" in measuring.end! ? "failed" : "cancelled", note: "It was over before." }; }
      const job = jobOf(id);
      if ("error" in job) return job;
      const stopped = !job.end && renders.jobs.cancel("The agent stopped it.");
      return { ...(stopped ? stateOf(job) : { job: job.id, state: "result" in job.end! ? "done" : "error" in job.end! ? "failed" : "cancelled", note: "It was over before." }) };
    },
  }, {
    name: "measure_song", title: "Measure the song", reads: true, foreign: true,
    description: "Tells in numbers what is there, not whether it is good. loudness, dynamics, balance, spectrum, stereo, effects, masking and faults need render_song. So do, of a channel that sings, vocal (pitch, timing, breaks), words (how clear) and phonemes (what is said when). These need no render: notes, harmony, melody, rhythm, structure (sections), phrases, motifs (what comes again), tension (notes that lean on a chord), arrangement (pairs of tracks). Topic evaluate of the skill tells more.",
    input: object({
      about: { anyOf: [{ type: "string", enum: ABOUT }, { type: "array", items: { type: "string", enum: ABOUT }, minItems: 1, maxItems: TOGETHER }], description: "What to measure: one topic in full, or a list of up to 6 in short." }, render: RENDER, ...BARS, section: SECTION,
      channel: text("A track, bus or group. The master when left out; for the notes, all tracks; vocal, words and phonemes need one that sings."), by: { type: "string", enum: [...BY, "note", EFFECT], description: "whole when left out. note: of vocal, words and phonemes. effect: of effects, for the channel that render_song had as each_effect." },
      worst: whole("Only so many rows, the most remarkable first."), compare_to: text("Bars such as 9-16, or a section. Each row gets current, and delta: current minus these."), from: whole("Goes on with a long answer: its next_from."),
    }, "about"),
    async run({ about, ...input }) {
      if (!Array.isArray(about)) return one({ about, ...input });
      const topics = [...new Set(about.map(String))], wrong = topics.filter((t) => !ABOUT.includes(t));
      if (!topics.length || topics.length > TOGETHER) return { error: `about is one topic, or a list of 1 to ${TOGETHER}.` };
      if (wrong.length) return { error: `No such topic: ${cut(wrong.join(", "), 100)}. Topics: ${ABOUT.join(", ")}` };
      if (topics.length === 1) return one({ about: topics[0], ...input });
      if (input.from !== undefined) return { error: "from goes on with one topic. Give about that topic alone." };
      if (await nothing()) return NONE;
      const k = topics.every((t) => NOTE_ABOUT.includes(t as NoteAbout)) && !input.render ? undefined : find(input.render);
      // The notes can be told without a render.
      if (k && "error" in k && (input.render || topics.every((t) => !NOTE_ABOUT.includes(t as NoteAbout)))) return k;
      const job = several(topics, input, k && !("error" in k) ? k.id : undefined);
      await analyses.wait(job, 1000 * WAIT);
      return analysis(job);
    },
  }, {
    name: "listen_to_song", title: "Listen to some bars", reads: true, foreign: true,
    description: "Gives the sound of some bars of a render as audio in BASE64, with the times of the bars. For models that can hear; others should use measure_song. Try one bar first. At most 10 seconds as wav or flac (5 in stereo) and 20 as opus, with 0.5 s before and 1 s after the bars.",
    input: object({
      render: RENDER, ...BARS, channel: text("A track, bus or group. The master when left out."), before_effects: { type: "boolean", description: "The sound before the effects, if render_song kept it." },
      mode: { type: "string", enum: [...MODES], description: "mono when left out. side is what differs between left and right." }, match_loudness_to: text("The number of a render whose loudness in the same bars this one gets."),
      format: { type: "string", enum: [...LISTENS], description: "wav (16 bit) when left out, flac (24 bit), or opus, which is small and loses a little." },
    }),
    async run({ render, from_bar, to_bar, channel, before_effects, mode = "mono", match_loudness_to, format = "wav" }) {
      if (!MODES.includes(mode as Mode)) return { error: `mode is one of ${MODES.join(", ")}` };
      if (!LISTENS.includes(format as Listen)) return { error: `format is one of ${LISTENS.join(", ")}` };
      if (await nothing()) return NONE;
      const k = find(render);
      if ("error" in k) return k;
      const { song, at, range: rendered } = k.heard, name = channelIn(k, channel);
      if (typeof name !== "string") return name;
      if (k.kind !== "trial" && (from_bar === undefined || to_bar === undefined)) return { error: "from_bar and to_bar are needed." };
      const range = rangeOf(song, { from_bar, to_bar }, rendered);
      if ("error" in range) return range;
      if (!k.sound) return fail("sound_not_kept", `The sound of ${k.id} is not there. ${cut(k.silent ?? "", 300)} Call render_song again.`);
      const tap = before_effects ? k.sound.before.get(name) : k.sound.taps.get(name);
      if (tap === undefined) return fail("sound_not_kept", `The sound before the effects of ${name} was not kept. Call render_song with before_effects: "${name}".`, `Call render_song with before_effects: ${name}.`);
      const most = mostSeconds(format as Listen, mode as Mode), from = at[range.from - rendered.from], end = at[range.to - rendered.from + 1], cutting = around(k, from, end);
      if (k.kind === "trial") cutting.to = Math.min(k.heard.channels[0].tables.post.frames, cutting.from + most * RATE);
      const seconds = (cutting.to - cutting.from) / RATE;
      if (seconds > most) return { error: `These bars have ${round(seconds, 1)} seconds with what is around them, and ${most} is the most for ${format} in ${mode}. Take fewer bars.` };
      const own = levelOf(k.heard, name, range, !!before_effects);
      let gain = 0, matched = {};
      if (match_loudness_to !== undefined && match_loudness_to !== "") {
        const other = find(match_loudness_to);
        if ("error" in other) return other;
        const theirs = channelIn(other, k.kind === "trial" ? undefined : name), same = other.kind === "trial" && k.kind === "trial" ? other.heard.range : rangeOf(other.heard.song, { from_bar: range.from, to_bar: range.to }, other.heard.range);
        if (typeof theirs !== "string") return theirs;
        if ("error" in same) return { error: `${other.id}: ${same.error}` };
        const level = levelOf(other.heard, theirs, same);
        if (own.lufs > -100 && level.lufs > -100) gain = level.lufs - own.lufs;
        matched = { matched_to: other.id, gain_db: round(gain) };
      }
      const files = writers();
      try {
        const { data, mimeType, short } = await listen(k, tap, cutting, { mode: mode as Mode, format: format as Listen, gain }, { hands, open: files.open });
        const bars = Object.fromEntries(barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to).slice(0, 16).map((b) => [b.bar, round((at[b.bar - rendered.from] - cutting.from) / RATE)]));
        const about = { render: k.id, channel: name, ...(k.tried && { sound: cut(k.tried.sound, 100) }), ...textOfRange(song, range), length_seconds: round(seconds), bar_starts_at_second: bars, mode, ...(!!before_effects && { before_effects: true }), ...own, ...matched, ...(short > 0.05 && { still_softer_by_db: round(short) }), ...marks(k) };
        return { content: [{ type: "text", text: JSON.stringify(about) }, { type: "audio", data, mimeType }] };
      } catch (e) { return fail("failed", `The sound could not be given: ${cut(messageOf(e), 300)}`); }
      finally { files.close(); }
    },
  }, {
    name: "compare_renders", title: "Compare two renders", reads: true, foreign: true,
    description: "Compares the same bars of two renders and lists what changed, the largest first: loudness, and with the loudness matched the bands, crest and stereo, then masking, and the lines of the song that differ. Use it after a change. It does not tell which one is better. With a channel, about: vocal lists notes sung differently, words those clearer or less clear, phonemes those that say something else or at another time.",
    input: object({ about: { type: "string", enum: ["sound", "vocal", "words", "phonemes"], description: "sound when left out." }, before: text("The number of the older render, such as r1."), after: text("The newer one. The newest when left out."), ...BARS, channel: text("Only this channel."), from: whole("Goes on with a long answer: its next_from.") }, "before"),
    async run({ about = "sound", before, after, from_bar, to_bar, channel, from }) {
      if (await nothing()) return NONE;
      if (!["sound", "vocal", "words", "phonemes"].includes(about as string)) return { error: "about is one of sound, vocal, words, phonemes" };
      const a = find(before), b = find(after);
      if ("error" in a) return a;
      if ("error" in b) return b;
      if (a.kind === "trial" || b.kind === "trial") return { error: "audition_sound already gives the sounds side by side." };
      if (a === b) return { error: "Both are the same render." };
      const both = { from: Math.max(a.heard.range.from, b.heard.range.from), to: Math.min(a.heard.range.to, b.heard.range.to) };
      if (both.from > both.to) return fail("not_measurable", `They have no bars in common. ${a.id}: ${textOfRange(a.heard.song, a.heard.range).bars}, ${b.id}: ${textOfRange(b.heard.song, b.heard.range).bars}`);
      const range = rangeOf(b.heard.song, { from_bar, to_bar }, both);
      if ("error" in range) return { error: `Both have only the bars ${both.from} to ${both.to}.` };
      const shape = (k: Kept) => { const own = barsOf(k.heard.song).filter((x) => x.bar >= range.from && x.bar <= range.to); return JSON.stringify(own.map((x) => round(x.to - x.from, 4))); };
      if (shape(a) !== shape(b)) return fail("not_measurable", "The bars of the two songs are not equally long, so they cannot be compared.");
      if (about === "phonemes") {
        const was = saidOf(a, channel, range), is = "error" in was ? was : saidOf(b, channel, range);
        if ("error" in was || "error" in is) return is;
        const { rows, ...count } = saidCompared(was.notes, is.notes, linesOf(b));
        return { before: a.id, after: b.id, bars: textOfRange(b.heard.song, range).bars, channel: is.name, ...marks(b), ...count, ...rowsFrom(rows, from, 900), ...(!rows.length && { note: "The voice says the same at the same times." }) };
      }
      if (about === "words") {
        const was = await clearIn(a, channel, range), is = "error" in was ? was : await clearIn(b, channel, range);
        if ("error" in was || "error" in is) return is;
        const { rows, ...count } = clearCompared(was.notes, is.notes, linesOf(b));
        return { before: a.id, after: b.id, bars: textOfRange(b.heard.song, range).bars, channel: is.name, ...marks(b), ...count, ...rowsFrom(rows as Row[], from, 900), ...(!(rows as Row[]).length && { note: "No word is clearer or less clear." }) };
      }
      if (about === "vocal") {
        const was = await sungIn(a, channel, range), is = "error" in was ? was : await sungIn(b, channel, range);
        if ("error" in was || "error" in is) return is;
        const { rows, ...count } = sungCompared(was.notes, is.notes, linesOf(b));
        return { before: a.id, after: b.id, bars: textOfRange(b.heard.song, range).bars, channel: is.name, sound: was.from === is.from ? is.from : [was.from, is.from], ...marks(b), ...count, ...rowsFrom(rows as Row[], from, 900), ...(!(rows as Row[]).length && { note: "No note is sung differently." }) };
      }
      const same = a.source === b.source && a.modules === b.modules, vary = [...new Set([...a.varies, ...b.varies])];
      let only: string | undefined;
      if (channel !== undefined && channel !== "") { const name = channelIn(b, channel); if (typeof name !== "string") return name; only = name; }
      const other = a.begin !== b.begin, { rows, master_db } = compared(a.heard, b.heard, range, other ? 1 : 0.1, only), itself = same ? undefined : [a, b].flatMap((k) => { const twin = renders.all.find((x) => x !== k && x.kind !== "trial" && x.source === k.source && x.modules === k.modules && x.begin === k.begin && x.heard.range.from <= range.from && x.heard.range.to >= range.to); return twin ? [compared(twin.heard, k.heard, range, 0.1, only).rows.slice(0, 3)] : []; })[0], lines = differentLines(a.source, b.source).map((l) => ({ line: l.line, ...(l.was !== undefined && { was: cut(l.was, 120) }), ...(l.now !== undefined && { now: cut(l.now, 120) }) })), said = some(lines, 400);
      return {
        before: a.id, after: b.id, bars: textOfRange(b.heard.song, range).bars, master_loudness_db: master_db, ...(other && { different_start: true }), ...(same && { same_song: true, means: other ? "The renders began at different bars." : "The song is the same, so this is how much its sound differs by itself." }), ...((a.world === null || a.world !== b.world) && { plugins_or_files: a.world === null || b.world === null ? "may differ, as a sound server is used" : "changed" }), ...(vary.length > 0 && { may_vary: cut(vary.join(", "), 150) }), ...marks(b), ...rowsFrom(rows, from, itself?.length ? 400 : 550), ...(itself && { differs_by_itself: itself.length ? itself : "not by 0.1 dB" }), ...(!rows.length && { note: `Nothing differs by ${other ? 1 : 0.1} dB or more.` }),
        ...(from === undefined && { different_lines: said.shown, ...(said.more && { more_lines: said.more }) }), ...(a.modules !== b.modules && { shared_modules_differ: true }),
      };
    },
  }, {
    name: "restore_render", title: "Go back to a render, or take one over", reads: false, foreign: true,
    description: "Puts the text of the open song back to what it was when a render was made, or takes over a candidate of render_song, in one step that the user can undo. Refused when the song has changed since then, unless overwrite is true; ask the user before that.",
    input: object({ render: text("The number of the render, such as r1."), overwrite: { type: "boolean", description: "Also drops what the user changed." } }, "render"),
    async run({ render, overwrite }) {
      const now = await open();
      if (now === null) return NONE;
      const k = render === undefined || render === "" ? { error: "render is needed." } : find(render);
      if ("error" in k) return k;
      const others = { ...(renders.modulesOf(k.source) !== k.modules && { shared_modules_differ: true, note: "Shared modules are not put back." }) };
      if (now === k.source) return { restored: false, error: "The song is as it was then.", ...others };
      const { shown, more } = some(differentLines(k.source, now).map((l) => ({ line: l.line, ...(l.was !== undefined && { then: cut(l.was, 120) }), ...(l.now !== undefined && { now: cut(l.now, 120) }) })), 700), lines = { different_lines: shown, ...(more && { more_lines: more }) };
      if (k.base !== undefined && now !== k.base && overwrite !== true) return { restored: false, ...fail("conflict", "The song has changed after this candidate was made.", "Call render_song with edits for the song as it is now. Use overwrite: true only after asking the user."), ...lines };
      const taken = k.base !== undefined;
      if (!taken && !k.after.has(now) && overwrite !== true) return { restored: false, ...fail("conflict", "The user changed the song after this render. Ask before you use overwrite.", "Ask the user, then call it with overwrite: true, or leave the song."), ...lines };
      let from = 0, to = now.length, end = k.source.length, moved = false;
      while (from < to && from < end && now[from] === k.source[from]) from++;
      while (to > from && end > from && now[to - 1] === k.source[end - 1]) { to--; end--; }
      const refused = await session.edit((text) => { moved = text !== now; return moved ? [] : [{ from, to, text: k.source.slice(from, end) }]; }, { said: { key: taken ? "said.agentEdited" : "said.agentRestored" } });
      if (moved) return { restored: false, ...fail("conflict", "The user changed the song just now. Look at it again.") };
      if (refused) return { restored: false, ...fail("song_has_mistakes", "The song has mistakes that it did not have then, for example because a shared module is gone.", "Tell the user. This render cannot be put back."), ...(session.state.made && report(session.state.made)) };
      renders.edited(now, k.source);
      return { restored: true, render: k.id, revision: revisionOf(k.source), ...others };
    },
  }, {
    name: "read_notes", title: "Read the notes that sound", reads: true, foreign: true,
    description: "Lists the notes that really sound in some bars, after repeats, macros, chords and transpositions: beat, pitch with its length in beats, or drum, and v for the velocity. Also the key, the chords and the lines of the song they come from. Needs no render.",
    input: object({ ...BARS, section: SECTION, tracks: { type: "array", items: { type: "string" }, description: "Only these tracks." }, from: whole("Goes on with a long answer: its next_from.") }),
    async run({ from_bar, to_bar, section, tracks, from }) {
      if (await open() === null) return NONE;
      const song = session.state.made?.song;
      if (!song || !barsOf(song).length) return EMPTY;
      if (from_bar === undefined && !section) return { error: `from_bar or section is needed. Sections: ${cut([...new Set(song.sections.map((_, i) => sectionName(song, i)))].join(", "), 600)}` };
      const range = rangeOf(song, { from_bar, to_bar: to_bar ?? from_bar, section });
      if ("error" in range) return range;
      const want = Array.isArray(tracks) && tracks.length ? tracks.map(String) : undefined, wrong = want?.find((n) => !song.tracks.some((t) => t.name === n));
      if (wrong !== undefined) return fail("not_found", `No track ${cut(wrong, 80)}. Tracks: ${cut(song.tracks.map((t) => t.name).join(", "), 800)}`);
      const rows = readNotes(song, range, linesOf(), want);
      return { ...textOfRange(song, range), ...rowsFrom(rows, from, 1200) };
    },
  }, {
    name: "audition_sound", title: "Try sounds", reads: true, foreign: true,
    description: "Tries up to 8 sounds silently without changing the song, and gives their loudness, attack, ring, bands and width side by side. Each gets a number such as t1 for listen_to_song. Plays the notes of a track, or a fixed phrase. Effects of the track do not count. Begins a job as render_song does; get_render_status gives the result.",
    input: object({
      sounds: { type: "array", minItems: 1, maxItems: 8, items: { type: "string" }, description: "As a song writes them: SoraotoSynth.warm_pad, or with values SoraotoSynth.warm_pad { filter_cutoff: 2khz }." },
      track: text("A track of the open song whose notes are played."), ...BARS, phrase: { type: "string", enum: [...PHRASE_NAMES], description: "A fixed phrase instead of a track. middle when both are left out." },
    }, "sounds"),
    async run({ sounds, track, from_bar, to_bar, phrase }) {
      if (!Array.isArray(sounds) || !sounds.length || sounds.length > 8 || !sounds.every((s) => typeof s === "string" && s.trim())) return { error: "sounds is a list of 1 to 8 names, such as SoraotoSynth.warm_pad." };
      const now = await ready();
      if ("error" in now) return now;
      const { song } = now.made;
      let where: { track: string; range: Range } | { phrase: Phrase };
      if (track !== undefined && track !== "") {
        const own = song.tracks.find((t) => t.name === track);
        if (!own) return fail("not_found", `No such track. Tracks: ${cut(song.tracks.map((t) => t.name).join(", "), 800)}`);
        const range = from_bar === undefined ? { error: "from_bar is needed with track." } : rangeOf(song, { from_bar, to_bar: to_bar ?? from_bar });
        if ("error" in range) return range;
        if (range.to - range.from > 3) return { error: "At most 4 bars." };
        where = { track: own.name, range };
      } else {
        if (phrase !== undefined && !PHRASE_NAMES.includes(phrase as Phrase)) return { error: `phrase is one of ${PHRASE_NAMES.join(", ")}` };
        where = { phrase: (phrase as Phrase | undefined) ?? "middle" };
      }
      return begun(renders.sounds(sounds.map((s: string) => s.trim()), where), (out) => {
        const rows = out.kept.map((k): Row => ({ render: k.id, sound: cut(k.tried!.sound, 50), ...character(k.heard, k.tried!.end) })), columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
        const refused = out.refused.slice(0, 8).map((r) => ({ sound: cut(r.sound, 50), reason: cut(r.reason, Math.floor(400 / out.refused.length)) })), missing = [...new Set(out.kept.flatMap((k) => k.missing))];
        return { ...("phrase" in where ? { phrase: where.phrase } : { track: where.track, bars: textOfRange(song, where.range).bars }), columns, sounds: rows.map((r) => columns.map((c) => r[c] ?? null)), ...(refused.length && { not_tried: refused }), ...(missing.length && { missing_files: cut(missing.join(", "), 200) }) };
      });
    },
  }, {
    name: "ask_user", title: "Ask the user", reads: true, foreign: false,
    description: "Shows the user a question, with one or two renders to hear at the same place as A and B, and gives their choice and comment. Ask about taste, not about what can be measured, and do not say which one is newer. Waits 8 seconds; the same input goes on waiting. After waiting three times, ask the user to tell you when they have answered, and end your turn. Do not repeat a question that was closed.",
    input: object({
      question: text(`The question in the language of the user, at most ${ASKED} characters.`), renders: { type: "array", maxItems: 2, items: { type: "string" }, description: "Numbers such as r1 and r2. The first is A, the second B. No sound when left out." },
      ...BARS, section: SECTION, channel: text("A track, bus or group. The master when left out."), match_loudness: { type: "boolean", description: "Makes the louder one as soft as the other. True when left out; false only to ask about loudness." },
      choices: { type: "array", minItems: 2, maxItems: 4, items: { type: "string" }, description: `Answers to choose from, at most ${CHOICE} characters each. Not with two renders.` },
    }, "question"),
    async run({ question, renders: ids = [], from_bar, to_bar, section, channel, match_loudness = true, choices = [] }, signal) {
      if (await nothing()) return NONE;
      const said = typeof question === "string" ? question.trim() : "";
      if (!said || said.length > ASKED) return { error: `question has 1 to ${ASKED} characters.` };
      if (!Array.isArray(ids) || ids.length > 2 || new Set(ids).size < ids.length) return { error: "renders is a list of one or two different numbers." };
      if (!Array.isArray(choices) || choices.length === 1 || choices.length > 4 || !choices.every((c) => typeof c === "string" && c.trim() && c.length <= CHOICE) || new Set(choices).size < choices.length) return { error: `choices is a list of 2 to 4 different answers, each with at most ${CHOICE} characters.` };
      if (ids.length > 1 && choices.length) return { error: "With two renders the user chooses A, B or the same. Leave out choices." };
      const key = JSON.stringify([said, ids, from_bar, to_bar, section, channel, match_loudness, choices]), kept: Kept[] = [], sides: { tap: number; from: number; to: number; marks: number[]; lufs: number }[] = [];
      let of: Question["of"] = {};
      // What is asked already goes on, even when a newer render has pushed out its sound.
      if (!asks.has(key)) for (const id of ids) {
        const k = find(String(id));
        if ("error" in k) return k;
        if (kept.length && (k.kind === "trial") !== (kept[0].kind === "trial")) return { error: "A sound of audition_sound can only be compared with another one of it." };
        if (!k.sound) return fail("sound_not_kept", `The sound of ${k.id} is not there. ${cut(k.silent ?? "", 300)} Render it again.`);
        const trial = k.kind === "trial", { song, at, range: rendered } = k.heard;
        if (!trial && from_bar === undefined && !section) return { error: "from_bar or section is needed." };
        const range = trial ? rendered : rangeOf(song, { from_bar, to_bar: to_bar ?? from_bar, section }, rendered);
        if ("error" in range) return { error: `${k.id}: ${range.error}` };
        const name = channelIn(k, trial ? undefined : channel);
        if (typeof name !== "string") return name;
        const marks = at.slice(range.from - rendered.from, range.to - rendered.from + 2), from = marks[0], to = trial ? k.heard.channels[0].tables.post.frames : marks.at(-1)!;
        if (to - from > HEARD * RATE) return { error: `These bars have ${round((to - from) / RATE, 1)} seconds, and ${HEARD} is the most. Take fewer bars.` };
        sides.push({ tap: k.sound.taps.get(name)!, from, to, marks: [...marks, to].map((m) => m - from), lufs: levelOf(k.heard, name, range).lufs });
        kept.push(k);
        if (!trial) { const { bars, sections } = textOfRange(song, range); of = { bars, sections, channel: name }; }
      }
      const [a, b] = sides;
      // Each sample is rounded by itself, so two equal bars may differ by one.
      if (b && (a.marks.length !== b.marks.length || a.marks.some((m, i) => Math.abs(m - b.marks[i]) > 2))) return { error: "The two are not equally long, so the user could not change between them." };
      const long = Math.min(...sides.map((s) => s.to - s.from));
      const level = b && match_loudness !== false && a.lufs > -100 && b.lufs > -100 ? Math.min(a.lufs, b.lufs) : undefined, cuts = sides.map((s) => (level === undefined ? 0 : level - s.lufs));
      const out = await asks.ask(key, async () => ({
        text: said, choices: choices.map((c: string) => c.trim()), of, matched: level !== undefined,
        sides: await Promise.all(sides.map(async (s, i) => ({ label: LABELS[i], render: kept[i].id, cut: cuts[i], sound: trimmed(await hands.read(kept[i].sound!.folder, s.tap, s.from, s.from + long), RATE, cuts[i]) }))),
      }), signal);
      if (!out) return { waiting: true, hint: "The user has not answered yet. Call it again with the same input to go on waiting, at most twice more." };
      if ("error" in out) return fail("failed", `The question could not be shown: ${cut(out.error, 300)}`);
      if ("withdrawn" in out) return { answered: false, reason: out.withdrawn };
      const { chose, comment, listened } = out.reply, side = LABELS.indexOf(chose as never);
      return { answered: true, ...(chose !== undefined && { chose }), ...(ids.length === 2 && side >= 0 && { render: ids[side] }), ...(comment && { comment }), ...(ids.length > 0 && { listened }), ...(out.cuts.some((c) => c < -0.05) && { softer_by_db: Object.fromEntries(out.cuts.map((c, i) => [LABELS[i], round(-c, 1)])) }), ...(ids.some((id) => { const k = renders.get(String(id)); return k && renders.outdated(k); }) && { outdated: true }) };
    },
  }];
}
