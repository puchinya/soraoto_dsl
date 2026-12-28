// Turns the texts of the pages in `legal/` and `manual/` into HTML. What it does not know is an error, so that no text goes out half converted.

export const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** What only some texts may use. A text that uses another one is refused. */
export interface Parts {
  /** The attributes of a link, from its address. */
  link?(address: string): string;
  /** `**…**`: words that the screen shows. */
  label?(words: string): string;
  /** `[[Mod+Z]]` */
  keys?(keys: string): string;
  /** `:icon-export:` */
  icon?(name: string): string;
  /** `![what it shows](address)` on a line of its own. */
  figure?(shows: string, address: string): string;
  /** Text between lines of three backticks, and what stands after the first. */
  code?(text: string, about: string): string;
  /** `::name` on a line of its own. */
  /** `rows` are those of a table right below it. */
  block?(name: string, rows: string[][]): string;
  /** `> [!TIP]` and `> [!CAUTION]` */
  note?(kind: "tip" | "caution", html: string): string;
}
export interface Heading { level: number; id?: string; text: string }

const INLINE = /`([^`]+)`|\[\[([^\]]+)\]\]|:icon-(\w+):|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
/** Signs that would mean something, and that nothing took. */
const LEFT = /`|\*\*|\[\[|\]\(|!\[|:icon-|<\/?[a-z!]/i;

export function markdown(source: string, parts: Parts = {}): { html: string; headings: Heading[] } {
  const lines = source.trim().split("\n"), out: string[] = [], headings: Heading[] = [];
  let at = 0;
  const wrong = (why: string): never => { throw new Error(`Line ${at + 1}: ${why}: ${lines[at]}`); };
  const use = <Name extends keyof Parts>(name: Name): NonNullable<Parts[Name]> => parts[name] ?? wrong(`no ${name} here`);
  const plain = (text: string) => (LEFT.test(text) ? wrong("unknown signs") : escape(text));
  function inline(text: string) {
    let html = "", from = 0;
    for (const m of text.matchAll(INLINE)) {
      html += plain(text.slice(from, m.index));
      from = m.index + m[0].length;
      const [, code, keys, icon, label, shown, address] = m;
      if (code) html += `<code>${escape(code)}</code>`;
      else if (keys) html += use("keys")(keys);
      else if (icon) html += use("icon")(icon);
      else if (label) html += use("label")(label);
      else if (text[m.index - 1] === "!") wrong("a figure needs a line of its own");
      else html += `<a ${parts.link?.(address) ?? `href="${escape(address)}"`}>${shown.split(/`([^`]+)`/).map((t, i) => (i % 2 ? `<code>${escape(t)}</code>` : plain(t))).join("")}</a>`;
    }
    return html + plain(text.slice(from));
  }
  /** The lines from here on that fit, without what `match` takes away. */
  const run = (match: RegExp) => { const got: string[] = []; while (at < lines.length && match.test(lines[at])) got.push(lines[at++].replace(match, "")); return got; };
  /** The cells of a row. In code, `|` is no border. */
  const cells = (row: string) => (row.trim().slice(1, -1).match(/(?:`[^`]*`|[^|`])*(?:\||$)/g) ?? []).slice(0, -1).map((c) => inline(c.replace(/\|$/, "").trim()));
  const paragraph = (text: string[]) => text.map(inline).join("\n").replaceAll("  \n", "<br>\n");

  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) { at++; continue; }
    const heading = /^(#{1,3}) (.+?)(?: \{#([a-z][a-z0-9-]*)\})?$/.exec(line);
    if (heading) {
      const [, { length: level }, text, id] = heading;
      out.push(`<h${level}${id ? ` id="${id}"` : ""}>${inline(text)}</h${level}>`); headings.push({ level, id, text }); at++;
    } else if (line.startsWith("```")) {
      const from = at, end = lines.indexOf("```", at + 1);
      if (end < 0) wrong("the code never ends");
      out.push(use("code")(lines.slice(from + 1, end).join("\n"), line.slice(3).trim())); at = end + 1;
    } else if (line.startsWith("![")) {
      const [, shows, address] = /^!\[([^\]]+)\]\(([^)\s]+)\)$/.exec(line) ?? wrong("a figure needs what it shows, and a line of its own");
      out.push(use("figure")(shows, address)); at++;
    } else if (line.startsWith("::")) {
      const from = at++, rows: string[][] = [];
      while (lines[at]?.startsWith("|")) rows.push(cells(lines[at++]));
      out.push(use("block")(lines[from].slice(2), rows));
    }
    else if (line.startsWith(">")) {
      const [, kind] = /^> \[!(TIP|CAUTION)\]$/.exec(line) ?? wrong("unknown note");
      at++; out.push(use("note")(kind.toLowerCase() as "tip" | "caution", paragraph(run(/^> /))));
    } else if (line.startsWith("|")) {
      const head = cells(line);
      at++; if (!/^\|(?:-+\|)+$/.test(lines[at] ?? "")) wrong("a table needs a line under its head");
      at++;
      const rows: string[] = [];
      for (; lines[at]?.startsWith("|"); at++) { const row = cells(lines[at]); if (row.length !== head.length) wrong(`the row has ${row.length} cells, not ${head.length}`); rows.push(`<tr>${row.map((c, i) => (i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`)).join("")}</tr>`); }
      out.push(`<div class="table"><table><thead><tr>${head.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`);
    } else if (line.startsWith("- ")) { out.push(`<ul>${run(/^- /).map((t) => `<li>${inline(t)}</li>`).join("")}</ul>`); }
    else if (/^\d+\. /.test(line)) {
      const items: string[] = [];
      while (/^\d+\. /.test(lines[at] ?? "")) {
        if (Number.parseInt(lines[at]) !== items.length + 1) wrong(`this is step ${items.length + 1}`);
        const first = inline(lines[at++].replace(/^\d+\. /, "")), more = run(/^ {3}(?=\S)/).map((t) => `<p>${inline(t)}</p>`).join("");
        items.push(`<li>${more ? `<p>${first}</p>${more}` : first}</li>`);
      }
      out.push(`<ol>${items.join("")}</ol>`);
    } else {
      const from = at;
      while (at < lines.length && lines[at].trim() && (at === from || !/^(?:#|```|!\[|::|>|\||- |\d+\. )/.test(lines[at]))) at++;
      const text = lines.slice(from, at);
      if (/^(?:#|\s|[*+] )/.test(text[0])) { at = from; wrong("unknown signs"); }
      out.push(`<p>${paragraph(text)}</p>`);
    }
  }
  return { html: out.join("\n"), headings };
}
