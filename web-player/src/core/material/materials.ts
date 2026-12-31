// The audio files of the songs: their folder `audio`, and their samples for the engine.
import type { FindAudio } from "../../../../engine/compiler/audio.ts";
import type { PlanAudio } from "../../../../engine/compiler/plan.ts";
import type { AudioFile } from "../../../../engine/host/types.ts";
import type { AssetRow, Library } from "../library.ts";
import { unused } from "../library.ts";
import type { Bodies } from "../plugin/bodies.ts";
import { framesOf } from "./change.ts";
import type { Peaks } from "./coder.ts";
import type { Coder } from "./client.ts";
import type { Onsets } from "./onsets.ts";
import { Resampler } from "./resample.ts";

export const FOLDER = "audio/";
/** Endings that the choice of files shows. What a file is, its content says. */
export const AUDIO = /\.(wav|wave|flac|wv)$/i;
/** Files of which the levels, and the places where sounds begin, are kept. */
const MOST_KNOWN = 32;
/** Another content than the one that is missing. */
export class Another extends Error {}

export class Materials {
  #library: Library; #bodies: Bodies; #coder: Coder; #changed: () => void;
  /** Contents that a song names and that are not in this browser. */
  #away: ReadonlySet<string> = new Set();
  /** Samples that the last two songs asked for, by content, change and rate. A part that is heard alone does not take those of its song away. */
  #sounds = new Map<string, Promise<Blob>>(); #before: ReadonlySet<string> = new Set();
  /** `changed` tells that a song may sound another way now. */
  constructor(library: Library, bodies: Bodies, coder: Coder, changed: () => void) {
    [this.#library, this.#bodies, this.#coder, this.#changed] = [library, bodies, coder, changed];
    library.listen((_, what) => { if (what === "assets") void this.look(true); });
    bodies.listen((what) => { if (what === "bodies") void this.look(); });
  }
  get away() { return this.#away; }
  #listeners = new Set<() => void>();
  listen(listener: () => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** Finds out what is missing. */
  async look(anyway = false) {
    const away = new Set<string>();
    for (const sha256 of new Set(this.#library.shelf.assets.map((a) => a.sha256))) if (!await this.#bodies.get(sha256)) away.add(sha256);
    const same = away.size === this.#away.size && [...away].every((h) => this.#away.has(h));
    this.#away = away;
    if (!same) this.#listeners.forEach((f) => f());
    if (anyway || !same) this.#changed();
  }

  /** What the compiler asks for. */
  finder(song: string | undefined): FindAudio {
    return (path) => {
      const row = song === undefined ? undefined : this.#library.asset(song, path);
      return !row ? undefined : this.#away.has(row.sha256) ? `The content of ${path} is not here` : row;
    };
  }

  /** Puts a file into the folder of a song. Null when the same content is there already; then `row` tells where. */
  async add(song: string, file: Blob, name: string): Promise<{ row: AssetRow; added: boolean }> {
    const { body, extension, sampleRate, channels, frames } = await this.#coder.take(file), { sha256, size } = await this.#bodies.put(body), there = this.#library.assetsOf(song), same = there.find((a) => a.sha256 === sha256);
    if (same) { await this.look(); return { row: same, added: false }; }
    const stem = [...name.replace(/^.*\//, "").replace(/\.\w+$/, "").normalize("NFC").replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim()].slice(0, 120).join("") || "audio";
    const path = unused(`${FOLDER}${stem}.${extension}`, there.map((a) => a.path), (p, n) => p.replace(/(\.\w+)$/, ` ${n}$1`));
    return { row: await this.#library.putAsset({ song, path, sha256, size, sampleRate, channels, frames, changed: Date.now() }), added: true };
  }
  /** Puts a file as a ZIP has it, under its path. */
  async restore(song: string, path: string, file: Blob) {
    const taken = await this.#coder.take(file);
    // A WAV of another program keeps its name, as the song has it.
    const { sha256, size } = await this.#bodies.put(taken.body), { sampleRate, channels, frames } = taken;
    await this.#library.putAsset({ song, path: path.normalize("NFC"), sha256, size, sampleRate, channels, frames, changed: Date.now() });
  }
  /** Brings a missing content back, when the file has the same one. */
  async mend(row: AssetRow, file: Blob) {
    const { body } = await this.#coder.take(file), { sha256 } = await this.#bodies.put(body);
    if (sha256 !== row.sha256) throw new Another(row.path);
    this.#bodies.came();
  }
  drop(row: AssetRow) { return this.#library.dropAsset(row); }
  body(row: Pick<AssetRow, "sha256">) { return this.#bodies.get(row.sha256); }

  /** What the screen asked last about the files, by content. */
  #peaks = new Map<string, Promise<Peaks>>(); #onsets = new Map<string, Promise<Onsets>>();
  /** The levels of a file, or null when its content is not here. */
  peaks(row: Pick<AssetRow, "sha256" | "frames">): Promise<Peaks | null> { return this.#known(this.#peaks, row.sha256, (body) => this.#coder.peaks(body, row.frames)); }
  /** Where sounds begin in a file, or null when its content is not here. */
  onsets(row: Pick<AssetRow, "sha256">): Promise<Onsets | null> { return this.#known(this.#onsets, row.sha256, (body) => this.#coder.onsets(body)); }
  async #known<T>(all: Map<string, Promise<T>>, sha256: string, make: (body: Blob) => Promise<T>): Promise<T | null> {
    const known = all.get(sha256);
    if (known) { all.delete(sha256); all.set(sha256, known); return known; }
    const body = await this.#bodies.get(sha256);
    if (!body) return null;
    const again = all.get(sha256), made = again ?? make(body);
    all.set(sha256, made);
    if (!again) made.catch(() => all.delete(sha256));
    if (all.size > MOST_KNOWN) all.delete(all.keys().next().value!);
    return made;
  }

  /** The files of a song for the engine, as they are or changed. They are decoded when the engine reads them. */
  sounds(audio: readonly PlanAudio[], rate: number): AudioFile[] {
    const idOf = (a: PlanAudio) => (a.change ? `${a.sha256} ${JSON.stringify(a.change)}` : a.sha256), keyOf = (a: PlanAudio) => `${idOf(a)}@${rate}`, now = new Set(audio.map(keyOf));
    for (const k of this.#sounds.keys()) if (!now.has(k) && !this.#before.has(k)) this.#sounds.delete(k);
    this.#before = now;
    return audio.map((a) => ({
      id: idOf(a), channels: a.channels as 1 | 2, frames: a.change ? framesOf(a.change, rate) : Resampler.length(a.frames, a.sampleRate, rate),
      body: () => {
        const key = keyOf(a), known = this.#sounds.get(key);
        if (known) return known;
        const made = (async () => { const body = await this.#bodies.get(a.sha256); if (!body) throw new Error(`The content of ${a.path} is not here`); return (await this.#coder.decode(body, rate, a.change)).body; })();
        this.#sounds.set(key, made);
        made.catch(() => this.#sounds.delete(key));
        return made;
      },
    }));
  }
}
