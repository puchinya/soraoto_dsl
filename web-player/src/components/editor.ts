// The CodeMirror setup of the source.
import { autocompletion } from "@codemirror/autocomplete";
import { defaultKeymap, insertNewlineAndIndent } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic as Mark, lintGutter, lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { Decoration, EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { type Tag, tags } from "@lezer/highlight";
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import { type Known, pluginIds } from "../core/complete.ts";
import { chosenIn } from "../core/document.ts";
import { type Depth, type Kind, pieceAt } from "../core/highlight.ts";

const TAGS: Record<Kind, Tag> = {
  comment: tags.comment, string: tags.string, keyword: tags.keyword, variable: tags.special(tags.variableName), note: tags.atom, chord: tags.typeName, number: tags.number, mark: tags.operator, property: tags.propertyName, name: tags.variableName,
};
const language = StreamLanguage.define<Depth>({
  name: "soraoto",
  startState: () => ({ depth: 0 }),
  copyState: ({ depth }) => ({ depth }),
  token(stream, state) {
    if (!state.depth && stream.eatSpace()) return null;
    const { end, kind } = pieceAt(stream.string, stream.pos, state);
    stream.pos = end;
    return kind;
  },
  tokenTable: TAGS,
  languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } },
});
const colors = HighlightStyle.define([
  { tag: TAGS.comment, color: "var(--s-comment)" }, { tag: TAGS.string, color: "var(--s-string)" }, { tag: TAGS.keyword, color: "var(--s-keyword)" }, { tag: TAGS.variable, color: "var(--s-variable)" },
  { tag: TAGS.note, color: "var(--s-note)" }, { tag: TAGS.chord, color: "var(--s-chord)" }, { tag: TAGS.number, color: "var(--s-number)" }, { tag: TAGS.mark, color: "var(--s-mark)" },
  { tag: TAGS.property, color: "var(--s-property)" },
]);

const JAPANESE = {
  Find: "検索", Replace: "置き換え", next: "次へ", previous: "前へ", all: "すべて選ぶ", "match case": "大文字と小文字を区別", regexp: "正規表現", "by word": "単語で", replace: "置き換え", "replace all": "すべて置き換え", close: "閉じる",
  "current match": "今の一致", "on line": "行", "replaced match on line $": "$行目を置き換えました", "replaced $ matches": "$件を置き換えました", Completions: "候補", "Go to line": "行へ移動", go: "移動", Diagnostics: "誤りと警告", "No diagnostics": "誤りはありません",
};
export const phrases = (language: string) => EditorState.phrases.of(language === "ja" ? JAPANESE : {});

const mark = Decoration.mark({ class: "cm-chosen" });
/** What is chosen on the screen, in the text. */
const chosenMarks = EditorView.decorations.compute(["doc", chosenIn], (state) => Decoration.set(state.field(chosenIn).filter((s) => s.to > s.from && s.to <= state.doc.length).map((s) => mark.range(s.from, s.to)), true));

export interface Commands { play(): void; undo(): void; redo(): void; /** The plugins that a song may import. */ plugins(): readonly Known[] }
/** What the editor adds to a document. The document has the history itself. */
export function extensions({ play, undo, redo, plugins }: Commands): Extension[] {
  const key = (keys: string, run: () => void, preventDefault = true) => ({ key: keys, preventDefault, run: () => { run(); return true; } });
  return [
    Prec.highest(keymap.of([key("Mod-Enter", play), key("Mod-z", undo), key("Mod-Shift-z", redo), key("Mod-y", redo)])),
    keymap.of([
      { key: "Tab", run: (view) => { if (view.state.readOnly) return false; view.dispatch(view.state.replaceSelection("  "), { userEvent: "input", scrollIntoView: true }); return true; } },
      { key: "Enter", run: insertNewlineAndIndent },
      ...searchKeymap, ...lintKeymap, ...defaultKeymap,
    ]),
    lineNumbers(), drawSelection(), highlightActiveLine(), bracketMatching(), highlightSelectionMatches(), search({ top: true }), lintGutter(), chosenMarks, autocompletion({ override: [pluginIds(plugins)], icons: false }),
    indentUnit.of("  "), EditorState.tabSize.of(2), language, syntaxHighlighting(colors),
    EditorView.contentAttributes.of({ spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
    EditorView.darkTheme.of(true),
  ];
}

/** Mistakes as marks in a text of this length. */
export const marksOf = (diagnostics: Diagnostic[], length: number, say: (message: string) => string): Mark[] => diagnostics.map(({ from, to, severity, message }) => ({ from: Math.min(from, length), to: Math.min(Math.max(from, to), length), severity, message: say(message) })).sort((a, b) => a.from - b.from);
