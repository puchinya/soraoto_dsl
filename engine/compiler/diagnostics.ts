// Mistakes in a song. Compiling never throws because of what a song says.

/** Spec §62.15: `SORAOTO-<category>-<number>`. A number keeps its meaning. */
export const CODES = {
  comment: "SORAOTO-LEX-0001",
  string: "SORAOTO-LEX-0002",
  unexpected: "SORAOTO-PARSE-0001",
  unclosed: "SORAOTO-PARSE-0002",
  reserved: "SORAOTO-PARSE-0003",
  number: "SORAOTO-LIMIT-0001",
  depth: "SORAOTO-LIMIT-0002",
  items: "SORAOTO-LIMIT-0003",
  unknown: "SORAOTO-NAME-0001",
  twice: "SORAOTO-NAME-0002",
  circle: "SORAOTO-NAME-0003",
  ambiguous: "SORAOTO-NAME-0004",
  unused: "SORAOTO-NAME-0005",
  type: "SORAOTO-TYPE-0001",
  range: "SORAOTO-TYPE-0002",
  arguments: "SORAOTO-TYPE-0003",
  place: "SORAOTO-TYPE-0004",
  octave: "SORAOTO-TYPE-0005",
  chord: "SORAOTO-TYPE-0006",
  lyrics: "SORAOTO-TYPE-0007",
  long: "SORAOTO-TIME-0001",
  short: "SORAOTO-TIME-0002",
  tie: "SORAOTO-TIME-0003",
  bars: "SORAOTO-TIME-0004",
  exact: "SORAOTO-TIME-0005",
  overlap: "SORAOTO-TIME-0006",
  route: "SORAOTO-GRAPH-0001",
  unsupported: "SORAOTO-PLUGIN-0001",
  asset: "SORAOTO-ASSET-0001",
} as const;
export type Code = keyof typeof CODES;

export interface Diagnostic {
  code: string;
  severity: "error" | "warning";
  message: string;
  /** Module that has the mistake. */
  file: string;
  /** Offsets in UTF-16 units. */
  from: number;
  to: number;
  /** Of `from`, counted from 1. */
  line: number;
  column: number;
}

/** Messages per module. Nobody reads more, and a long broken text must not take long. */
const MOST = 200;

/** Collects the mistakes of one module. */
export class Report {
  readonly list: Diagnostic[] = [];
  /** What the list has already. A song says the same thing again each time a section plays. */
  readonly #known = new Set<string>();
  /** Start of each line. */
  #lines: number[] | undefined;
  readonly file: string;
  readonly source: string;
  constructor(file: string, source: string) { this.file = file; this.source = source; }

  add(code: Code, message: string, from: number, to: number, severity: Diagnostic["severity"] = "error") {
    const key = `${code} ${from} ${to}`;
    if (this.list.length >= MOST || this.#known.has(key)) return;
    this.#known.add(key);
    const lines = (this.#lines ??= [0, ...[...this.source.matchAll(/\n/g)].map((m) => m.index + 1)]);
    let low = 0, high = lines.length;
    while (high - low > 1) { const middle = (low + high) >> 1; if (lines[middle] <= from) low = middle; else high = middle; }
    this.list.push({ code: CODES[code], severity, message, file: this.file, from, to, line: low + 1, column: [...this.source.slice(lines[low], from)].length + 1 });
  }
}

/** Thrown inside the compiler to give up on a bar, a setting or a part. What contains it reports it and goes on. */
export class Mistake {
  readonly report: Report; readonly code: Code; readonly message: string; readonly at: { from: number; to: number };
  constructor(report: Report, code: Code, message: string, at: { from: number; to: number }) { this.report = report; this.code = code; this.message = message; this.at = at; }
  add() { this.report.add(this.code, this.message, this.at.from, this.at.to); }
}

/** Edits between two words, at most `limit + 1`. */
function distance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) next[k] = Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** `, did you mean x?` when a name is close. */
export function hint(name: string, names: Iterable<string>) { const near = nearest(name, names); return near === undefined ? "" : `, did you mean ${near}?`; }
/** The most similar name, or undefined when none is close. */
export function nearest(name: string, names: Iterable<string>): string | undefined {
  const plain = (s: string) => s.toLowerCase().replaceAll("_", "");
  let best: string | undefined, least = Math.floor(Math.min(name.length, 9) / 3) + 1;
  for (const other of names) {
    const d = distance(plain(name), plain(other), least);
    if (d < least) [best, least] = [other, d];
  }
  return best;
}
