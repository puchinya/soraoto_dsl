// The licenses that every plugin carries (spec §24.3).

/** A license of the plugin itself, or of something that is in it. `text` has all of it, or `file` names it in the archive. */
export interface License { name?: string | null; version?: string | null; copyright?: string | null; license: string; url?: string | null; note?: string | null; text?: string | null; file?: string | null }
const MOST_TEXT = 4096, MOST_FILE = 1 << 20, FILE = /^docs\/licenses\/[^\\:\p{Cc}]+$/u;

/** Whether it has the form of an SPDX expression. Names are not looked up. */
export function isExpression(text: string) {
  let depth = 0, name = true, exception = false;
  for (const word of text.replace(/[()]/g, " $& ").split(/\s+/).filter(Boolean)) {
    if (word === "(" && name && !exception) depth++;
    else if (word === ")" && !name && depth) depth--;
    else if ((word === "AND" || word === "OR") && !name) [name, exception] = [true, false];
    else if (word === "WITH" && !name && !exception) [name, exception] = [true, true];
    else if (name && !["(", ")", "AND", "OR", "WITH"].includes(word) && (exception ? /^[\w.:-]+$/ : /^[\w.:-]+\+?$/).test(word) && !word.includes("_")) name = false;
    else return false;
  }
  return !name && !depth;
}

/** Refuses a plugin that does not say under which licenses it is. `sizes` has the bytes of the files in its archive. */
export function checkLicenses(d: { name?: unknown; license?: unknown; third_party?: unknown }, sizes: ReadonlyMap<string, number>) {
  const wrong = (what: string): never => { throw new TypeError(`${typeof d.name === "string" ? d.name : "the plugin"} cannot be used: ${what}`); };
  if (!d.license) wrong("it has no license");
  if (!Array.isArray(d.third_party)) wrong("it does not say what of others is in it");
  for (const [i, l] of ([d.license, ...d.third_party as unknown[]] as License[]).entries()) {
    const where = i ? `the license of ${typeof l?.name === "string" && l.name.trim() ? l.name : wrong(`part ${i} of others has no name`)}` : "its license";
    if (typeof l !== "object" || Object.entries(l).some(([k, v]) => ["name", "version", "copyright", "license", "url", "note", "text", "file"].includes(k) && v !== null && typeof v !== "string")) wrong(`${where} is broken`);
    if (!l.license || !isExpression(l.license)) wrong(`${where} is not an SPDX expression`);
    if (l.url && !(/^https:/i.test(l.url) && URL.canParse(l.url))) wrong(`${where} has an address without https`);
    if (!l.text?.trim() === !l.file) wrong(`${where} has ${l.file ? "two texts" : "no text"}`);
    if (l.text && new TextEncoder().encode(l.text).length > MOST_TEXT) wrong(`${where} is too long for the descriptor`);
    if (!l.file) continue;
    const size = FILE.test(l.file) ? sizes.get(l.file) : undefined;
    if (!size) wrong(`${where} is not in its archive`); else if (size > MOST_FILE) wrong(`${where} is too large`);
  }
}
