// What an AI agent reads about the macros. The compiler says what they take, the English manual says what it means, and nothing is said twice.
import { type Parameter, STANDARD } from "../../../engine/compiler/library.ts";
import { OPERATORS } from "../../../engine/compiler/macros.ts";
import { octave } from "../../../engine/compiler/values.ts";
import { cut } from "./answers.ts";

/** Texts of two pages of the manual: the standard macros, and the operators. */
export interface MacroPages { macros: string; operators: string }
export interface Macro { name: string; about: string; /** Of the page: `chords` or `notes`. */ from: "chords" | "notes"; arguments: { name: string; type: string; default?: string; required?: true; about: string }[]; example: string }
export interface Operator { name: string; about: string; arguments: string[]; block?: number; example: string }

const TYPES: Record<string, string> = {
  BeatDuration: "a length such as 1/8", "Time or BeatDuration": "a time such as 10ms or a length such as 1/64", Semitone: "semitones such as 12st", Norm: "0 to 1", Float: "a number", Int: "a whole number",
  UInt8: "a whole number to 255", UInt16: "a whole number to 65535", UInt32: "a whole number from 0", UInt64: "a whole number from 0", Range: "pitches such as c3..c5", List: "a list of pitches", String: "a text",
};
const typeOf = ({ type, least, above }: Parameter) => `${Array.isArray(type) ? type.join(" | ") : TYPES[type] ?? type}${above !== undefined ? `, more than ${above}` : least !== undefined ? `, at least ${least}` : ""}`;
/** A default as a song writes it. */
function written(v: Parameter["default"]): string | undefined {
  switch (v?.t) {
    case "beats": { const whole = v.v.value / 4, n = Math.round(1 / whole); return !whole ? "0" : `1/${n}`; }
    case "int": case "float": case "name": case "string": return String(v.v);
    case "range": return [v.low, v.high].map((x) => (x?.t === "pitch" ? octave(x.v) : "")).join("..");
    case "null": return "null";
    case "list": return `[${v.v.map((x) => (x.t === "pitch" ? octave(x.v) : "?")).join(", ")}]`;
    default: return undefined;
  }
}
/** Text for reading: links and marks of the manual are gone. */
const plain = (md: string) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^> \[!\w+\]\n/gm, "").replace(/^> /gm, "").trim();
const block = (text: string) => /^```\w+[^\n]*\n([^]*?)^```$/m.exec(text)?.[1].trim() ?? "";
const chapters = (page: string, mark: string) => page.split(new RegExp(`^${mark} (?=.*\\{#)`, "m")).slice(1).map((t) => ({ head: t.slice(0, t.indexOf("\n")), text: t.slice(t.indexOf("\n") + 1).split(/^#{1,3} /m)[0] }));

export function macrosOf({ macros }: MacroPages): Macro[] {
  const there = new Map(chapters(macros, "###").map(({ head, text }) => [head.split(" ")[0], text]));
  return Object.entries(STANDARD).map(([name, { from, parameters }]) => {
    const text = there.get(name) ?? "", rows = new Map([...text.matchAll(/^\| `(\w+)` \| (.*) \|$/gm)].map((m) => [m[1], plain(m[2])]));
    return { name, from, about: plain(text.split(/^::macro/m)[0]), example: block(text), arguments: parameters.map((p) => { const value = written(p.default); return { name: p.name, type: typeOf(p), ...(value !== undefined && { default: value }), ...(!p.default && { required: true as const }), about: rows.get(p.name) ?? "" }; }) };
  });
}
export function operatorsOf({ operators }: MacroPages): Operator[] {
  const all = chapters(operators, "##");
  return Object.entries(OPERATORS).map(([name, { args, block: takes }]) => {
    const text = all.find(({ head }) => head.split("{")[0].includes(`\`${name}\``))?.text ?? "";
    return { name, arguments: args, ...(takes && { block: takes }), example: block(text), about: plain(text.replace(/^```[^]*?^```$/gm, "")).replace(/\n{2,}/g, "\n") };
  });
}
/** One line about each, where all the words are found. */
export function macroLines(pages: MacroPages, find: string): string[] {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), first = (s: string) => /^.*?[.!?](?=\s|$)/s.exec(s)?.[0] ?? s;
  const rows = [
    ...macrosOf(pages).map((m) => ({ line: `${m.name}(${m.arguments.map((a) => `${a.name}${a.required ? "" : "?"}`).join(", ")}): ${m.from} to notes. ${first(m.about)}`, all: [m.about, ...m.arguments.flatMap((a) => [a.name, a.type, a.about])].join(" ") })),
    ...operatorsOf(pages).map((o) => ({ line: `${o.name}${o.arguments.length ? `(${o.arguments.join(", ")})` : ""}: operator inside a macro. ${first(o.about)}`, all: o.about })),
  ];
  return rows.filter((r) => words.every((w) => `${r.line} ${r.all}`.toLowerCase().includes(w))).map((r) => cut(r.line, 220));
}
