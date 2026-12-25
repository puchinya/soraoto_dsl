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
} as const;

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
  /** Start of each line. */
  #lines: number[] | undefined;
  readonly file: string;
  readonly source: string;
  constructor(file: string, source: string) { this.file = file; this.source = source; }

  add(code: keyof typeof CODES, message: string, from: number, to: number, severity: Diagnostic["severity"] = "error") {
    if (this.list.length >= MOST) return;
    const lines = (this.#lines ??= [0, ...[...this.source.matchAll(/\n/g)].map((m) => m.index + 1)]);
    let low = 0, high = lines.length;
    while (high - low > 1) { const middle = (low + high) >> 1; if (lines[middle] <= from) low = middle; else high = middle; }
    this.list.push({ code: CODES[code], severity, message, file: this.file, from, to, line: low + 1, column: [...this.source.slice(lines[low], from)].length + 1 });
  }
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
