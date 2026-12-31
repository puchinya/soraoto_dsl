// The keys that the settings and the manual list. `shortcuts.ts` makes them work.
/** The groups of the page that shows them. */
export const KEYS: { group: string; keys: [keys: string, what: string][] }[] = [
  { group: "play", keys: [["Space", "toggle"], ["Esc", "stop"], ["Home", "first"], ["[ ]", "sections"], ["R", "record"], ["L", "loop"], ["K", "click"], ["Shift+↔", "range"]] },
  { group: "notes", keys: [["Enter", "put"], ["Drag", "frame"], ["↑ ↓ ← →", "move"], ["Shift+↑ ↓", "octave"], ["Alt+Drag", "copyDrag"], ["Delete", "erase"], ["Mod+A", "all"], ["Mod+D", "twice"]] },
  { group: "audio", keys: [["Shift+Space", "hearAudio"], ["↑ ↓", "chooseAudio"], ["← →", "moveAudio"], ["Shift+← →", "endAudio"], ["Drag", "dragAudio"], ["Mod+Drag", "freeAudio"], ["Alt+Drag", "copyDrag"], ["Ctrl+T", "trimAudio"], ["Ctrl+M", "muteAudio"], ["Enter", "openAudio"], ["Delete", "dropAudio"]] },
  { group: "timeline", keys: [["↑ ↓ ← →", "walkSong"], ["Alt+← →", "moveSong"], ["Drag", "moveSong"], ["Mod+Drag", "freeAudio"]] },
  { group: "takes", keys: [["Shift+Space", "hearAudio"], ["← →", "choosePart"], ["↑ ↓", "otherTake"], ["Shift+← →", "startPart"], ["Drag", "dragTake"], ["Mod+Drag", "freeAudio"], ["Delete", "silencePart"]] },
  { group: "warp", keys: [["Click", "putPin"], ["Click", "putPins"], ["Drag", "dragPin"], ["Mod+Drag", "freeAudio"], ["Alt+Drag", "slidePin"], ["← →", "choosePin"], ["Enter", "addPin"], ["Alt+← →", "movePin"], ["Double-click", "erasePin"], ["Delete", "erasePin"]] },
  { group: "transients", keys: [["Shift+Space", "hearAudio"], ["← →", "chooseMark"], ["Alt+← →", "moveMark"], ["Drag", "dragMark"], ["Double-click", "putMark"], ["Delete", "eraseMark"], ["Enter", "splitMarks"]] },
  { group: "automation", keys: [["← →", "choosePoint"], ["↑ ↓", "pointValue"], ["Shift+← →", "pointTime"], ["Enter", "addPoint"], ["Delete", "erasePoint"], ["Double-click", "erasePoint"]] },
  { group: "phonemes", keys: [["← →", "choosePhoneme"], ["Shift+← →", "phonemeTime"], ["Delete", "phonemeBack"], ["Double-click", "phonemeBack"]] },
  { group: "singing", keys: [["1 – 5", "tools"], ["Enter", "word"], ["Double-click", "word"], ["Tab", "nextWord"], ["Shift+Tab", "lastWord"], ["Shift+Z", "wordsLater"], ["Shift+A", "wordsEarlier"]] },
  { group: "edit", keys: [["Mod+Z", "undo"], ["Shift+Mod+Z", "redo"], ["Mod+C", "copy"], ["Mod+X", "cut"], ["Mod+V", "paste"], ["Shift+Click", "clips"], ["Mod+Enter", "apply"]] },
  { group: "screen", keys: [["Mod+S", "keep"], ["Shift+Mod+S", "save"], ["Mod+B", "explorer"], ["Mod+,", "settings"], ["?", "keys"], ["Shift+Drag", "fine"], ["Double-click", "number"]] },
];

/** `Mod+Z` as one kind of computer writes it. */
export const keysOn = (keys: string, apple: boolean) => keys.replace("Ctrl", apple ? "⌃" : "Ctrl").replace("Mod", apple ? "⌘" : "Ctrl").replace("Alt", apple ? "⌥" : "Alt");
/** As a list shows it, with the words of the language for what has no sign of its own. */
export const keysIn = (keys: string, words: { space: string; press: string; drag: string; double: string }) => keys.split("+").map((k) => ({ Space: words.space, Drag: words.drag, Click: words.press, "Double-click": words.double })[k] ?? k).join(" + ");
