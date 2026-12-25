# Web Playerの楽器の解決

Web Playerの製品の規則であり、移植可能なsoraotoDSLの規則ではない。

## 解決の順序

1. 曲に書いたWASM Pluginの音源を使う。
2. なければ、トラックの楽器と名前から、同梱のSuperSynthのプリセットを選ぶ。
3. 音源を書いていないトラックのドラムは、同梱のDrum Machineで鳴らす。1つのトラックに音符とドラムがあれば、両方の音源を使う。

ドラムの名前は、GM形式の音高へ変換する。

音源を作れないときは、代わりの音で鳴らさずにエラーを示す。解決の結果で、移植可能なProject IRを変えてはならず、利用者が別のPluginを書いたかのように保存してもならない。

## プリセットの解決

プリセットの定義の正は、Pluginの実装の隣にある`presets.json`か`descriptor.json`である。変わりやすい版番号、パラメータ数、プリセット数を文書に写さない。

プリセットは、トラックの楽器(`instrument`)と名前から選ぶ。大文字と小文字は区別しない。

### 音符のトラック

曲に`preset`を書いていれば、それを使う。そうでなければ、次の表を上から順に見て、最初に当てはまるものを使う。条件は、その語を含むことを表す。

| 条件 | プリセット |
|---|---|
| 楽器か名前に`epiano`、または名前に`electric piano` | `ep_bell` |
| 楽器に`piano` | `concert_grand` |
| 楽器に`bass`、名前に`sub` | `sub_bass` |
| 楽器に`bass` | `picked_bass` |
| 楽器に`guitar`、名前に`drive`、`dist`、`rock`、`rhythm`のどれか | `driven_guitar` |
| 楽器に`guitar` | `clean_guitar` |
| 名前に`pad` | `airy_pad` |
| 楽器に`violin`か`string` | `strings_wide` |
| 楽器に`organ` | `organ_drawbar` |
| 楽器に`harp` | `harp_glass` |
| 楽器に`sax` | `sax_warm` |
| 楽器に`brass` | `brass_pop` |
| 楽器に`wind`か`flute` | `flute_air` |
| 楽器に`vocal`か`voice` | `vocal_ah` |
| 名前に`arp`、`counter`、`hook`のどれか | `bright_pluck` |
| 名前に`lead`か`vocalguide` | `supersaw_lead` |
| 名前に`bell`か`mallet` | `digital_bell` |
| どれでもない | `soft_keys` |

### ドラム

同梱のDrum Machineのプリセットを、楽器と名前に含まれる語で選ぶ。上から順に見る。

| 含まれる語 | プリセット |
|---|---|
| `edm`、`techno`、`electro`、`club` | `edm` |
| `rock`、`metal` | `rock` |
| `lofi`、`lo-fi`、`chill` | `lofi` |
| `pop`、`anime`、`jpop`、`j-pop` | `pop` |
| どれでもない | `studio` |

## 明示したパラメータの優先

factory presetの値を先に適用し、その後で、DSLに明示したパラメータの値を適用する。明示した値が優先する。
