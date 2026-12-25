// The text of one open file with its history. Typing and every other way to edit change the same state, so there is one undo.
import { history, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { Compartment, EditorState, type Extension, StateEffect, StateField, type Transaction, type TransactionSpec } from "@codemirror/state";
import type { Span } from "../../../engine/compiler/ast.ts";
import { type Change, sorted } from "../edit/text.ts";

const select = StateEffect.define<readonly Span[]>();
/** What is chosen, as places of the text. They move with every change. */
export const chosenIn = StateField.define<readonly Span[]>({
  create: () => [],
  update(list, tr) {
    for (const e of tr.effects) if (e.is(select)) return e.value;
    if (!tr.docChanged || !list.length) return list;
    return list.map(({ from, to }) => ({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) })).filter((s) => s.to > s.from);
  },
});
export type Listener = (transactions: readonly Transaction[]) => void;

export class Document {
  #screen = new Compartment();
  #state: EditorState;
  #text: string | undefined;
  #listeners = new Set<Listener>();
  constructor(text: string) { this.#state = EditorState.create({ doc: text, extensions: [history(), chosenIn, this.#screen.of([])] }); }

  get state() { return this.#state; }
  get text() { return (this.#text ??= this.#state.doc.toString()); }
  get chosen() { return this.#state.field(chosenIn); }
  get canUndo() { return undoDepth(this.#state) > 0; }
  get canRedo() { return redoDepth(this.#state) > 0; }
  listen(listener: Listener) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

  /** Takes over what an editor on the screen did. */
  apply(transactions: readonly Transaction[]) {
    if (!transactions.length) return;
    this.#state = transactions.at(-1)!.state;
    if (transactions.some((t) => t.docChanged)) this.#text = undefined;
    this.#listeners.forEach((f) => f(transactions));
  }
  dispatch(...specs: TransactionSpec[]) { this.apply([this.#state.update(...specs)]); }
  /** What an editor on the screen needs of the state. The history goes on with and without one. */
  screen(extensions: Extension) { this.dispatch({ effects: this.#screen.reconfigure(extensions) }); }

  /** One step of the history, apart from the typing before and after it. */
  change(changes: readonly Change[], chosen?: readonly Span[]) {
    this.dispatch({ changes: sorted(changes).map(({ from, to, text }) => ({ from, to, insert: text })), annotations: isolateHistory.of("full"), userEvent: "edit", ...(chosen && { effects: select.of(chosen) }) });
  }
  choose(spans: readonly Span[]) { if (spans.length || this.chosen.length) this.dispatch({ effects: select.of(spans) }); }
  /** Puts another text in place of this one, as one step. */
  replace(text: string) {
    const was = this.text;
    let from = 0, to = was.length, end = text.length;
    while (from < to && from < end && was[from] === text[from]) from++;
    while (to > from && end > from && was[to - 1] === text[end - 1]) { to--; end--; }
    if (from < to || from < end) this.change([{ from, to, text: text.slice(from, end) }]);
  }
  undo() { return undo({ state: this.#state, dispatch: (t) => this.apply([t]) }); }
  redo() { return redo({ state: this.#state, dispatch: (t) => this.apply([t]) }); }
}
