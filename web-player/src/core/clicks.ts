// The metronome. It goes to the output beside the song, so no export and no meter has it.
import type { Song } from "../../../engine/compiler/song.ts";
import { outOf } from "./audio.ts";
import { meterAt, tempoAt } from "./timing.ts";

const AHEAD = 0.1;
export function click(context: AudioContext, at: number, strong: boolean, volume: number) {
  const osc = context.createOscillator(), gain = context.createGain();
  osc.frequency.value = strong ? 1600 : 1000;
  gain.gain.setValueAtTime(volume * (strong ? 0.5 : 0.3), at);
  gain.gain.exponentialRampToValueAtTime(1e-4, at + 0.05);
  osc.connect(gain);
  gain.connect(outOf(context));
  osc.start(at);
  osc.stop(at + 0.06);
  osc.onended = () => { osc.disconnect(); gain.disconnect(); };
}
/** The first beat of the meter at or after a place, and the one that follows it. */
export function beatFrom(song: Song, place: number) {
  const m = meterAt(song, Math.max(0, place)), one = 4 / m.denominator, first = m.at.value - song.start.value, n = Math.ceil((place - first) / one - 1e-6);
  return { at: first + n * one, one, strong: ((n % m.numerator) + m.numerator) % m.numerator === 0 };
}
/** One bar before a place: seconds from its start to each click, and how long all of them take. */
export function countIn(song: Song, place: number) {
  const m = meterAt(song, place), seconds = (60 / tempoAt(song, place)) * (4 / m.denominator);
  return { clicks: Array.from({ length: m.numerator }, (_, i) => ({ at: i * seconds, strong: !i })), seconds: m.numerator * seconds };
}

export class Metronome {
  #next = -1;
  /** Where the song was when the start of its loop was planned. */
  #turn = -1;
  /** Another place plays now. */
  reset() { this.#next = this.#turn = -1; }
  /** Call this many times in a second. `timeOf` tells when a beat is heard. */
  tick(context: AudioContext, song: Song, place: number, loop: { from: number; to: number } | null, volume: number, timeOf: (beat: number) => number) {
    // Until the song has gone back, everything is planned.
    if (this.#turn >= 0) { if (place >= this.#turn) return; this.#turn = -1; }
    if (this.#next < 0 || Math.abs(this.#next - place) > 8) this.#next = place;
    const soon = (at: number) => at <= context.currentTime + AHEAD, sound = (at: number, strong: boolean) => { if (at > context.currentTime - 0.02) click(context, Math.max(at, context.currentTime), strong, volume); };
    for (let i = 0; i < 16; i++) {
      const b = beatFrom(song, this.#next);
      if (loop && place < loop.to && b.at >= loop.to - 1e-6) {
        const again = beatFrom(song, loop.from), at = timeOf(loop.to) + timeOf(again.at) - timeOf(loop.from);
        if (!soon(at)) return;
        sound(at, again.strong);
        this.#next = again.at + again.one / 2;
        this.#turn = place;
        return;
      }
      if (b.at > song.end.value - song.start.value - 1e-6 || !soon(timeOf(b.at))) return;
      sound(timeOf(b.at), b.strong);
      this.#next = b.at + b.one / 2;
    }
  }
}
