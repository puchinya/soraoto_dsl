// The rendered sound of one song (spec §31.4): asks the renderers for its phrases, and puts what comes into the memory of the engine.
import { checkRenderer } from "./descriptor.ts";
import { type Phrase, phrasesOf } from "./phrases.ts";
import { type Renderer, type Renderers } from "./renderer.ts";
import type { Descriptor, EngineExports, Loop, Plan, Rendered as Sound, Rendering, SongFile, Source, Value } from "./types.ts";

/** Bytes of a part in a list for the engine. */
const PART = 24;
/** Seconds after the start that must be ready before a song plays. */
const AHEAD = 1;

interface Singer { id: string; name: string; d: Descriptor; renderer: Renderer; params: Record<string, Value>; state?: Uint8Array; files: SongFile[]; source: string; leave(): void }
interface Placed extends Phrase { key: string }
/** Sound in the memory of the engine. */
interface Stored { at: number; bytes: number; length: number; lead: number; right: number }
/** What one plugin of a plan sings. `list` is what the engine has. */
export interface Voice { singer: Singer; phrases: Placed[]; list: number }
/** `song` is a plan that the engine has read, and `lists` belongs to it as long as it does not play. */
export interface Prepared { voices: (Voice | undefined)[] }

const hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
export type Part = { id: string; descriptor: Descriptor; preset?: string | number; params: Record<string, Value>; state?: Uint8Array; files: SongFile[]; renderer?: Source["renderer"] };

