// The rendered sound of one song (spec §31.16): asks the renderers for its phrases, and puts what comes into the memory of the engine.
import { checkRenderer } from "./descriptor.ts";
import { type Phrase, phrasesOf } from "./phrases.ts";
import { type Renderer, type Renderers } from "./renderer.ts";
import type { Descriptor, EngineExports, Loop, Plan, Rendered as Sound, Rendering, SongFile, Source, SungPhrase, Value } from "./types.ts";

/** Bytes of a part in a list for the engine. */
const PART = 24;
/** Seconds of a ring for sound that comes while the song plays, of the silence that always follows what came, and that such a song may last. */
const RING = 2, SILENT = 1, LASTS = 3600;
/** Seconds after the start that must be ready before a song plays, and those that a phrase should come early. */
const LEAST = 1, SPARE = 0.5;
/** How soon a phrase is heard by a song that is at `at`, in samples. */
function due(p: Phrase, at: number, loop: Loop) {
  const end = p.at + p.request.length, inside = loop && at < loop[1] ? loop : null;
  if (end > at && !(inside && p.at >= inside[1])) return Math.max(0, p.at - at);
  return inside && p.at < inside[1] && end > inside[0] ? inside[1] - at + Math.max(0, p.at - inside[0]) : Infinity;
}

interface Singer { id: string; name: string; d: Descriptor; renderer: Renderer; params: Record<string, Value>; state?: Uint8Array; files: SongFile[]; source: string; leave(): void }
interface Placed extends Phrase { key: string }
/** Seconds of sound that one part of a picture shows. */
const PEAK = 0.005;
/** Sound in the memory of the engine. */
interface Stored { at: number; bytes: number; length: number; lead: number; right: number; /** Of the other outputs by their bus. */ others: { bus: number; at: number; bytes: number; length: number; right: number }[]; phonemes?: Sound["phonemes"]; peaks?: Float32Array }
/** Sound of the song before an edit, which stays until that of the phrases in its place is there. `track` is the ID of its track. */
interface Old { track: string; at: number; end: number; beat: number; key: string }
/** What one plugin of a plan sings. `list` is what the engine has. */
export interface Voice { singer: Singer; phrases: Placed[]; tracks: string[]; /** Buses of the other outputs. */ outputs: number[]; old: Old[]; list: number }
/** `song` is a plan that the engine has read, and `lists` belongs to it as long as it does not play. */
export interface Prepared { voices: (Voice | undefined)[] }

const hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
export type Part = { id: string; descriptor: Descriptor; preset?: string | number; params: Record<string, Value>; state?: Uint8Array; files: SongFile[]; renderer?: Source["renderer"]; live?: boolean };

