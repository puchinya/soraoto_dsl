// The manual as the build gives it, and the search in it. The app and the public pages share this.

export interface ManualSection { id: string; title: string; text: string }
export interface ManualPage {
  id: string; title: string; lead: string;
  /** Without the title. */
  html: string;
  /** Other words that people look for. */
  words: string[];
  sections: ManualSection[];
}
export interface Manual {
  parts: { id: string; title: string; pages: string[]; /** The chapters by the page that each begins with. */ chapters: Record<string, string> }[];
  /** The pages that make one song, in order. */
  series: string[];
  pages: Record<string, ManualPage>;
  /** Whole songs by their name. */
  examples: Record<string, string>;
}
/** As a file: the texts to search are those of `html`, so they are made when it is read. */
export type PackedManual = Omit<Manual, "pages"> & { pages: Record<string, Omit<ManualPage, "sections">> };
export const unpacked = (packed: PackedManual): Manual => ({ ...packed, pages: Object.fromEntries(Object.entries(packed.pages).map(([id, page]) => [id, { ...page, sections: sectionsOf(page.html) }])) });

/** What a reader sees of a piece of HTML that the manual made. */
export const textOf = (html: string) => html.replace(/<(pre|figcaption|svg)\b[^>]*>[\s\S]*?<\/\1>/g, " ").replace(/<p>|<br>|<\/(?:p|li|td|th|h\d)>/g, " ").replace(/<[^>]+>/g, "").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
/** The text before the first heading, and that of each heading. */
export const sectionsOf = (html: string): ManualSection[] => html.split(/(?=<h[23] id=")/).map((piece) => {
  const head = /^<h[23] id="([^"]+)">([\s\S]*?)<\/h[23]>/.exec(piece);
  return { id: head?.[1] ?? "", title: head ? textOf(head[2]) : "", text: textOf(head ? piece.slice(head[0].length) : piece) };
});

export interface Found { page: string; title: string; section?: string; heading?: string; /** Some text around the first word. The pieces that were looked for are marked. */ text: { text: string; hit: boolean }[] }

/** Wide, narrow, large and small letters, hiragana and katakana are the same. */
export const folded = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const TITLE = 8, WORD = 6, HEADING = 3, TEXT = 1, AROUND = 36;

/** The page before and after one, inside its part. */
export function besides({ parts }: Pick<Manual, "parts">, page: string) {
  const all = parts.find((p) => p.pages.includes(page))?.pages ?? [], at = all.indexOf(page);
  return { before: all[at - 1] as string | undefined, after: at < 0 ? undefined : all[at + 1] as string | undefined };
}

/** The pages that have every word, the best first. */
export function search(manual: Manual, query: string): Found[] {
  const words = [...new Set(folded(query).split(/\s+/).filter(Boolean))];
  if (!words.length) return [];
  const found: { score: number; at: number; found: Found }[] = [];
  let at = 0;
  for (const id of manual.parts.flatMap((p) => p.pages)) {
    const page = manual.pages[id], title = folded(page.title), others = page.words.map(folded), sections = page.sections.map((s) => ({ ...s, inTitle: folded(s.title), inText: folded(s.text) }));
    const scores = words.map((w) => Math.max(title.includes(w) ? TITLE : 0, others.some((o) => o.includes(w)) ? WORD : 0, ...sections.map((s) => Math.max(s.inTitle.includes(w) ? HEADING : 0, s.inText.includes(w) ? TEXT : 0))));
    at++;
    if (scores.includes(0)) continue;
    const fits = (s: (typeof sections)[number]) => words.reduce((n, w) => n + (s.inTitle.includes(w) ? HEADING : 0) + (s.inText.includes(w) ? TEXT : 0), 0);
    const best = sections.reduce((a, b) => (fits(b) > fits(a) ? b : a)), inside = best.id && fits(best) > 0;
    found.push({ score: scores.reduce((a, b) => a + b, 0), at, found: { page: id, title: page.title, ...(inside && { section: best.id, heading: best.title }), text: around(best.text, words) } });
  }
  return found.sort((a, b) => b.score - a.score || a.at - b.at).map((f) => f.found);
}

function around(text: string, words: string[]): Found["text"] {
  const low = folded(text);
  // A sign that became two moves the places of the rest.
  const first = low.length === text.length ? Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0)) : Infinity;
  const from = first === Infinity ? 0 : Math.max(0, first - AROUND / 2), to = Math.min(text.length, (first === Infinity ? 0 : first) + AROUND * 2), out: Found["text"] = [];
  if (from) out.push({ text: "…", hit: false });
  for (let i = from; i < to;) {
    const hits = first === Infinity ? [] : words.map((w) => ({ w, i: low.indexOf(w, i) })).filter((h) => h.i >= 0 && h.i + h.w.length <= to).sort((a, b) => a.i - b.i || b.w.length - a.w.length);
    const next = hits[0];
    if (!next) { out.push({ text: text.slice(i, to), hit: false }); break; }
    if (next.i > i) out.push({ text: text.slice(i, next.i), hit: false });
    out.push({ text: text.slice(next.i, next.i + next.w.length), hit: true });
    i = next.i + next.w.length;
  }
  if (to < text.length) out.push({ text: "…", hit: false });
  return out;
}

/** The name of the example that an address asks for: `#example=first-beat`. */
export const exampleIn = (hash: string) => /^#example=([a-z0-9-]{1,40})$/.exec(hash)?.[1];