export class Rendered {
  #x: EngineExports; #memory: WebAssembly.Memory; #rate: number; #renderers: Renderers; #position: () => number; #playing: () => boolean;
  /** Set once the engine is there. */
  engine = 0;
  #voices: (Voice | undefined)[] = []; #sounds = new Map<string, Stored>(); #lists = new Map<number, string[]>(); #old: { list: number; id: string }[] = [];
  #wants = new Map<string, () => void>(); #failed = new Map<string, string>(); #share = 0; #waiting = new Set<() => void>(); #over = false;
  constructor({ x, memory, rate, renderers, position, playing }: { x: EngineExports; memory: WebAssembly.Memory; rate: number; renderers: Renderers; position(): number; playing(): boolean }) { [this.#x, this.#memory, this.#rate, this.#renderers, this.#position, this.#playing] = [x, memory, rate, renderers, position, playing]; }

  /** Checks a plugin and what the caller lets it run. */
  static check({ descriptor: d, renderer, preset }: Pick<Part, "descriptor" | "renderer" | "preset">) {
    checkRenderer(d, renderer?.files);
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
        const files = part.files.filter((f) => f.slot), source = JSON.stringify([d.id, part.renderer!.id, files.map((f) => [f.slot, f.name, f.sha256])]), { files: all } = part.renderer!;
        const renderer = this.#renderers.get(source, { name: d.name, timeout: d.renderer.timeout_ms, files: async () => ({ package: new Map([...all].filter(([p]) => /^(renderer|resources)\//.test(p))), own: new Map(await Promise.all(files.map(async (f) => [`${f.slot}/${f.name}`, await f.body()] as const))) }) });
        const singer: Singer = { id: part.id, name: d.name, d, renderer, params: part.params, state: part.state, files, source, leave: renderer.use() }, voice: Voice = { singer, phrases: [], list: 0 };
        made.voices[i] = voice;
        voice.phrases = await Promise.all(phrasesOf(plan, i, d, part, clock).map(async (p) => ({ ...p, key: await hash(source + JSON.stringify(p.request)) })));
        voice.list = this.#list(voice);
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
        done: (sound) => { this.#wants.delete(key); this.#failed.delete(key); this.#share = 0; try { this.#store(key, sound); } catch (e) { this.#failed.set(key, String((e as Error).message)); } this.#voices.forEach((v, i) => { if (v?.phrases.some((p) => p.key === key)) this.#publish(i); }); this.tidy(); this.#tell(); },
        // The want of a renderer that stopped stays, as it may go on later.
        failed: (reason) => { this.#failed.set(key, reason); this.#share = 0; if (!singer.renderer.stopped) this.#wants.delete(key); this.#tell(); },
        progress: (share) => { this.#share = share; this.#tell(); },
      }));
    }
  }
  /** How soon a phrase is heard, in samples. What lies behind comes last. */
  #place(key: string) {
    const now = this.#position();
    let best = Infinity;
    for (const v of this.#voices) for (const p of v?.phrases ?? []) if (p.key === key) best = Math.min(best, p.at + p.request.length > now ? Math.max(0, p.at - now) : 1e12 + p.at);
    return best;
  }

  // The memory of the engine

  #alloc(size: number, align: number) { const p = this.#x.engine_alloc(size, align) >>> 0; if (!p) throw new RangeError("out of memory"); return p; }
  #store(key: string, { audio, lead }: Sound) {
    if (this.#sounds.has(key)) return;
    const length = audio[0].length, bytes = Math.max(4, length * 4 * audio.length), at = this.#alloc(bytes, 16);
    audio.forEach((c, i) => new Float32Array(this.#memory.buffer, at + i * length * 4, length).set(c));
    this.#sounds.set(key, { at, bytes, length, lead, right: at + (audio.length - 1) * length * 4 });
  }
  /** A list of the phrases that are there. */
  #list({ phrases }: Pick<Voice, "phrases">) {
    for (const { key } of phrases) if (!this.#sounds.has(key)) { const sound = this.#renderers.kept.get(key); if (sound) this.#store(key, sound); }
    const there = phrases.filter((p) => this.#sounds.has(p.key)), at = this.#alloc(Math.max(1, there.length) * PART, 8), view = new DataView(this.#memory.buffer, at, there.length * PART);
    there.forEach((p, i) => {
      const s = this.#sounds.get(p.key)!, o = i * PART;
      view.setBigInt64(o, BigInt(p.at - s.lead), true);
      [s.length, s.at, s.right].forEach((v, k) => view.setUint32(o + 8 + k * 4, v, true));
    });
    const list = this.#x.engine_parts(at, there.length) >>> 0;
    this.#x.engine_free(at, Math.max(1, there.length) * PART, 8);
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
    for (const [key, s] of this.#sounds) if (!used.has(key)) { this.#x.engine_free(s.at, s.bytes, 16); this.#sounds.delete(key); }
  }

  // Waiting

  #tell() { for (const f of [...this.#waiting]) f(); }
  #missing(among: (p: Phrase) => boolean) {
    let n = 0;
    for (const v of this.#voices) for (const p of v?.phrases ?? []) if (!this.#sounds.has(p.key) && !this.#failed.has(p.key) && among(p)) n++;
    return n;
  }
  /** Whether a song that begins at `at` misses phrases of its first second. Phrases that failed count as silence. */
  near(at: number, loop: Loop) {
    const near = (from: number) => (p: Phrase) => p.at < from + AHEAD * this.#rate && p.at + p.request.length > from, parts = [near(at), ...(loop && loop[1] - at < AHEAD * this.#rate ? [near(loop[0])] : [])];
    return this.#missing((p) => parts.some((f) => f(p))) > 0;
  }
  /** Waits until a song can begin, or until `signal`. */
  ready(places: () => [at: number, loop: Loop], signal: AbortSignal) { return this.#until(() => !this.near(...places()), signal); }
  /** Waits for every phrase. A failed one is an error. */
  async all(signal: AbortSignal, onProgress: (share: number) => void = () => {}) {
    const total = this.#voices.reduce((n, v) => n + (v?.phrases.length ?? 0), 0);
    if (!total) return;
    await this.#until(() => { onProgress(1 - this.#missing(() => true) / total); return !!this.#failed.size || !this.#missing(() => true); }, signal);
    const [first] = this.status()!.failed;
    if (first) throw new Error(first.stopped ? first.reason : `${first.plugin}: ${first.reason}`);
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
        if (this.#sounds.has(p.key)) ready++; else if (this.#failed.has(p.key)) reason ||= this.#failed.get(p.key)!; else if (p.at <= now && p.at + p.request.length > now) late = true;
      }
      if (reason) failed.push({ id: v.singer.id, plugin: v.singer.name, reason, stopped: !!v.singer.renderer.stopped });
    }
    return total ? { waiting, total, ready, share: this.#share, late, failed } : null;
  }
  /** Tries again what failed. */
  again() {
    this.#failed.clear();
    for (const v of this.#voices) if (v) { v.singer.renderer.again(); this.#ask(v); }
  }
  /** The song ends. Its memory goes as a whole. */
  end() {
    if (this.#over) return;
    this.#over = true;
    this.#wants.forEach((back) => back());
    this.#voices.forEach((v) => v?.singer.leave());
    this.#tell();
  }
}
