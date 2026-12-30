# DiffSinger

OpenUtau DiffSinger v2形式の日本語音源を使い、ブラウザのWebGPUで歌わせる歌声合成プラグインです。歌声モデルとボコーダは同梱していません。

## 動作環境 {#requirements}

WebGPUに対応したブラウザが必要です。WebGPUを使用できない環境ではエラーになり、CPUでの合成には切り替わりません。

## プラグインを入れる {#install}

1. 左の一覧の下で、:icon-plugins: **プラグイン**を押します。
2. **追加できるプラグイン**で、DiffSingerの**ダウンロード**を押します。
3. 終わると**ユーザー**に入ります。

## 音源とボコーダを追加する {#voicebanks}

**ユーザー**の中のDiffSingerを開いて**ファイルを追加**を押すか、トラックに置いたDiffSingerの画面からファイルを追加します。

| 枠 | 入れるファイル | 必須 |
|---|---|---|
| `voicebanks` | OpenUtau DiffSinger v2形式の日本語音源（`.zip`または`.ouvb`） | 必須 |
| `vocoders` | 外部のNSF-HiFiGAN系ボコーダ（`.zip`、`.oudep`、または`.onnx`）。音源にボコーダが同梱されているときは省略できます | 任意 |

> [!CAUTION]
> DiffSingerおよびOpenUtau用の音源・ボコーダはsoraotoの公式製品ではありません。それぞれの配布元が定めるライセンスと利用規約に従って使用してください。

## 歌わせる {#sing}

1. トラックの[音源](sounds.md)でDiffSingerを選び、音源の画面で使う音源と話者を選びます。
2. [歌詞](lyrics.md)を入力し、必要に応じて[ピッチ](singing-pitch.md)や[音素のタイミング](lyrics.md#phonemes)を調整します。

## 主なパラメータ {#controls}

| パラメータ | 働き |
|---|---|
| `level` | 出力音量（再合成せずにすぐ反映） |
| `gender` | 声のフォルマント傾向（負で太く、正で明るく） |
| `velocity` | 子音の速さ（大きいほど歯切れがよくなる） |
| `breathiness` | 息の量（対応する音源のみ） |
| `tension` | 声の張り（対応する音源のみ） |
| `energy` | 声の強さ（対応する音源のみ） |
| `voicing` | 有声の強さ（対応する音源のみ） |
| `steps` | 拡散・フロー推論のステップ数（大きいほど精密だが時間がかかる） |
| `depth` | Shallow Diffusionの深さ（対応する音源のみ） |
| `language` | 音素化の言語（`auto`または`ja`） |
