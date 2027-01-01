// What moves behind the words. Each picture is made from the place in the song alone, so it stops, jumps and goes on with the song.
import type { Song } from "../../../engine/compiler/song.ts";
import { type Mood, moodsOf } from "../core/lyrics.ts";
import { lengthOf, sectionAt, spanOf } from "../core/timing.ts";

interface Sung { from: number; to: number; pitch: number }
type Draw = (c: CanvasRenderingContext2D, w: number, h: number, beat: number, notes: readonly Sung[]) => void;
/** Always the same number from 0 to 1 for `n`. */
const some = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const HUES: Record<Mood, number> = { stars: 205, waves: 245, sparks: 325 }, /** Beats in which one goes over into the next. */ BLEND = 2, ROUND = Math.PI * 2, LASTS = 5;

const DRAW: Record<Mood, Draw> = {
  stars(c, w, h, beat) {
    const far = Math.hypot(w, h) / 2;
    for (let i = 0; i < 170; i++) {
      const z = 1 - ((some(i) + beat * 0.018) % 1), turn = some(i + 500) * ROUND, d = ((0.04 + 0.2 * some(i + 900)) / (z + 0.06)) * far, x = w / 2 + Math.cos(turn) * d, y = h / 2 + Math.sin(turn) * d;
      if (x < 0 || y < 0 || x > w || y > h) continue;
      c.fillStyle = `hsl(${200 + some(i + 50) * 60} 80% 88% / ${Math.min(1, (1 - z) * 1.5) * 0.85})`; c.beginPath(); c.arc(x, y, 0.7 + (1 - z) * 2.3, 0, ROUND); c.fill();
    }
  },
  /** They rise with the voice. */
  waves(c, w, h, beat, notes) {
    let lift = 0, tone = 67;
    for (const n of notes) { if (n.from > beat) break; if (n.to + 2 <= beat) continue; const on = Math.min(1, (beat - n.from) * 4) * (beat > n.to ? Math.exp(-(beat - n.to) * 2) : 1); if (on > lift) { lift = on; tone = n.pitch; } }
    for (let k = 0; k < 7; k++) {
      const middle = h * (0.3 + k * 0.095) - Math.max(-24, Math.min(24, tone - 67)) * h * 0.006, high = h * (0.045 + 0.06 * lift) * (1 - k * 0.06);
      c.beginPath();
      for (let x = -10; x <= w + 10; x += 10) { const u = (x / w) * ROUND, y = middle + high * (Math.sin(u * (1 + 0.13 * k) + beat * (0.35 + 0.05 * k) + k) + 0.5 * Math.sin(u * 2.3 - beat * 0.5 + k * 2)); if (x < 0) c.moveTo(x, y); else c.lineTo(x, y); }
      c.lineTo(w + 10, h + 10); c.lineTo(-10, h + 10); c.closePath();
      c.fillStyle = `hsl(${235 + k * 14} 75% ${46 + k * 3}% / .13)`; c.fill(); c.strokeStyle = `hsl(${225 + k * 14} 90% 75% / ${0.18 + 0.35 * lift})`; c.lineWidth = 1.5; c.stroke();
    }
  },
  /** Each sung note scatters some. */
  sparks(c, w, h, beat, notes) {
    const size = Math.min(w, h);
    for (const [i, n] of notes.entries()) {
      const t = beat - n.from;
      if (t < 0) break;
      if (t > LASTS) continue;
      const x0 = w * (0.06 + 0.88 * some(i)), y0 = h * Math.max(0.1, Math.min(0.95, 0.95 - ((n.pitch - 58) / 22) * 0.7)), glow = Math.max(0, 1 - t / 1.6);
      if (glow) { const r = size * (0.12 + 0.2 * t), g = c.createRadialGradient(x0, y0, 0, x0, y0, r); g.addColorStop(0, `hsl(${300 + some(i) * 80} 90% 70% / ${0.3 * glow})`); g.addColorStop(1, "transparent"); c.fillStyle = g; c.fillRect(x0 - r, y0 - r, 2 * r, 2 * r); }
      for (let k = 0; k < 12; k++) {
        const turn = some(i * 31 + k) * ROUND, fast = 0.1 + 0.3 * some(i * 17 + k), gone = 1 - Math.exp(-t * 1.1);
        c.fillStyle = `hsl(${300 + some(i + k) * 90} 95% 80% / ${(1 - t / LASTS) * 0.8})`; c.beginPath(); c.arc(x0 + Math.cos(turn) * fast * gone * size, y0 + Math.sin(turn) * fast * gone * size - t * size * 0.05, 1 + 2.4 * some(k + i * 7), 0, ROUND); c.fill();
      }
    }
  },
};

/** Draws what belongs to a beat. `still` shows one picture for each section. */
export function drawEffect(canvas: HTMLCanvasElement, song: Song, notes: readonly Sung[], beat: number, still: boolean) {
  const scale = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight, c = canvas.getContext("2d");
  if (!w || !h || !c) return;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) { canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale); }
  const place = Math.min(beat, lengthOf(song) - 1e-3), i = Math.max(0, sectionAt(song, place)), moods = moodsOf(song), now = moods[i] ?? "waves", was = moods[i - 1] ?? now, from = song.sections[i] ? spanOf(song, song.sections[i]).from : 0, part = still ? 1 : Math.min(1, Math.max(0, (place - from) / BLEND)), hue = HUES[was] + (HUES[now] - HUES[was]) * part, at = still ? from + 3 : place;
  canvas.dataset.mood = now;
  c.setTransform(scale, 0, 0, scale, 0, 0); c.globalAlpha = 1;
  const sky = c.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, `hsl(${hue} 55% 9%)`); sky.addColorStop(1, `hsl(${hue + 25} 55% 20%)`); c.fillStyle = sky; c.fillRect(0, 0, w, h);
  if (was !== now && part < 1) { c.globalAlpha = 1 - part; DRAW[was](c, w, h, at, notes); }
  c.globalAlpha = was === now ? 1 : part; DRAW[now](c, w, h, at, notes); c.globalAlpha = 1;
}
