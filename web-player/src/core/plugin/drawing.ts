// Checks a drawing of a plugin and puts it on a canvas (spec §70.9).
import type { Drawing, Region } from "./editor.ts";

const MOST_COMMANDS = 20_000, MOST_POINTS = 200_000, MOST_SAVES = 32, STYLES = ["fill", "stroke", "both"], CURSORS = ["default", "pointer", "text", "move", "resize_x", "resize_y", "crosshair", "none"], ROLES = ["slider", "button", "checkbox", "option", "image"];
type Kind = "n" | "c" | "s" | "t" | "a" | "b" | "p" | "g";
const COMMANDS: Record<string, string> = { save: "", restore: "", transform: "nnnnnn", clip: "nnnn", fill: "c", stroke: "cn", gradient: "nnnng", rect: "nnnnns", ellipse: "nnnns", arc: "nnnnn", line: "pbs", text: "tnnnna", image: "tnnnn" };

/** Why a drawing cannot be shown, or null. */
export function wrongIn({ commands, regions, cursor }: Drawing, picture: (path: string) => boolean): string | null {
  if (!Array.isArray(commands) || !Array.isArray(regions) || !CURSORS.includes(cursor)) return "it is not a drawing";
  if (commands.length > MOST_COMMANDS) return "it has too many commands";
  let points = 0, saves = 0;
  const number = (v: unknown) => typeof v === "number" && Number.isFinite(v), color = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffffff;
  const good: Record<Kind, (v: any) => boolean> = {
    n: number, c: color, s: (v) => STYLES.includes(v), t: (v) => typeof v === "string", a: (v) => ["left", "center", "right"].includes(v), b: (v) => typeof v === "boolean",
    p: (v) => v instanceof Uint8Array && v.length % 8 === 0 && (points += v.length / 8) <= MOST_POINTS,
    g: (v) => Array.isArray(v) && v.length > 0 && v.every((s) => Array.isArray(s) && number(s[0]) && s[0] >= 0 && s[0] <= 1 && color(s[1])),
  };
  for (const [i, c] of commands.entries()) {
    const [name, ...args] = c as [string, ...unknown[]], kinds = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
    if (kinds === null || args.length !== kinds.length || !args.every((v, k) => good[kinds[k] as Kind](v))) return `command ${i + 1} (${String(name)}) is wrong`;
    if (name === "save" && ++saves > MOST_SAVES) return "it saves too often";
    if (name === "restore" && --saves < 0) return "it restores what it did not save";
    if ((name === "ellipse" && ((args[2] as number) < 0 || (args[3] as number) < 0)) || (name === "arc" && (args[2] as number) < 0)) return `command ${i + 1} has a negative size`;
    if (name === "image" && !picture(args[0] as string)) return `there is no picture ${args[0]}`;
  }
  if (!regions.every((r: Region) => typeof r.id === "string" && typeof r.label === "string" && ROLES.includes(r.role) && [r.x, r.y, r.width, r.height].every(number))) return "a region is wrong";
  return null;
}

export const colorText = (c: number) => `#${c.toString(16).padStart(8, "0")}`;
/** `#rrggbb` or `rgb(…)` as the number of a color. */
export function colorNumber(text: string) {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text.trim());
  if (hex) return parseInt(hex[1] + (hex[2] ?? "ff"), 16);
  const [r = 0, g = 0, b = 0, a = 1] = (text.match(/[\d.]+/g) ?? []).map(Number);
  return ((r << 24) | (g << 16) | (b << 8) | Math.round(a * 255)) >>> 0;
}

export function draw(g: CanvasRenderingContext2D, { commands }: Drawing, scale: number, font: string, picture: (path: string) => CanvasImageSource | undefined) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.save();
  g.scale(scale, scale);
  g.lineJoin = "round";
  const show = (how: string) => { if (how !== "stroke") g.fill(); if (how !== "fill") g.stroke(); };
  for (const [name, ...a] of commands as [string, ...any[]][]) switch (name) {
    case "save": g.save(); break;
    case "restore": g.restore(); break;
    case "transform": g.transform(a[0], a[1], a[2], a[3], a[4], a[5]); break;
    case "clip": g.beginPath(); g.rect(a[0], a[1], a[2], a[3]); g.clip(); break;
    case "fill": g.fillStyle = colorText(a[0]); break;
    case "stroke": g.strokeStyle = colorText(a[0]); g.lineWidth = a[1]; break;
    case "gradient": { const f = g.createLinearGradient(a[0], a[1], a[2], a[3]); for (const [at, c] of a[4]) f.addColorStop(at, colorText(c)); g.fillStyle = f; break; }
    case "rect": g.beginPath(); g.roundRect(a[0], a[1], a[2], a[3], Math.max(0, a[4])); show(a[5]); break;
    case "ellipse": g.beginPath(); g.ellipse(a[0], a[1], a[2], a[3], 0, 0, 2 * Math.PI); show(a[4]); break;
    case "arc": g.beginPath(); g.arc(a[0], a[1], a[2], a[3], a[4]); g.stroke(); break;
    case "line": {
      const bytes = a[0] as Uint8Array, v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      g.beginPath();
      for (let i = 0; i < bytes.length; i += 8) g.lineTo(v.getFloat32(i, true), v.getFloat32(i + 4, true));
      if (a[1]) g.closePath();
      show(a[2]);
      break;
    }
    case "text": g.font = `${a[4]} ${a[3]}px ${font}`; g.textAlign = a[5]; g.fillText(a[0], a[1], a[2]); break;
    case "image": { const p = picture(a[0]); if (p) g.drawImage(p, a[1], a[2], a[3], a[4]); }
  }
  g.restore();
}
