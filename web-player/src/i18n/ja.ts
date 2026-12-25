export const ja = {
  mode: { idle: "停止中", loading: "読み込み中", compiling: "コンパイル中", starting: "準備中", playing: "再生中", stopping: "停止処理中", rendering: "音声を書き出し中", exporting: "MIDIを書き出し中", tail: "残響" },
  doing: {
    loading: "曲を読み込んでいます…", compiling: "コンパイルしています…", compilingToPlay: "再生の前にコンパイルしています…", compilingToRender: "書き出しの前にコンパイルしています…",
    preparing: "再生を準備しています…", stopping: "停止しています…", midi: "MIDIを作っています…", garageBand: "GarageBand用のMIDIを作っています…", rendering: "{detail}を書き出しています · {percent}%",
  },
  status: {
    ready: "準備完了", loadingSongs: "曲の一覧を読み込んでいます…", loadedSongs: "{count}曲 · {categories}分類", songsFailed: "曲の一覧を読み込めません: {message}",
    loading: "{title}を読み込んでいます…", loaded: "{title} · 再生できます", loadFailed: "曲を読み込めません: {message}",
    edited: "編集しました · コンパイルか再生で反映します", compiling: "コンパイルしています…", compileFailed: "コンパイルに失敗しました: {message}",
    mistakes: "誤り{errors}件、警告{warnings}件", compiled: "音符{events} · トラック{tracks} · セクション{sections}", compiledWarnings: "音符{events} · トラック{tracks} · セクション{sections} · 警告{warnings}件",
    preparing: "再生を準備しています…", blocked: "音を出せません: {message}", playFailed: "再生に失敗しました: {message}", playing: "再生中 · {title}", pluginFailed: "{plugin}が故障しました", engineStopped: "{plugin}のためにエンジンが止まりました",
    finished: "再生が終わりました", stopped: "停止しました", seekFailed: "移動に失敗しました: {message}",
    keepsLast: "誤り{errors}件 · 前の内容を鳴らし続けます", restPlays: "誤り{errors}件 · 残りを鳴らし続けます", applied: "再生中 · {title} · 編集を反映しました", notApplied: "編集を反映できません · 前の内容を鳴らし続けます",
    exported: "{name}を書き出しました", exportFailed: "書き出しに失敗しました: {message}", rendering: "{rate} Hz / {detail}を書き出しています…", rendered: "{name}を書き出しました · {size} MB", renderFailed: "書き出しに失敗しました: {message}",
  },
  song: { controls: "曲の操作", label: "曲", waiting: "読み込み中…", failed: "読み込めません", load: "読み込む", compile: "コンパイル", other: "その他" },
  transport: { play: "再生", stop: "停止" },
  view: { label: "画面の切り替え", mixer: "ミキサー", source: "ソース", tools: "道具" },
  tools: { refresh: "一覧を更新", midi: "MIDIを書き出す", garageBand: "GarageBand用MIDI", wav: "WAVを書き出す", opus: "Opusを書き出す", opusHint: "小さい非可逆のファイル。使用料のいらない形式", log: "動作の記録", language: "Language" },
  log: { clear: "消す", copy: "コピー" },
  source: { title: "soraotoDSLのソース", hint: "編集できます" },
  mixer: { title: "タイムラインとミキサー", hint: "全体", timeline: "タイムライン", chords: "コード", section: "セクション · {bars}小節", noSound: "音源なし", events: "音符{count}", effects: "エフェクト{count}", noEffects: "エフェクトなし", ducks: "ダッキング{count}", track: "トラック", out: "出力", mute: "{track}をミュート", solo: "{track}をソロ", instrument: "音源", group: "グループ", bus: "バス", master: "マスター" },
  problems: { none: "誤りはありません", error: "誤り", warning: "警告", cannotPlay: "このページでは再生できません: {reason}" },
};

export type Messages = typeof ja;
/** The place of a text, such as `status.ready`. */
export type MessageKey = { [Part in keyof Messages]: `${Part}.${keyof Messages[Part] & string}` }[keyof Messages];
