// Turns a TypeScript module into JavaScript for browsers. Node runs the same files as they are.
// Only this file uses `stripTypeScriptTypes`, which Node still calls experimental. CI fixes the version of Node.
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

/** The module as JavaScript. Types become spaces, so lines and columns stay. Local names end in `.js` instead of `.ts`. */
export async function browserModule(file: string | URL) {
  return stripTypeScriptTypes(await readFile(file, "utf8")).replace(/(["']\.{1,2}\/[\w./-]+)\.ts(["'])/g, "$1.js$2");
}
