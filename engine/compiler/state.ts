// The state and the files of a plugin (spec §70.5, §70.6): between the text of a song, values and CBOR.
import type * as A from "./ast.ts";
import type { Report } from "./diagnostics.ts";
import { terminal } from "./lexer.ts";
import { Float, decode, encode } from "../host/cbor.ts";

/** Whole numbers are `number` or `bigint`, and other numbers are `Float`, so that no type gets lost. */
export type StateValue = null | boolean | number | bigint | Float | string | Uint8Array | StateValue[] | StateMap;
export interface StateMap { [key: string]: StateValue }

export const MOST_BYTES = 1 << 20, MOST_LEVELS = 32;
const INT = [-(2n ** 63n), 2n ** 64n - 1n];

const isMap = (v: StateValue): v is StateMap => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Float) && !(v instanceof Uint8Array);
/** Levels of lists and maps. */
const levels = (v: StateValue): number => (Array.isArray(v) ? 1 + Math.max(0, ...v.map(levels)) : isMap(v) ? 1 + Math.max(0, ...Object.values(v).map(levels)) : 0);

export function stateBytes(state: StateMap): Uint8Array {
  if (levels(state) > MOST_LEVELS) throw new RangeError(`the state has more than ${MOST_LEVELS} levels`);
  const bytes = encode(state);
  if (bytes.length > MOST_BYTES) throw new RangeError("the state is larger than 1 MiB; larger data belongs in a file");
  return bytes;
}
export function stateOf(bytes: Uint8Array): StateMap {
  if (bytes.length > MOST_BYTES) throw new RangeError("the state is larger than 1 MiB; larger data belongs in a file");
  const state = decode(bytes, true) as StateValue;
  if (!isMap(state)) throw new TypeError("the state is not a map");
  if (levels(state) > MOST_LEVELS) throw new RangeError(`the state has more than ${MOST_LEVELS} levels`);
  return state;
}

// From the text ---------------------------------------------------------------------------------------------------

/** Reads a record. Mistakes go to the report, and what has one is left out. */
export function readRecord(record: A.Record, report: Report): StateMap {
  const none = Symbol("mistake");
  const value = (d: A.Data): StateValue | typeof none => {
    switch (d.kind) {
      case "string": return d.value.normalize("NFC");
      case "constant": return d.text === "null" ? null : d.text === "true";
      case "record": return map(d);
      case "data_list": { const items = d.items.map(value); return items.includes(none) ? none : (items as StateValue[]); }
      case "bytes": try { return fromBase64(d.of.value); } catch { report.add("string", "bytes takes Base64 with its padding", d.of.from, d.of.to); return none; }
      case "data_number": {
        if (d.text.includes(".")) {
          const x = Number(d.text);
          if (Number.isFinite(x)) return new Float(x === 0 ? 0 : x);
        } else {
          const n = BigInt(d.text);
          if (n >= INT[0] && n <= INT[1]) return Number.isSafeInteger(Number(n)) ? Number(n) || 0 : n;
        }
        report.add("number", "this number is too large", d.from, d.to);
        return none;
      }
    }
  };
  const map = (r: A.Record): StateMap => {
    const seen = new Map<string, StateValue>();
    for (const e of r.items) {
      if (e.kind === "bad") continue;
      const key = ("value" in e.key ? e.key.value : e.key.text).normalize("NFC"), v = value(e.value);
      if (seen.has(key)) report.add("twice", `There is another ${key}`, e.key.from, e.key.to);
      else if (v !== none) seen.set(key, v);
    }
    return Object.fromEntries(seen);
  };
  const state = map(record);
  try { stateBytes(state); } catch (e) { report.add("range", (e as Error).message, record.from, record.to); return {}; }
  return state;
}

