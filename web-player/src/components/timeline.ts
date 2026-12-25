import type { View } from "../core/song.ts";

export interface Look { width: number; height: number; beat: number | null; chords: string; audible(track: string): boolean }

/** Where the beats lie in a picture of this width. */
export function scaleOf(view: View, width: number) {
  const compact = width < 520, left = compact ? 56 : 92, space = width - left - (compact ? 6 : 10), beats = Math.max(4, Math.ceil(view.length || 4));
  return { compact, left, xOf: (beat: number) => left + beat / beats * space, beatAt: (x: number) => (x - left) / space * beats, space, beats };
}

/** Bars, chords, the notes of every track and the heard place. */
export function drawTimeline(c: CanvasRenderingContext2D, view: View, { width, height, beat, chords, audible }: Look) {
  c.clearRect(0, 0, width, height);
  c.fillStyle = "#090d13"; c.fillRect(0, 0, width, height);
  const lanes = view.tracks.length + (view.chords.length ? 1 : 0);
  if (!lanes) return;
  const { compact, xOf, space, beats } = scaleOf(view, width), top = compact ? 10 : 14, bottom = height - (compact ? 20 : 24), lane = (bottom - top) / lanes;
  const line = (x: number, color: string) => { c.strokeStyle = color; c.beginPath(); c.moveTo(x, top); c.lineTo(x, bottom); c.stroke(); };
  const label = (text: string, y: number, color: string) => { c.fillStyle = color; c.fillText(text.slice(0, compact ? 8 : 14), 5, y + (compact ? 11 : 15)); };
  c.font = `${compact ? 9 : 11}px ui-monospace,monospace`;
  for (let b = 0; b <= beats; b++) line(xOf(b), "#20293c");
  view.bars.forEach((b, i) => { line(xOf(b), "#3b4c6c"); c.fillStyle = "#7787a5"; c.fillText(`B${i + 1}`, xOf(b) + 3, height - 7); });
  let y = top;
  if (view.chords.length) {
    label(`◇${chords}`, y, "#d0b5ff");
    for (const { start, duration, symbol } of view.chords) {
      const x = xOf(start), w = Math.max(2, duration / beats * space);
      c.fillStyle = "#5a3f78"; c.fillRect(x, y + lane * 0.2, w, lane * 0.6);
      c.fillStyle = "#eadcff"; if (w > 25) c.fillText(symbol, x + 3, y + lane * 0.62);
    }
    y += lane;
  }
  for (const { name, events } of view.tracks) {
    label(name, y, audible(name) ? "#c7d5eb" : "#596477");
    let low = 127, high = 0;
    for (const { pitch } of events) if (pitch !== undefined) { low = Math.min(low, pitch); high = Math.max(high, pitch); }
    for (const { start, duration, pitch } of events) {
      const x = xOf(start), w = Math.max(2, duration / beats * space);
      if (pitch === undefined) { c.fillStyle = "#d9a657"; c.fillRect(x, y + lane * 0.28, Math.max(3, w * 0.4), lane * 0.44); }
      else { c.fillStyle = "#65bde9"; c.fillRect(x, y + lane * 0.78 - (pitch - low) / Math.max(1, high - low) * lane * 0.56, w, Math.max(3, Math.min(6, lane * 0.12))); }
    }
    y += lane;
  }
  if (beat !== null) { c.lineWidth = 2; line(xOf(Math.min(beat, view.length)), "#ffef8a"); c.lineWidth = 1; }
}
