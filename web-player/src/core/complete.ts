// What the editor offers while somebody writes.
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";

export interface Known { id: string; name: string }
/** The IDs of plugins after `import plugin Name from `. */
export const pluginIds = (known: () => readonly Known[]) => (at: CompletionContext): CompletionResult | null => {
  const typed = at.matchBefore(/^\s*import\s+plugin\s+[^\s"]+\s+from\s+[\w.-]*/);
  if (!typed) return null;
  const word = /[\w.-]*$/.exec(typed.text)![0];
  return { from: at.pos - word.length, options: known().map(({ id, name }) => ({ label: id, detail: name })), validFor: /^[\w.-]*$/ };
};