const HASH = /^sha256:[0-9a-f]{64}$/;
export const goodFileName = (name: string) => !/[/\\\p{Cc}]/u.test(name) && name !== "." && name !== ".." && name.length > 0 && new TextEncoder().encode(name).length <= 255;
/** Names of the files with their SHA-256 as 64 characters. */
export function readFiles(files: A.Files, report: Report): Record<string, string> {
  const out = new Map<string, string>();
  for (const f of files.items) {
    if (f.kind === "bad") continue;
    const name = f.name.value.normalize("NFC");
    if (!goodFileName(name)) report.add("string", "this cannot be the name of a file", f.name.from, f.name.to);
    else if (!HASH.test(f.hash.value)) report.add("string", "a file needs sha256: and 64 small hexadecimal digits", f.hash.from, f.hash.to);
    else if (out.has(name)) report.add("twice", `There is another file ${name}`, f.name.from, f.name.to);
    else out.set(name, f.hash.value.slice(7));
  }
  return Object.fromEntries(out);
}

/** SHA-256 of files by their name, for each place of the plugin. */
export type SlotFiles = Record<string, Record<string, string>>;
/** `known` are the places that the plugin has. */
export function readSlots(slots: A.Slots, known: readonly string[], report: Report): SlotFiles {
  const out: SlotFiles = {};
  for (const s of slots.items) {
    if (s.kind === "bad") continue;
    const { text, from, to } = s.name;
    if (!known.includes(text)) report.add("unknown", `The plugin has no place ${text} for files`, from, to);
    else if (Object.hasOwn(out, text)) report.add("twice", `There is another ${text}`, from, to);
    else out[text] = readFiles(s.files, report);
  }
  return out;
}

// To the text -----------------------------------------------------------------------------------------------------

const WIDTH = 100;
const quoted = (s: string) => `"${s.replace(/["\\\p{Cc}]/gu, (c) => ({ '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" })[c] ?? `\\u{${c.codePointAt(0)!.toString(16)}}`)}"`;
const keyText = (k: string) => { const { re } = terminal.WORD; re.lastIndex = 0; return re.test(k) && re.lastIndex === k.length ? k : quoted(k); };
function floatText(x: number) {
  const [digits, power] = String(x === 0 ? 0 : x).split("e");
  return `${digits.includes(".") ? digits : `${digits}.0`}${power === undefined ? "" : `e${power.replace("+", "")}`}`;
}
/** The shortest text that reads as the same value. Long lists and maps take several lines, `indent` deep. */
export function writeState(v: StateValue, indent = ""): string {
  if (v === null) return "null";
  if (typeof v === "string") return quoted(v);
  if (typeof v !== "object") return String(v);
  if (v instanceof Float) return floatText(v.value);
  if (v instanceof Uint8Array) return `bytes("${toBase64(v)}")`;
  const list = Array.isArray(v), inner = `${indent}  `, parts = list ? v.map((x) => writeState(x, inner)) : Object.entries(v).map(([k, x]) => `${keyText(k)}: ${writeState(x, inner)}`);
  if (!parts.length) return list ? "[]" : "{}";
  const flat = list ? `[${parts.join(", ")}]` : `{ ${parts.join("  ")} }`;
  if (indent.length + flat.length <= WIDTH && !flat.includes("\n")) return flat;
  if (!list) return `{\n${parts.map((p) => `${inner}${p}\n`).join("")}${indent}}`;
  // Short items share a line, like the points of a curve.
  const lines = [""];
  parts.forEach((p, i) => {
    const text = i < parts.length - 1 ? `${p},` : p, last = lines.at(-1)!;
    if (last && (text.includes("\n") || last.includes("\n") || inner.length + last.length + 1 + text.length > WIDTH)) lines.push(text); else lines[lines.length - 1] = last ? `${last} ${text}` : text;
  });
  return `[\n${lines.map((l) => `${inner}${l}\n`).join("")}${indent}]`;
}
export const writeFiles = (files: Record<string, string>, indent = "") => `{\n${Object.entries(files).map(([name, hash]) => `${indent}  ${quoted(name)}: "sha256:${hash}"\n`).join("")}${indent}}`;
export const writeSlots = (slots: SlotFiles, indent = "") => `{\n${Object.entries(slots).filter(([, f]) => Object.keys(f).length).map(([slot, f]) => `${indent}  ${slot} ${writeFiles(f, `${indent}  `)}\n`).join("")}${indent}}`;

function fromBase64(text: string): Uint8Array {
  if (text.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new TypeError("not Base64");
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  // Every value has one text.
  if (toBase64(bytes) !== text) throw new TypeError("not Base64");
  return bytes;
}
function toBase64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
