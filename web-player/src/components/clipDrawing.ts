// Draws audio clips over the bars: a line with the name, and below it the waves, the fades and the seams of a loop.
import { placeIn } from "../../../engine/compiler/plan.ts";
import type * as A from "../../../engine/compiler/ast.ts";
import type { Ratio } from "../../../engine/compiler/ratio.ts";
import type { Clip, Fade, Song } from "../../../engine/compiler/song.ts";
import { beatAfter, beatsFor, secondsAt, takenIn, warpOf } from "../core/timing.ts";
import type { Peaks, Placed, Range } from "../edit/clips.ts";
import { heardOf, same } from "../edit/warp.ts";
import type { Seen } from "./RollBox.vue";
import type { look } from "./theme.ts";

/** Pixels of the line with the name, between the rows, and around the round handle of a fade. */
export const HEAD = 22, GAP = 8, HANDLE = 7;
/** A clip on the screen. `sounds` is missing for one with a mistake, whose length nobody knows. */
export interface Block { n: number; clip: A.Clip; at: Ratio; beats: number; row: number; sounds?: Clip; /** Beats of the fades. */ rise: number; fall: number; /** Beats that its start has moved over its sound. */ skip?: number; /** It begins after the end of the song, so nobody hears it. */ late?: boolean }
export const placedOf = (b: Block): Placed | null => (b.sounds ? { n: b.n, at: b.at, beats: b.beats, sounds: b.sounds } : null);
/** Beats of a clip from the first sound of the song. */
export const startOf = (song: Song, c: Clip) => c.start.value - song.start.value;
/** Beats that the fades of a clip take. */
export function fadesOf(song: Song, c: Clip, beats: number): { rise: number; fall: number } {
  const from = startOf(song, c), end = secondsAt(song, from + beats);
  const before = (seconds: number) => { let [low, high] = [0, beats]; for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (end - secondsAt(song, from + mid) > seconds) low = mid; else high = mid; } return beats - high; };
  return { rise: c.fadeIn?.seconds ? Math.min(beats, beatAfter(song, from, c.fadeIn.seconds) - from) : 0, fall: c.fadeOut?.seconds ? before(c.fadeOut.seconds) : 0 };
}
/** Rows for clips, so that those which sound at the same time stand under each other. */
export function inRows<T extends { n: number; at: Ratio; beats: number }>(list: readonly T[]): Map<T, number> {
  const ends: number[] = [], out = new Map<T, number>();
  for (const b of [...list].sort((a, z) => a.at.compare(z.at) || a.n - z.n)) { const free = ends.findIndex((end) => end <= b.at.value + 1e-6), row = free < 0 ? ends.length : free; ends[row] = b.at.value + b.beats; out.set(b, row); }
  return out;
}
const CURVES: Record<Fade["curve"], (u: number) => number> = { linear: (u) => u, equal_power: (u) => Math.sin((Math.PI / 2) * u), ease_in: (u) => u * u, ease_out: (u) => 1 - (1 - u) ** 2 };

export interface Drawn { block: Block; /** The top of its row in pixels. */ top: number; label: string; chosen: boolean; /** A take in its row: only the waves, without a name and handles. */ lane?: boolean; /** Markers are where the handles of the fades would be. */ marked?: boolean; faint?: number; /** Another gain than it has, for a part. */ gain?: { from: number; to: number; db: number } }
export interface Look { song: Song; zoom: number; height: number; hue: string; colors: (typeof look)["value"]; peaks?: Peaks }

