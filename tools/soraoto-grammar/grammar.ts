// Runs the formal grammar of the specification as it is written: counts every way to read a text and
// generates random texts, so that a rule with two readings shows up.
import { readFileSync } from "node:fs";

type Terminal = { kind: "terminal"; name: string; re: RegExp; adjacent: boolean };
type Literal = { kind: "literal"; name: string; re: RegExp; adjacent: boolean };
type Node =
  | Terminal | Literal
  | { kind: "rule"; name: string }
  | { kind: "choice" | "sequence"; parts: Node[] }
  | { kind: "optional" | "repeat"; part: Node };
export type Grammar = { rules: Record<string, Node>; samples: Record<string, string[]> };
export type Reading = { count: number; ambiguous: string; error: string };

const spec = (file: string) => readFileSync(new URL(`../../docs/specs/soraotoDSL/spec/${file}`, import.meta.url), "utf8");
const fenced = (text: string, tag: string) => {
  const found = [...text.matchAll(new RegExp("^```" + tag + "\\n([\\s\\S]*?)^```$", "gm"))];
  if (found.length !== 1) throw new Error(`expected one ${tag} block, found ${found.length}`);
  return found[0][1];
};

/** Lines `NAME = regex`. `{NAME}` inserts an earlier line; `NAME ~= regex` touches the previous token. */
function readTerminals(text: string) {
  const sources: Record<string, string> = {}, out: Record<string, { re: RegExp; adjacent: boolean }> = {};
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z_]+) (~?)= (.*)$/);
    if (!m) { if (line.trim()) throw new Error(`terminal line: ${line}`); continue; }
    sources[m[1]] = m[3].replace(/\{([A-Z_]+)\}/g, (_, n) => { if (!sources[n]) throw new Error(`terminal ${n}`); return `(?:${sources[n]})`; });
    out[m[1]] = { re: new RegExp(sources[m[1]], "uy"), adjacent: m[2] === "~" };
  }
  return out;
}