export class Rendered {
  #x: EngineExports; #memory: WebAssembly.Memory; #rate: number; #renderers: Renderers; #position: () => number; #playing: () => { loop: Loop } | null;
  /** Set once the engine is there. */
  engine = 0;
  #voices: (Voice | undefined)[] = []; #sounds = new Map<string, Stored>(); #lists = new Map<number, string[]>(); #old: { list: number; id: string }[] = [];
  #wants = new Map<string, () => void>(); #failed = new Map<string, string>(); #share = 0; #waiting = new Set<() => void>(); #over = false;
  /** What a song that waits needs, and where it will begin. */
  #aim: (() => { waits: boolean; left: number | null }) | null = null; #from: (() => [at: number, loop: Loop]) | null = null;
  constructor({ x, memory, rate, renderers, position, playing }: { x: EngineExports; memory: WebAssembly.Memory; rate: number; renderers: Renderers; position(): number; playing(): { loop: Loop } | null }) { [this.#x, this.#memory, this.#rate, this.#renderers, this.#position, this.#playing] = [x, memory, rate, renderers, position, playing]; }

  /** Checks a plugin and what the caller lets it run. */
  static check({ descriptor: d, renderer, preset }: Pick<Part, "descriptor" | "renderer" | "preset">) {
    checkRenderer(d, renderer ? ("port" in renderer ? "far" : renderer.files) : undefined);
    if (d.renderer && preset !== undefined) throw new TypeError(`${d.name}: a plugin with a renderer needs the values of a preset, not its name`);
  }

  // Before a song plays

  /** Cuts the phrases of a plan that the engine has read, and gives it the sound that is there already. */
  async prepare(song: number, plan: Plan, parts: Part[]): Promise<Prepared> {
    const x = this.#x, clock = { sampleRate: this.#rate, sample: (b: number) => x.engine_song_sample(song, b), beat: (s: number) => x.engine_song_beat(song, s) }, made: Prepared = { voices: [] };
    try {
      for (const [i, part] of parts.entries()) {
        const d = part.descriptor;
        if (!d.renderer) { made.voices[i] = undefined; continue; }
        const files = part.files.filter((f) => f.slot), from = part.renderer!, sourceOf = (id: string) => JSON.stringify([d.id, id, files.map((f) => [f.slot, f.name, f.sha256])]), source = sourceOf(from.id), better = ("port" in from && from.also || []).map(sourceOf);
        // Far away more than one can work at once.
        const renderer = this.#renderers.get("port" in from ? `${part.id} ${source}` : source, { timeout: d.renderer.timeout_ms, files: async () => ("port" in from ? { port: await from.port(), sampleRate: this.#rate, files: files.map(({ slot, name, size, sha256 }) => ({ slot: slot!, name, size, sha256 })) } : { package: new Map([...from.files].filter(([p]) => /^(renderer|resources)\//.test(p))), own: new Map(await Promise.all(files.map(async (f) => [`${f.slot}/${f.name}`, await f.body()] as const))) }) });
        const singer: Singer = { id: part.id, name: d.name, d, renderer, params: part.params, state: part.state, files, source, leave: renderer.use() }, voice: Voice = { singer, phrases: [], tracks: plan.tracks.map((t, k) => t.id ?? String(k)), outputs: plan.plugins[i].outputs ?? [], old: [], list: 0 };
        made.voices[i] = voice;
        voice.phrases = await Promise.all(phrasesOf(plan, i, d, part, clock).map(async (p) => {
          const text = JSON.stringify(p.request), keys = await Promise.all([...better, source].map((s) => hash(s + text)));
          return { ...p, key: keys.find((k) => this.#sounds.has(k) || this.#renderers.kept.get(k)) ?? keys.at(-1)! };
        }));
        const before = this.#voices.find((v) => v?.singer.id === part.id && v.singer.d.id === d.id);
        if (before) voice.old = this.#heard(before).map((o) => { const at = Math.round(clock.sample(o.beat)); return { ...o, at, end: o.end - o.at + at }; });
        voice.list = part.live ? this.#ringList() : this.#list(voice);
        x.engine_song_rendered(song, i, voice.list);
      }
      return made;
    } catch (e) { this.discard(made); throw e; }
  }
  /** Lets go of a preparation that no song took. */
  discard(made: Prepared) { for (const v of made.voices) if (v) { if (v.list) this.#freeList(v.list); v.singer.leave(); } this.#sweep(); }

  /** The engine plays the prepared song from now on. */
  adopt(made: Prepared) {
    const before = this.#voices;
    this.#voices = made.voices;
    this.turn++;
    for (const v of before) if (v) { this.#old.push({ list: v.list, id: v.singer.id }); v.singer.leave(); }
    const needed = new Set(made.voices.flatMap((v) => v?.phrases.map((p) => p.key) ?? []));
    for (const [key, back] of this.#wants) if (!needed.has(key)) { back(); this.#wants.delete(key); }
    for (const key of this.#failed.keys()) if (!needed.has(key)) this.#failed.delete(key);
    // What came while the song was prepared is not in its lists yet.
    for (const [i, v] of this.#voices.entries()) if (v) { if (v.phrases.some((p) => this.#sounds.has(p.key) && !this.#lists.get(v.list)!.includes(p.key))) this.#publish(i); this.#ask(v); }
    this.#share = 0;
    this.tidy();
    this.#tell();
  }

  #ask({ singer, phrases }: Voice) {
    for (const { key, request } of phrases) {
      if (this.#sounds.has(key) || this.#wants.has(key)) continue;
      this.#wants.set(key, singer.renderer.want(key, request, {
        place: () => this.#place(key),
        done: (sound) => { this.#wants.delete(key); this.#failed.delete(key); try { if (singer.d.renderer!.phonemes && !sound.phonemes) throw new TypeError("the renderer did not say where its phonemes are"); this.#store(key, sound); } catch (e) { this.#failed.set(key, String((e as Error).message)); } this.#came(key); },
        // The want of a renderer that stopped stays, as it may go on later.
        failed: (reason) => { this.#failed.set(key, reason); if (!singer.renderer.stopped) this.#wants.delete(key); this.#came(key); },
        progress: (share) => { this.#share = share; this.#tell(); },
      }));
    }
  }
  /** A phrase is there, or failed. */
  #came(key: string) {
    this.turn++;
    this.#share = 0;
    this.#voices.forEach((v, i) => { if (v?.phrases.some((p) => p.key === key) && (this.#sounds.has(key) || v.old.length)) this.#publish(i); });
    this.tidy();
    this.#tell();
  }
  /** How soon a phrase is heard, in samples. What lies behind comes last. */
  #place(key: string) {
    const [now, loop] = this.#from?.() ?? [this.#position(), this.#playing()?.loop ?? null];
    let best = Infinity;
    for (const v of this.#voices) for (const p of v?.phrases ?? []) if (p.key === key) best = Math.min(best, Math.min(due(p, now, loop), 1e12 + p.at));
    return best;
  }

  // The memory of the engine

  #alloc(size: number, align: number) { const p = this.#x.engine_alloc(size, align) >>> 0; if (!p) throw new RangeError("out of memory"); return p; }
  #store(key: string, { audio, lead, phonemes, outputs = [] }: Sound) {
    if (this.#sounds.has(key)) return;
    const put = (audio: Float32Array[]) => {
      const length = audio[0].length, bytes = Math.max(4, length * 4 * audio.length), at = this.#alloc(bytes, 16);
      audio.forEach((c, i) => new Float32Array(this.#memory.buffer, at + i * length * 4, length).set(c));
      return { at, bytes, length, right: at + (audio.length - 1) * length * 4 };
    }, others: Stored["others"] = [], main = put(audio);
    try { for (const { bus_id, audio } of outputs) others.push({ bus: bus_id, ...put(audio) }); }
    catch (e) { for (const s of [main, ...others]) this.#x.engine_free(s.at, s.bytes, 16); throw e; }
    this.#sounds.set(key, { ...main, others, lead, ...(phonemes && { phonemes, peaks: this.#peaks(audio) }) });
  }
  #peaks(audio: Float32Array[]) {
    const size = Math.round(PEAK * this.#rate), out = new Float32Array(Math.ceil(audio[0].length / size));
    for (const c of audio) for (let i = 0; i < c.length; i++) { const v = Math.abs(c[i]), n = Math.floor(i / size); if (v > out[n]) out[n] = v; }
    return out;
  }
  /** Grows whenever the answer of `sung` changes. */
  turn = 0;
  /** The phrases of the voices whose phonemes can move, for the screen. */
  sung(beat: (sample: number) => number): SungPhrase[] {
    return this.#voices.flatMap((v) => (v?.singer.d.renderer!.phonemes ? v.phrases : []).map((p): SungPhrase => {
      const s = this.#sounds.get(p.key), at = (n: number) => beat(p.at + n), all = s?.phonemes ?? [], near = this.#rate / 1000;
      return {
        track: v!.tracks[p.track], state: s ? "ready" : this.#failed.has(p.key) ? "failed" : "waiting", from: at(0), to: at(p.request.length), notes: p.notes,
        phonemes: all.map((x) => ({ note: x.note, index: x.index, phoneme: x.phoneme, start: at(x.start), end: at(x.end), baseStart: at(x.base_start), baseEnd: at(x.base_end), last: !all.some((y) => (y.note === x.note ? y.index > x.index : Math.abs(y.base_start - x.base_end) < near)), ...(x.unread && { unread: x.unread }) })),
        peaks: s?.peaks ? { at: at(-s.lead), every: Math.round(PEAK * this.#rate) / this.#rate, values: s.peaks } : null,
      };
    }));
  }
  /** What a voice lets sound now. */
  #heard(v: Voice): Old[] { return [...v.phrases.filter((p) => this.#sounds.has(p.key)).map((p) => ({ track: v.tracks[p.track], at: p.at, end: p.at + p.request.length, beat: p.beat, key: p.key })), ...v.old]; }
  /** Whether old sound still takes the place of phrases that will come. */
  #stands(o: Old, { phrases, tracks }: Voice) {
    const here = phrases.filter((p) => tracks[p.track] === o.track && p.at < o.end && p.at + p.request.length > o.at);
    return !here.some((p) => this.#sounds.has(p.key)) && here.some((p) => !this.#failed.has(p.key));
  }
  /** A list of the phrases that are there, and of the old ones in the places of the others. */
  #list(voice: Voice) {
    const { phrases } = voice;
    for (const { key } of phrases) if (!this.#sounds.has(key)) { const sound = this.#renderers.kept.get(key); if (sound) this.#store(key, sound); }
    voice.old = voice.old.filter((o) => this.#sounds.has(o.key) && this.#stands(o, voice));
    const there: { key: string; at: number }[] = [...phrases.filter((p) => this.#sounds.has(p.key)), ...voice.old];
    // The number of an output is its place in the plan. Old sound of one that the song does not use any more is not heard.
    const parts = there.flatMap((p) => { const s = this.#sounds.get(p.key)!, at = p.at - s.lead; return [{ ...s, at, left: s.at, output: 0 }, ...s.others.map((o) => ({ ...o, at, left: o.at, output: voice.outputs.indexOf(o.bus) + 1 })).filter((o) => o.output)]; });
    const at = this.#alloc(Math.max(1, parts.length) * PART, 8), view = new DataView(this.#memory.buffer, at, parts.length * PART);
    parts.forEach((p, i) => {
      view.setBigInt64(i * PART, BigInt(p.at), true);
      [p.length, p.left, p.right, p.output].forEach((v, k) => view.setUint32(i * PART + 8 + k * 4, v, true));
    });
    const list = this.#x.engine_parts(at, parts.length) >>> 0;
    this.#x.engine_free(at, Math.max(1, parts.length) * PART, 8);
    this.#lists.set(list, there.map((p) => p.key));
    return list;
  }
  #freeList(list: number) { this.#x.engine_parts_free(list); this.#lists.delete(list); }
  #publish(i: number) {
    const v = this.#voices[i]!, before = v.list;
    v.list = this.#list(v);
    this.#x.engine_rendered(this.engine, i, v.list);
    this.#old.push({ list: before, id: v.singer.id });
  }
  /** Frees the lists that nobody hears any more, and the sound that is in no list. */
  tidy() {
    if (this.#over || !this.#old.length) return;
    const idle = !this.#playing();
    this.#old = this.#old.filter(({ list, id }) => {
      const i = this.#voices.findIndex((v) => v?.singer.id === id);
      if (i >= 0 && !idle && this.#x.engine_heard(this.engine, i) >>> 0 !== this.#voices[i]!.list) return true;
      this.#freeList(list);
      return false;
    });
    this.#sweep();
  }
  #sweep() {
    const used = new Set([...this.#lists.values()].flat());
    for (const [key, s] of this.#sounds) if (!used.has(key)) { for (const p of [s, ...s.others]) this.#x.engine_free(p.at, p.bytes, 16); this.#sounds.delete(key); }
  }

  // Sound that comes while the song plays

  /** One after the other, the parts of its list have the same samples, so the engine reads them round and round. */
  #ring: { at: number; length: number; /** First sample after what came. */ end: number; /** First sample after the silence behind that. */ silent: number; timer: ReturnType<typeof setInterval> } | null = null;
  #ringList() {
    if (!this.#ring) {
      const length = Math.ceil(RING * this.#rate / 128) * 128, timer = setInterval(() => { if (this.#playing()) this.#hush(); }, 100);
      (timer as any).unref?.();
      this.#ring = { at: this.#alloc(length * 8, 16), length, end: 0, silent: 0, timer };
      this.restart(0);
    }
    const { at: left, length } = this.#ring, right = left + length * 4, n = Math.ceil(LASTS * this.#rate / length), at = this.#alloc(n * PART, 8), view = new DataView(this.#memory.buffer, at, n * PART);
    for (let i = 0; i < n; i++) { view.setBigInt64(i * PART, BigInt(i * length), true); [length, left, right, 0].forEach((v, k) => view.setUint32(i * PART + 8 + k * 4, v, true)); }
    const list = this.#x.engine_parts(at, n) >>> 0;
    this.#x.engine_free(at, n * PART, 8);
    this.#lists.set(list, []);
    return list;
  }
  /** Writes the samples from `at` on, or zeros without `audio`. */
  #turn(at: number, count: number, audio?: Float32Array[]) {
    const r = this.#ring!;
    for (let done = 0; done < count;) {
      const place = (at + done) % r.length, n = Math.min(count - done, r.length - place);
      for (const c of [0, 1]) { const to = new Float32Array(this.#memory.buffer, r.at + (c * r.length + place) * 4, n); if (audio) to.set((audio[c] ?? audio[0]).subarray(done, done + n)); else to.fill(0); }
      done += n;
    }
  }
  /** Nothing of the last round may sound again when no more comes. */
  #hush() {
    const r = this.#ring!, now = this.#position(), from = Math.max(r.silent, r.end), to = Math.floor(Math.min(Math.max(r.end, now) + SILENT * this.#rate, now + (RING - 0.1) * this.#rate));
    if (to > from) { this.#turn(from, to - from); r.silent = to; }
  }
  /** The song begins at `at`. */
  restart(at: number) { const r = this.#ring; if (r) { this.#turn(at, r.length); [r.end, r.silent] = [at, at + r.length]; } }
  /** Sound for the project sample `at` and those that follow. */
  pour(at: number, audio: Float32Array[]) {
    const r = this.#ring, n = audio[0].length;
    if (!r) throw new TypeError("this song has no sound that comes while it plays");
    if (this.#over || at + n > this.#position() + (RING - 0.1) * this.#rate) return;
    this.#turn(at, n, audio);
    r.end = at + n;
    this.#hush();
  }

  // Waiting

  #tell() { for (const f of [...this.#waiting]) f(); }
  #missing(among: (p: Phrase) => boolean) {
    let n = 0;
    for (const v of this.#voices) for (const p of v?.phrases ?? []) if (!this.#sounds.has(p.key) && !this.#failed.has(p.key) && among(p)) n++;
    return n;
  }
  /**
   * Whether a song that begins at `at` has to wait, and for how many seconds. With `buffer`, until that many seconds of sound are there.
   * Without it, until every later phrase will probably be there in time. Phrases that failed count as silence.
   */
  #wait(at: number, loop: Loop, buffer?: number): { waits: boolean; left: number | null } {
    const least = Math.max(LEAST, buffer ?? 0) * this.#rate, all = new Map<Renderer, { key: string; due: number; sound: number }[]>();
    for (const v of this.#voices) for (const p of v?.phrases ?? []) if (!this.#sounds.has(p.key) && !this.#failed.has(p.key)) { const list = all.get(v!.singer.renderer) ?? []; all.set(v!.singer.renderer, list); list.push({ key: p.key, due: due(p, at, loop), sound: p.request.length / this.#rate }); }
    let waits = false, left: number | null = 0;
    for (const [renderer, list] of all) {
      const { running, asked, pace } = renderer, cost = pace.careful, turn = (key: string) => { const i = asked.indexOf(key); return i < 0 ? asked.length : i; };
      // They are made in this order, one after the other. A phrase that comes twice is made once.
      list.sort((a, b) => turn(a.key) - turn(b.key) || (a.due === b.due ? 0 : a.due - b.due));
      let time = 0;
      const seen = new Set<string>(), ends = list.map((p) => { if (!seen.has(p.key)) { seen.add(p.key); time += p.sound * cost; } return time; });
      // The song may begin after the first ones when the rest comes in time from there.
      let first = list.length, latest = 0;
      for (; first > 0; first--) {
        const p = list[first - 1], from = first > 1 ? ends[first - 2] : 0;
        if (p.due < least) break;
        if (buffer === undefined) latest = Math.max(latest, ends[first - 1] + SPARE - p.due / this.#rate);
        if (from < latest) break;
      }
      if (!first) continue;
      waits = true;
      if (left !== null) left = pace.mean === null ? null : Math.max(left, ends[first - 1] - (running?.seconds ?? 0), 1);
    }
    return { waits, left: waits && left !== null ? Math.ceil(left) : null };
  }
  /** Whether a song that begins at `at` has to wait. */
  near(at: number, loop: Loop, buffer?: number) { return this.#wait(at, loop, buffer).waits; }
  /** Waits until a song can begin, or until `signal`. */
  async ready(places: () => [at: number, loop: Loop], signal: AbortSignal, buffer?: number) {
    const aim = this.#aim = () => this.#wait(...places(), buffer), from = this.#from = places;
    await this.#until(() => !aim().waits, signal);
    if (this.#aim === aim) this.#aim = null;
    if (this.#from === from) this.#from = null;
  }
  /** Waits for every phrase. A failed one is an error, after another try with what failed before. */
  async all(signal: AbortSignal, onProgress: (share: number) => void = () => {}) {
    const total = this.#voices.reduce((n, v) => n + (v?.phrases.length ?? 0), 0);
    if (!total) return;
    this.again();
    await this.#until(() => { onProgress(1 - this.#missing(() => true) / total); return !!this.#failed.size || !this.#missing(() => true); }, signal);
    const [first] = this.status()!.failed;
    if (first) throw new Error(`${first.plugin}: ${first.reason}`);
  }
  #until(good: () => boolean, signal: AbortSignal) {
    return new Promise<void>((resolve) => {
      const look = () => { if (!signal.aborted && !good()) return; this.#waiting.delete(look); signal.removeEventListener("abort", look); resolve(); };
      this.#waiting.add(look);
      signal.addEventListener("abort", look);
      look();
    });
  }

  /** Null for a song that sings nothing. */
  status(waiting = false): Rendering | null {
    this.tidy();
    let total = 0, ready = 0, late = false;
    const now = this.#position(), failed: Rendering["failed"] = [];
    for (const v of this.#voices) {
      if (!v) continue;
      let reason = "";
      for (const p of v.phrases) {
        total++;
        if (this.#sounds.has(p.key)) ready++; else if (this.#failed.has(p.key)) reason ||= this.#failed.get(p.key)!; else if (p.at <= now && p.at + p.request.length > now) late ||= !v.old.some((o) => o.at <= now && o.end > now);
      }
      if (reason) failed.push({ id: v.singer.id, plugin: v.singer.name, reason, stopped: !!v.singer.renderer.stopped });
    }
    const paces = this.#voices.flatMap((v) => v?.singer.renderer.pace.mean ?? []);
    return total ? { waiting, total, ready, share: this.#share, late, left: waiting ? this.#aim?.().left ?? null : null, speed: paces.length ? Number((1 / Math.max(...paces, 0.001)).toPrecision(2)) : null, failed } : null;
  }
  /** Tries again what failed. */
  again() {
    this.turn++;
    this.#failed.clear();
    for (const v of this.#voices) if (v) { v.singer.renderer.again(); this.#ask(v); }
  }
  /** The song ends. Its memory goes as a whole. */
  end() {
    if (this.#over) return;
    this.#over = true;
    clearInterval(this.#ring?.timer);
    this.#wants.forEach((back) => back());
    this.#voices.forEach((v) => v?.singer.leave());
    this.#tell();
  }
}