export function drawClip(c: CanvasRenderingContext2D, s: Seen, { block: b, top, label, chosen, lane, marked, faint = 1, gain }: Drawn, { song, zoom, height, hue, colors: l, peaks }: Look) {
  const at = b.at.value, { beats, skip = 0 } = b, x = at * zoom, w = Math.max(8, beats * zoom), y = top, clip = b.sounds, dark = l.high === "#fff", head = lane ? 0 : HEAD;
  if (x > s.x + s.width || x + w < s.x) return;
  c.save(); c.globalAlpha = faint; c.beginPath(); c.roundRect(x + 0.5, y + 0.5, w - 1, height - 1, 5);
  c.save(); c.clip();
  c.fillStyle = l.row; c.fillRect(x, y, w, height); c.globalAlpha = faint * (chosen ? 0.55 : 0.3); c.fillStyle = hue; c.fillRect(x, y, w, height); c.globalAlpha = faint;
  c.fillRect(x, y, w, head);
  const body = height - head, y0 = y + head;
  if (clip && peaks) {
    const channels = peaks.channels, a = body / (2 * channels.length), first = Math.max(x, Math.floor(s.x)), end = Math.min(x + w, s.x + s.width), base = 10 ** (clip.gain / 20);
    c.fillStyle = dark ? (chosen ? "#fff" : hue) : `color-mix(in srgb, ${hue} ${chosen ? 30 : 45}%, #101214)`;
    const index = (place: number) => (place * peaks.rate) / peaks.step;
    let last = placeIn(clip, Math.max(0, takenIn(song, clip, (first - x) / zoom + skip)));
    for (let p = first; p < end; p++) {
      const t = (p - x) / zoom, next = placeIn(clip, Math.max(0, takenIn(song, clip, t + skip + 1 / zoom))), jump = clip.reverse ? next > last : next < last, i0 = index(jump ? next : Math.min(last, next)), i1 = index(jump ? next : Math.max(last, next));
      last = next;
      const k = (gain && at + t >= gain.from && at + t < gain.to ? 10 ** (gain.db / 20) : base) * (t < b.rise ? CURVES[clip.fadeIn?.curve ?? "linear"](Math.max(0, t / b.rise)) : 1) * (t > beats - b.fall ? CURVES[clip.fadeOut?.curve ?? "linear"](Math.max(0, (beats - t) / b.fall)) : 1);
      channels.forEach(({ low, high }, n) => {
        let [down, up] = [0, 0];
        for (let i = Math.max(0, Math.floor(i0)); i < Math.min(high.length, Math.max(Math.floor(i0) + 1, Math.ceil(i1))); i++) { if (high[i] > up) up = high[i]; if (low[i] < down) down = low[i]; }
        const m = y0 + a * (1 + 2 * n), u = Math.min(1, up * k) * a * 0.94, d = Math.min(1, -down * k) * a * 0.94;
        c.fillRect(p, m - u - 0.5, 1, u + d + 1);
      });
    }
    c.fillStyle = l.line; for (let n = 1; n < channels.length; n++) c.fillRect(x, y0 + 2 * a * n, w, 1);
  }
  if (clip) {
    for (const [size, side, f] of [[b.rise, 1, clip.fadeIn], [b.fall, -1, clip.fadeOut]] as const) if (size) {
      const edge = side > 0 ? x : x + w, line = () => { c.beginPath(); c.moveTo(edge, y + height); for (let i = 1; i <= 24; i++) c.lineTo(edge + (side * size * zoom * i) / 24, y + height - body * CURVES[f?.curve ?? "linear"](i / 24)); };
      line(); c.lineTo(edge, y0); c.fillStyle = dark ? "#0007" : "#fff9"; c.fill(); line(); c.strokeStyle = l.high; c.lineWidth = 1; c.stroke();
    }
    if (clip.loop) { c.fillStyle = l.high; c.globalAlpha = faint * 0.6; const { from, to, count } = clip.loop, size = to - from; for (let n = 0, taken = clip.reverse ? clip.to - from : to - clip.from; n < Math.min(count - 1, 4096); n++, taken += size) { const v = beatsFor(song, clip, taken); if (v >= beats - 1e-6) break; c.fillRect(x + v * zoom, y, 1, height); } c.globalAlpha = faint; }
    if (clip.mute) { c.globalAlpha = faint * 0.72; c.fillStyle = l.shut; c.fillRect(x, y, w, height); c.globalAlpha = faint; }
  }
  if (b.late) { c.globalAlpha = faint * 0.72; c.fillStyle = l.shut; c.fillRect(x, y, w, height); c.globalAlpha = faint; }
  // The name stays in view while the clip does.
  c.fillStyle = clip?.mute || b.late ? l.text : l.on; c.font = "600 12px system-ui, sans-serif"; c.fillText(label, Math.max(x, s.x) + 9, y + HEAD / 2 + 0.5);
  c.restore();
  if (lane) { c.restore(); return; }
  c.strokeStyle = chosen ? l.high : clip ? "#0009" : hue; c.lineWidth = chosen ? 1.5 : 1; if (!clip) c.setLineDash([4, 3]); c.stroke(); c.setLineDash([]);
  if (chosen && !marked && faint === 1 && clip) for (const e of handlesOf(b, x, w, zoom)) { c.beginPath(); c.arc(e, y0 + HANDLE, 5, 0, 7); c.fillStyle = "#fff"; c.fill(); c.strokeStyle = "#17191b"; c.lineWidth = 1; c.stroke(); }
  c.restore();
}
/** Where the handles of the two fades are. */
export const handlesOf = (b: Block, x: number, w: number, zoom: number): [number, number] => { const inside = (v: number) => Math.max(x + HANDLE, Math.min(x + w - HANDLE, v)); return [inside(x + b.rise * zoom), inside(x + w - b.fall * zoom)]; };
/** Darkens what lies between some parts of a clip. */
export function drawGone(c: CanvasRenderingContext2D, b: Block, keep: readonly Range[], top: number, zoom: number, height: number) {
  let from = b.at.value;
  c.fillStyle = "#000a";
  for (const r of [...keep.map((k) => [k.from.value, k.to.value]), [b.at.value + b.beats, 0]]) { c.fillRect(from * zoom, top + HEAD, (r[0] - from) * zoom, height - HEAD); from = r[1]; }
}
/** The lines where a clip will be split. One that the user put there has a diamond, and the others a triangle. */
export function drawMarks(c: CanvasRenderingContext2D, marks: readonly { at: Ratio; own: boolean; chosen: boolean }[], top: number, zoom: number, height: number) {
  const y = top + HEAD, h = height - HEAD;
  for (const { at, own, chosen } of marks) {
    const x = at.value * zoom, r = chosen ? 8 : 6, w = chosen ? 3 : 1;
    c.fillStyle = "#000"; c.fillRect(x - w / 2 - 1, y, w + 2, h); c.fillStyle = "#fff"; c.fillRect(x - w / 2, y, w, h);
    c.beginPath();
    if (own) { c.moveTo(x, y); c.lineTo(x + r, y + r); c.lineTo(x, y + 2 * r); c.lineTo(x - r, y + r); } else { c.moveTo(x - r, y); c.lineTo(x + r, y); c.lineTo(x, y + r * 1.5); }
    c.closePath(); c.fill(); c.strokeStyle = "#000"; c.lineWidth = 1; c.stroke();
  }
}
/** What the warp tool shows on a clip. Places are seconds in the part of the file that it plays. */
export interface Warping { hits: readonly number[]; marks: readonly number[]; chosen: number | null; /** The chosen marker cannot go further. */ stopped: boolean }
/** Where sounds begin, the markers, and how many times as long each part got. */
export function drawWarp(c: CanvasRenderingContext2D, s: Seen, b: Block, { hits, marks, chosen, stopped }: Warping, top: number, zoom: number, height: number, song: Song) {
  const clip = b.sounds, x0 = b.at.value * zoom, y = top + HEAD, h = height - HEAD, end = s.x + s.width, seen = (x: number) => x > s.x - 12 && x < end + 12;
  if (!clip || x0 > end || x0 + b.beats * zoom < s.x) return;
  c.save(); c.beginPath(); c.rect(x0, y, b.beats * zoom, h); c.clip();
  if (clip.warp) {
    const { steps } = warpOf(song, clip), begin = startOf(song, clip);
    for (let i = 1; i < steps.length && steps[i - 1].beat < b.beats; i++) {
      const [p, q] = [steps[i - 1], steps[i]], x = x0 + p.beat * zoom, w = (Math.min(q.beat, b.beats) - p.beat) * zoom, times = (secondsAt(song, begin + q.beat) - secondsAt(song, begin + p.beat)) / (q.taken - p.taken);
      if (x > end || x + w < s.x || Math.abs(times - 1) < 0.005) continue;
      const long = times > 1, said = `${Math.round(times * 100)}%`;
      c.fillStyle = long ? "#ffb057" : "#7fd4ff"; c.fillRect(x + 2, y + h - 4, w - 4, 4);
      if (w < 38) continue;
      c.font = "600 11px system-ui, sans-serif"; const wide = c.measureText(said).width, m = x + w / 2 - wide / 2;
      c.fillStyle = "#000b"; c.fillRect(m - 4, y + h - 21, wide + 8, 15); c.fillStyle = long ? "#ffc98a" : "#a9e2ff"; c.fillText(said, m, y + h - 13);
    }
  }
  const is = (place: number) => chosen !== null && same(place, chosen);
  for (const place of hits) for (const beat of heardOf(song, clip, place, b.beats)) {
    const x = x0 + beat * zoom, r = is(place) ? 7 : 4.5, w = is(place) ? 2 : 1;
    if (!seen(x)) continue;
    c.fillStyle = "#0008"; c.fillRect(x - w / 2 - 1, y, w + 2, h); c.fillStyle = is(place) ? "#fff" : "#fff9"; c.fillRect(x - w / 2, y, w, h);
    c.beginPath(); c.moveTo(x - r, y); c.lineTo(x + r, y); c.lineTo(x, y + r * 1.4); c.closePath(); c.fillStyle = is(place) ? "#fff" : "#0006"; c.fill(); c.strokeStyle = "#fff"; c.lineWidth = 1; c.stroke();
  }
  for (const place of marks) for (const beat of heardOf(song, clip, place, b.beats)) {
    const x = x0 + beat * zoom, r = is(place) ? 8 : 6, w = is(place) ? 3 : 2;
    if (!seen(x)) continue;
    c.fillStyle = "#000"; c.fillRect(x - w / 2 - 1, y, w + 2, h); c.fillStyle = is(place) && stopped ? "#ff6b4a" : "#fff"; c.fillRect(x - w / 2, y, w, h);
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + r, y + r); c.lineTo(x, y + 2 * r); c.lineTo(x - r, y + r); c.closePath(); c.fill(); c.strokeStyle = "#000"; c.lineWidth = 1; c.stroke();
  }
  c.restore();
}
/** The level beside the rows: 50, 0 and −50 for each channel. */
export function drawScale(c: CanvasRenderingContext2D, s: Seen, width: number, rows: readonly { top: number; channels: number }[], height: number, l: (typeof look)["value"]) {
  c.fillStyle = l.ruler; c.fillRect(0, s.y, width, s.height);
  c.fillStyle = l.text; c.font = "11px system-ui, sans-serif"; c.textAlign = "right";
  for (const r of rows) { const a = (height - HEAD) / (2 * r.channels); for (let n = 0; n < r.channels; n++) { const m = r.top + HEAD + a * (1 + 2 * n); for (const v of a > 21 ? [50, 0, -50] : [0]) { const y = m - (v / 100) * a; c.fillText(String(v), width - 9, y + 0.5); c.fillRect(width - 6, y, 5, 1); } } }
  c.textAlign = "left";
}