export function compile(ebnf: string, terminalText: string, samples: Record<string, string[]> = {}): Grammar {
  const terminals = readTerminals(terminalText), rules: Record<string, Node> = {};
  const tokens = ebnf.replace(/\(\*[\s\S]*?\*\)/g, "").match(/"[^"]*"|\w+|\S/g) ?? [];
  let i = 0;
  const choice = (): Node => { const parts = [sequence()]; while (tokens[i] === "|") { i++; parts.push(sequence()); } return parts.length > 1 ? { kind: "choice", parts } : parts[0]; };
  const sequence = (): Node => { const parts: Node[] = []; while (i < tokens.length && !"|;)]}".includes(tokens[i])) parts.push(single()); return parts.length === 1 ? parts[0] : { kind: "sequence", parts }; };
  const single = (): Node => {
    const t = tokens[i++];
    if (t === "~") { const next = single(); if (next.kind !== "literal" && next.kind !== "terminal") throw new Error("~ before a rule"); return { ...next, adjacent: true }; }
    if (t === "[" || t === "{" || t === "(") { const part = choice(); i++; return t === "(" ? part : { kind: t === "[" ? "optional" : "repeat", part }; }
    if (t[0] === '"') {
      const v = t.slice(1, -1), end = /\w$/.test(v) ? "(?![\\p{XID_Continue}])" : v === "|" ? "(?![>|])" : v === "-" ? "(?!>)" : v === "!" ? "(?!=)" : "";
      return { kind: "literal", name: v, re: new RegExp(v.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&") + end, "uy"), adjacent: false };
    }
    if (terminals[t]) return { kind: "terminal", name: t, ...terminals[t] };
    if (/^[A-Z_]+$/.test(t)) throw new Error(`unknown terminal ${t}`);
    return { kind: "rule", name: t };
  };
  while (i < tokens.length) { const name = tokens[i++]; i++; if (rules[name]) throw new Error(`rule ${name} twice`); rules[name] = choice(); i++; }
  const used = new Set<string>();
  const visit = (n: Node) => { if (n.kind === "rule") { used.add(n.name); if (!rules[n.name]) throw new Error(`unknown rule ${n.name}`); } else if ("parts" in n) n.parts.forEach(visit); else if ("part" in n) visit(n.part); };
  Object.values(rules).forEach(visit);
  for (const name of Object.keys(rules)) if (name !== "file" && !used.has(name)) throw new Error(`unused rule ${name}`);
  return { rules, samples };
}

export const songSource = () => ({ ebnf: fenced(spec("01-language.md"), "ebnf song"), terminals: fenced(spec("01-language.md"), "terminals") });
export const interfaceSource = () => fenced(spec("03-plugin-model.md"), "ebnf interface");

const BLANK = /(?:\s+|\/\/[^\n]*)+/y;
/** End of the blanks and comments from `p`; block comments nest. */
function skipBlank(s: string, p: number): number {
  for (;;) {
    BLANK.lastIndex = p;
    if (BLANK.test(s)) p = BLANK.lastIndex;
    if (!s.startsWith("/*", p)) return p;
    let depth = 0, q = p;
    do {
      if (s.startsWith("/*", q)) { depth++; q += 2; } else if (s.startsWith("*/", q)) { depth--; q += 2; } else if (q++ >= s.length) return p;
    } while (depth);
    p = q;
  }
}

export function read(g: Grammar, s: string, start = "file"): Reading {
  const memo = new Map<string, Map<number, Map<number, number>>>(), several: [string, number, number][] = [], wanted = new Set<string>();
  let far = 0;
  const add = (m: Map<number, number>, end: number, n: number) => m.set(end, Math.min(1e6, (m.get(end) ?? 0) + n));
  const run = (n: Node, p: number): Map<number, number> => {
    switch (n.kind) {
      case "literal": case "terminal": {
        const q = n.adjacent ? p : skipBlank(s, p);
        n.re.lastIndex = q;
        if (n.re.test(s)) return new Map([[n.re.lastIndex, 1]]);
        if (q > far) { far = q; wanted.clear(); }
        if (q === far) wanted.add(n.name);
        return new Map();
      }
      case "rule": {
        let at = memo.get(n.name);
        if (!at) memo.set(n.name, (at = new Map()));
        let r = at.get(p);
        if (!r) { at.set(p, (r = run(g.rules[n.name], p))); for (const [end, c] of r) if (c > 1) several.push([n.name, p, end]); }
        return r;
      }
      case "choice": { const r = new Map<number, number>(); for (const part of n.parts) for (const [end, c] of run(part, p)) add(r, end, c); return r; }
      case "optional": { const r = new Map(run(n.part, p)); add(r, p, 1); return r; }
      case "sequence": {
        let now = new Map([[p, 1]]);
        for (const part of n.parts) { const next = new Map<number, number>(); for (const [q, c] of now) for (const [end, d] of run(part, q)) add(next, end, c * d); now = next; if (!now.size) break; }
        return now;
      }
      case "repeat": {
        const r = new Map([[p, 1]]), done = new Set<number>(), open = [p];
        while (open.length) {
          open.sort((a, b) => a - b);
          const q = open.shift()!;
          if (done.has(q)) continue;
          done.add(q);
          for (const [end, c] of run(n.part, q)) if (end > q) { add(r, end, c * r.get(q)!); open.push(end); }
        }
        return r;
      }
    }
  };
  let count = 0;
  for (const [end, c] of run({ kind: "rule", name: start }, 0)) if (skipBlank(s, end) === s.length) count += c;
  several.sort((a, b) => a[2] - a[1] - (b[2] - b[1]));
  const [rule, from, to] = several[0] ?? ["", 0, 0];
  return {
    count,
    ambiguous: rule && `${rule}: ${s.slice(from, to).trim()}`,
    error: count ? "" : `line ${s.slice(0, far).split("\n").length} at ${JSON.stringify(s.slice(far, far + 25))}, expected ${[...wanted].slice(0, 12).join(" ")}`,
  };
}

/** A random text of the grammar. `depth` bounds the nesting. */
export function generate(g: Grammar, start: string, random: () => number, depth: number): string {
  const pick = <T>(a: T[]) => a[Math.floor(random() * a.length)];
  const cost: Record<string, number> = Object.fromEntries(Object.keys(g.rules).map((k) => [k, 99]));
  const costOf = (n: Node): number => n.kind === "rule" ? cost[n.name] : n.kind === "choice" ? Math.min(...n.parts.map(costOf)) : n.kind === "sequence" ? Math.max(0, ...n.parts.map(costOf)) : 0;
  for (let i = 0; i < 40; i++) for (const k in g.rules) cost[k] = 1 + costOf(g.rules[k]);
  const go = (n: Node, d: number): string => {
    switch (n.kind) {
      case "literal": return (n.adjacent ? "\x01" : "") + n.name;
      case "terminal": { const s = g.samples[n.name]; if (!s) throw new Error(`no sample of ${n.name}`); return (n.adjacent ? "\x01" : "") + pick(s); }
      case "rule": return go(g.rules[n.name], d - 1);
      case "sequence": return n.parts.map((x) => go(x, d)).join(" ");
      case "choice": { const fit = n.parts.filter((x) => costOf(x) <= d); return go(fit.length ? pick(fit) : n.parts.reduce((a, b) => (costOf(b) < costOf(a) ? b : a)), d); }
      case "optional": return random() < 0.4 && costOf(n.part) <= d ? go(n.part, d) : "";
      case "repeat": { const out: string[] = []; while (out.length < 3 && random() < 0.55 && costOf(n.part) <= d) out.push(go(n.part, d)); return out.join(" "); }
    }
  };
  return go({ kind: "rule", name: start }, depth).replace(/\s*\x01/g, "").replace(/ +/g, " ").trim();
}
