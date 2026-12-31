// The guide of a plugin as a tree. Anyone may have written it: there is no HTML in the tree, and what is not known stays text.

export type Part = string | { tag: "strong" | "code" | "a" | "li" | "ul" | "ol" | "p" | "h3" | "h4" | "pre" | "table" | "tr" | "th" | "td"; /** Of a link. Only https. */ href?: string; /** The number that a list begins with. */ start?: number; parts: Part[] };

const INLINE = /`([^`]+)`|\*\*([^*]+)\*\*|!?\[([^[\]]+)\]\(([^()\s]{1,2000})\)|(https:\/\/[^\s<>()、。]*[^\s<>()、。.,:;!?])/g;
const ITEM = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(\S.*)$/, HEADING = /^(#{1,6})\s+(\S.*)$/, UNDER = /^\|[\s:|-]*-[\s:|-]*$/;

function inline(text: string): Part[] {
  const out: Part[] = [];
  let from = 0;
  for (const m of text.matchAll(INLINE)) {
    const [all, code, strong, shown, address, bare] = m;
    if (m.index > from) out.push(text.slice(from, m.index));
    from = m.index + all.length;
    if (code) out.push({ tag: "code", parts: [code] });
    else if (strong) out.push({ tag: "strong", parts: inline(strong) });
    else if (bare) out.push({ tag: "a", href: bare, parts: [bare] });
    else out.push(/^https:\/\//i.test(address) ? { tag: "a", href: address, parts: [shown] } : all);
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** The cells of a row. In code, `|` is no border. */
function cells(row: string): Part[][] {
  const got = [""];
  for (const piece of row.trim().replace(/^\|/, "").replace(/\|$/, "").match(/`[^`]*`|[^`|]+|[`|]/g) ?? []) { if (piece === "|") got.push(""); else got[got.length - 1] += piece; }
  return got.map((c) => inline(c.trim()));
}

export function guideOf(source: string): Part[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n"), out: Part[] = [];
  let at = 0;
  const table = () => lines[at].startsWith("|") && UNDER.test(lines[at + 1] ?? "");
  function list(depth: number): Part {
    const first = ITEM.exec(lines[at])!, ordered = first[2] !== undefined, items: { tag: "li"; parts: Part[] }[] = [];
    while (at < lines.length) {
      const m = ITEM.exec(lines[at]), last = items.at(-1);
      if (!m) {
        // An empty line between two items does not end the list.
        if (!lines[at].trim() && (ITEM.exec(lines[at + 1] ?? "")?.[1].length ?? -1) >= depth) { at++; continue; }
        if (!last || !/^\s+\S/.test(lines[at])) break;
        last.parts.push("\n", ...inline(lines[at++].trim())); continue;
      }
      const deep = m[1].length;
      if (last && deep > depth) { last.parts.push(list(deep)); continue; }
      if (deep < depth || (m[2] !== undefined) !== ordered) break;
      items.push({ tag: "li", parts: inline(m[3]) }); at++;
    }
    return { tag: ordered ? "ol" : "ul", ...(ordered && first[2] !== "1" && { start: Number(first[2]) }), parts: items };
  }
  while (at < lines.length) {
    const line = lines[at], heading = HEADING.exec(line), item = ITEM.exec(line);
    if (!line.trim()) at++;
    else if (heading) {
      at++;
      // The first title is the name of the plugin, which stands above the guide already.
      if (heading[1].length > 1 || out.length) out.push({ tag: heading[1].length < 3 ? "h3" : "h4", parts: inline(heading[2]) });
    } else if (line.startsWith("```")) {
      const from = ++at;
      while (at < lines.length && !/^```\s*$/.test(lines[at])) at++;
      out.push({ tag: "pre", parts: [lines.slice(from, at++).join("\n")] });
    } else if (item && item[1].length < 4) out.push(list(item[1].length));
    else if (/^ {4}/.test(line)) {
      const from = at;
      while (at < lines.length && (/^ {4}/.test(lines[at]) || !lines[at].trim())) at++;
      out.push({ tag: "pre", parts: [lines.slice(from, at).map((l) => l.slice(4)).join("\n").trimEnd()] });
    } else if (table()) {
      const head = cells(line), rows: Part[][][] = [];
      for (at += 2; lines[at]?.startsWith("|"); at++) rows.push(cells(lines[at]));
      out.push({ tag: "table", parts: [{ tag: "tr", parts: head.map((parts) => ({ tag: "th" as const, parts })) }, ...rows.map((row) => ({ tag: "tr" as const, parts: Array.from({ length: Math.max(row.length, head.length) }, (_, i) => ({ tag: "td" as const, parts: row[i] ?? [] })) }))] });
    } else {
      const from = at++;
      while (at < lines.length && lines[at].trim() && !HEADING.test(lines[at]) && !lines[at].startsWith("```") && !ITEM.test(lines[at]) && !table()) at++;
      out.push({ tag: "p", parts: inline(lines.slice(from, at).join("\n")) });
    }
  }
  return out;
}
