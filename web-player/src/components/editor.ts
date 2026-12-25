// The CodeMirror setup of the source.
import { defaultKeymap, history, historyKeymap, insertNewlineAndIndent } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, bracketMatching, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { type Diagnostic as Mark, lintGutter, lintKeymap } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { type Tag, tags } from "@lezer/highlight";
import type { Diagnostic } from "../../../engine/compiler/index.ts";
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
  { tag: TAGS.comment, color: "#7587a3" }, { tag: TAGS.string, color: "#a8d8a0" }, { tag: TAGS.keyword, color: "#c9a6ff" }, { tag: TAGS.variable, color: "#ffb58a" },
  { tag: TAGS.note, color: "#8ed1fa" }, { tag: TAGS.chord, color: "#e6c67a" }, { tag: TAGS.number, color: "#f0a8b8" }, { tag: TAGS.mark, color: "#9fb4d4" },
  { tag: TAGS.property, color: "#7fd3c4" },
]);

const JAPANESE = {
  Find: "検索", Replace: "置き換え", next: "次へ", previous: "前へ", all: "すべて選ぶ", "match case": "大文字と小文字を区別", regexp: "正規表現", "by word": "単語で", replace: "置き換え", "replace all": "すべて置き換え", close: "閉じる",
  "current match": "今の一致", "on line": "行", "replaced match on line $": "$行目を置き換えました", "replaced $ matches": "$件を置き換えました", "Go to line": "行へ移動", go: "移動", Diagnostics: "誤りと警告", "No diagnostics": "誤りはありません",
};
export const phrases = (language: string) => EditorState.phrases.of(language === "ja" ? JAPANESE : {});

/** `run` plays the song or applies the edit. It is called from within the key press. */
export function extensions({ run, changed }: { run(): void; changed(text: string): void }): Extension[] {
  return [
    Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => { run(); return true; } }])),
    keymap.of([
      { key: "Tab", run: (view) => { if (view.state.readOnly) return false; view.dispatch(view.state.replaceSelection("  "), { userEvent: "input", scrollIntoView: true }); return true; } },
      { key: "Enter", run: insertNewlineAndIndent },
      ...searchKeymap, ...historyKeymap, ...lintKeymap, ...defaultKeymap,
    ]),
    lineNumbers(), history(), drawSelection(), highlightActiveLine(), bracketMatching(), highlightSelectionMatches(), search({ top: true }), lintGutter(),
    indentUnit.of("  "), EditorState.tabSize.of(2), language, syntaxHighlighting(colors),
    EditorView.contentAttributes.of({ spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
    EditorView.updateListener.of((update) => { if (update.docChanged) changed(update.state.doc.toString()); }),
    EditorView.darkTheme.of(true),
  ];
}

/** The mistakes of the song itself, as marks in a text of this length. */
export const marksOf = (diagnostics: Diagnostic[], length: number): Mark[] => diagnostics.map(({ from, to, severity, message }) => ({ from: Math.min(from, length), to: Math.min(Math.max(from, to), length), severity, message })).sort((a, b) => a.from - b.from);
