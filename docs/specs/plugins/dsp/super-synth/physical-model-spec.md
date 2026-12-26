# 物理モデル音源 数理仕様書(ピアノ以外)

- 製品: SuperSynth
- 対象: 音源モデル1〜7(`pluck`、`tine`、`bowed`、`flute`、`reed`、`brass`、`vocal`)。8の`concert_grand`は[グランドピアノ仕様](grand-piano-spec.md)、9の`acoustic_guitar`は[アコースティックギター仕様](acoustic-guitar-spec.md)が定める
- 関連: [製品仕様](super-synth-spec.md) / [音源モデル仕様](super-synth-engine-models-spec.md) / [実装設計](../../../../design/plugins/dsp/super-synth/physical-model-design.md)

各モデルの物理構造、信号の流れ、数式、パラメータの作用を定める。離散化の方法、近似、メモリ、SIMD、ソースの配置は[実装設計](../../../../design/plugins/dsp/super-synth/physical-model-design.md)に書く。パラメータの宣言(ID、範囲、既定値)は[`descriptor.json`](../../../../../wasm/plugins/dsp/super-synth/descriptor.json)が定める。

## 1. 全体の構造

### 1.1 信号の流れ

どのモデルも、励振、音高に従う共鳴、胴の共鳴の3つからなる。持続音のモデルでは、共鳴の出力が励振へ戻る。

```mermaid
flowchart LR
    subgraph VOICE["1つの発音"]
        EV["音高 / ベロシティ / 表情"] --> EXC["励振"]
        NOISE["白色雑音"] --> EXC
        EXC --> TONE["音高に従う共鳴<br/>弦・管・タイン・声道"]
        TONE -->|"持続音のみ"| EXC
        TONE --> BODY["胴の共鳴"]
        TONE --> MIX["混合"]
        BODY --> MIX
        MIX --> FILTER["パン・フィルタ・音量エンベロープ"]
    end
    FILTER --> SUM["全発音の和"] --> OUT["コーラス・幅・全体の音量"]
```

モデルが受け持つのは「混合」までである。エンベロープ、フィルタ、パン、コーラスは、SuperSynthの全モデルに共通の段が受け持つ。

### 1.2 モデルの分類

| モデル | 励振 | 音高に従う共鳴 | 胴の共鳴 | 鳴り方 |
|---|---|---|---|---|
| `pluck` | 弦に置いた雑音の波形 | 損失のあるウェーブガイド | 2モード+共鳴弦 | 減衰 |
| `tine` | ハンマーの短い接触 | 3つの部分音 | ベルと胴 | 減衰 |
| `bowed` | 弓と弦の摩擦 | 4つの部分音 | 2モード+共鳴弦 | 持続 |
| `flute` | 息の噴流と乱流 | 3つの部分音 | 1モード | 持続 |
| `reed` | 圧力で閉じるリードの気流 | 4つの部分音 | 1モード | 持続 |
| `brass` | 圧力で動く唇の気流 | 4つの部分音 | カップと1モード | 持続 |
| `vocal` | 声門の脈流 | 4つのフォルマント | 鼻腔と胸 | 持続 |

## 2. 記号と共通の定義

| 記号 | 定義 |
|---|---|
| $f_s$ | モデルを動かすレート。Hostのレートにオーバーサンプリングの倍率(1、2、4)を掛けた値 |
| $f$ | 今の音高の周波数。ポルタメント、ピッチベンド、ビブラート、ドリフトを含む |
| $\phi[n]$ | 周期の中の位置、$[0,1)$。$f/f_s$ずつ進む |
| $t$ | 発音の開始からの秒数 |
| $v$ | ベロシティ、$[0,1]$ |
| $\rho,\ \tau$ | 音符の圧力と音色の表情、$[0,1]$。中立は$\rho=0$、$\tau=0.5$ |
| $F$ | フォルマントへのモジュレーション。中立は0 |
| $w[n]$ | $[-1,1]$の一様な白色雑音。resetで列が最初に戻る |
| $\operatorname{lerp}(a,b,x)$ | $a+(b-a)x$ |
| $\operatorname{clamp}(x,a,b)$ | $\min(\max(x,a),b)$ |

斜体でない`名前`は、`descriptor.json`のパラメータの値を表す。以下の漸化式の係数は1サンプルあたりの値で、とくに断らない限り$f_s$によらない。

### 2.1 柔らかい飽和

$$
S(x)=\frac{x}{1+0.55\,|x|}
$$

### 2.2 共鳴器

$R(x;\,f_c,\,Q)$は2次の帯域通過の共鳴器で、次のアナログ特性を持つ。中心での利得は$Q$である。

$$
H(s)=\frac{s/\omega_c}{1+\dfrac{s}{Q\,\omega_c}+\left(\dfrac{s}{\omega_c}\right)^2},\qquad \omega_c=2\pi f_c
$$

$f_c$は20 Hzから$0.43f_s$までに収める。$Q$は0.55から2400までに収める。

### 2.3 息と弓の圧力

持続音のモデルは、パラメータの圧力$P$を、音符の圧力で変える。

$$
p=P\,(0.72+0.28\,\rho)
$$

$p$が$10^{-6}$以下なら励振を止め、共鳴の残りを静かに消す。

### 2.4 共鳴弦

`pluck`と`bowed`は、完全5度上($1.5006f$)で鳴る共鳴弦を1つ持つ。

## 3. 撥弦 `pluck`

### 3.1 信号の流れ

```mermaid
flowchart LR
    PICK["雑音の波形<br/>硬さ・弾く位置"] --> LINE["遅延線<br/>1周期"]
    LINE --> LOSS["ブリッジの低域通過<br/>周回の損失"] --> LINE
    LINE --> BODY["胴 2モード"] --> OUT["混合"]
    LINE --> SYMP["共鳴弦"] --> OUT
    LINE --> OUT
```

### 3.2 弾き始め

1周期の長さ$N=\operatorname{round}(f_s/f)$に、低域通過した雑音を置く。

$$
e_i=w_i+(e_{i-1}-w_i)\,(0.06+0.8\,(1-\texttt{pluck\_hardness})),\qquad e_{-1}=0
$$

弾く位置$m=\lfloor \texttt{pluck\_pick\_position}\cdot N\rfloor$に節を持つ波を打ち消す。

$$
x_i=(e_i-e_{(i+m)\bmod N})\;v\,(0.14+0.46\,\texttt{pluck\_hardness})
$$

$m$は2から$N-2$までに収める。$i$の順に置き換えるため、周期の端を回る$i+m\ge N$では、置き換えた後の値を引く。弾く前の弦の動きは残らない。レガートで鍵を替えたときも弾き直す。

### 3.3 弦の周回

弦の出力$y[n]$は、遅延$D$の位置の値である。1サンプル後の値と混ぜてブリッジの損失を表し、弦へ戻す。

$$
D=\frac{f_s}{f}+\beta,\qquad
y[n]=\operatorname{line}[n-D],\qquad
\operatorname{line}[n]=S\bigl(1.015\,g\,(y[n]+\beta\,(y[n+1]-y[n]))\bigr)
$$

$$
d=\operatorname{clamp}(\texttt{pluck\_damping}+0.28\,\texttt{pluck\_bridge\_loss},0,1),\qquad g=0.99988-0.014\,d
$$

$$
\beta=\tfrac12\,(0.1+0.82\,d)\,\bigl(1-0.1\,(1-0.45\,\texttt{pluck\_dispersion})\bigr)
$$

$D$に$\beta$を足すのは、混合で短くなる周期を戻し、音高を保つためである。弦は、鳴っている間もピッチベンド、ビブラート、ポルタメントに従う。最低の音高は20 Hzとする。

### 3.4 胴と出力

$z$を`pluck_body_size`、$b$を`pluck_body_mix`、$a$を`pluck_sympathetic`とする。

$$
\begin{aligned}
r_1&=R(y;\ \operatorname{lerp}(105,250,z),\ 4+7z)\\
r_2&=R(y;\ \operatorname{lerp}(300,720,z),\ 5+8z)\\
r_s&=R(y;\ 1.5006f,\ 30+150a)\\
\text{out}&=y\,(0.9-0.22b)+b\,(0.35r_1+0.18r_2)+0.16\,a\,r_s
\end{aligned}
$$

## 4. タイン `tine`

### 4.1 ハンマーの接触

$h$を`tine_hammer_hardness`とする。接触時間$T_c=\operatorname{lerp}(7.5,1.6,h)$ ミリ秒の間だけ、次の力を加える。

$$
s[n]=\bigl(w[n]\,(0.2+0.65h)+0.22\sin 2\pi\phi\bigr)\left(1-\frac{t}{T_c}\right)(0.12+0.48v)
$$

### 4.2 部分音とピックアップ

$q=90+620\,(1-\texttt{tine\_decay})$、$\epsilon=0.0002+0.0032\,\texttt{tine\_stiffness}$、$x_p$を`tine_pickup_position`とする。

| 部分音 | 周波数 | $Q$ | 拾う強さ |
|---:|---|---|---|
| 1 | $f$ | $q$ | $0.72+0.28x_p$ |
| 2 | $2f(1+2\epsilon)$ | $0.55q$ | $-(0.1+0.42\,\lvert x_p-0.5\rvert)$ |
| 3 | $3f(1+4.5\epsilon)$ | $0.38q$ | $0.04+0.18(1-x_p)$ |

3つの部分音の重み付きの和を$m$とする。ピックアップは、強い振れを歪ませる。

$$
u=S\bigl(m\,(1+7\,\texttt{tine\_pickup\_drive})\bigr)
$$

### 4.3 ベルと胴

$c$を`tine_bell_mix`、$b$を`tine_body`とする。

$$
\text{out}=0.72u+0.26\,c\,R(u;\ 4.03f,\ 18+70c)+0.18\,b\,R(u;\ \operatorname{lerp}(170,420,b),\ 4+7b)
$$

`tine_decay`は、値を上げるほど早く消える。

## 5. 擦弦 `bowed`

### 5.1 弓の摩擦

$y_b$を弦の直前の出力(±0.38に収める)、$p$を§2.3の弓の圧力とする。弓と弦の速さの差$\sigma$から、滑るほど弱まる摩擦力$G$を得る。

$$
\sigma=\bigl((0.035+0.34\,\texttt{bow\_velocity})(0.7+0.3v)-y_b\bigr)\,(2.8+15\,\texttt{bow\_friction}+7p)
$$

$$
G=\frac{\sigma}{1+\sigma^2(0.5+2.8p)}
$$

$$
s=\bigl(G\,(0.014+0.075p)+0.0045\,w\,p\,\texttt{bow\_rosin\_noise}\bigr)(0.55+0.45v)
$$

### 5.2 弦

$q=(105+560\,(1-\texttt{bow\_string\_damping}))(0.95+0.12\,\texttt{bow\_body\_size})$、$k$を`bow_string_stiffness`、$x_b$を`bow_position`とする。

| 部分音 | 周波数 | $Q$ | 強さ |
|---:|---|---|---|
| 1 | $f$ | $q$ | $0.82+0.18\,\lvert\sin \pi x_b\rvert$ |
| 2 | $2f(1+0.0014k)$ | $0.56q$ | $0.11+0.24\,\lvert\sin 2\pi x_b\rvert$ |
| 3 | $3f(1+0.0032k)$ | $0.4q$ | $0.04+0.15\,\lvert\sin 3\pi x_b\rvert$ |
| 4 | $4f(1+0.0058k)$ | $0.3q$ | $0.015+0.09\,\lvert\sin 4\pi x_b\rvert$ |

### 5.3 胴と出力

$y$を弦の出力、$z$を`bow_body_size`、$b$を`bow_body_mix`、$a$を`bow_sympathetic`とする。

$$
\begin{aligned}
r_1&=R(y;\ \operatorname{lerp}(140,255,z),\ 4+7z)\\
r_2&=R(y;\ \operatorname{lerp}(380,650,z),\ 5+9z)\\
r_s&=R(y;\ 1.5006f,\ 30+130a)\\
\text{out}&=y\,(0.9-0.16b)+b\,(0.22r_1+0.12r_2)+0.14\,a\,r_s
\end{aligned}
$$

## 6. フルート `flute`

### 6.1 息の噴流

$M$を`flute_embouchure`、$j$を`flute_jet_ratio`、$y_b$を管の直前の出力(±0.38に収める)とする。乱流$n_t$と、噴流が目指す強さ$g$は次のとおり。

$$
n_t=w\,p\,(0.01+0.06\,\texttt{flute\_air\_noise}),\qquad
g=p\,(0.16+0.42v)+n_t-y_b\,(0.055+0.085M)
$$

噴流$J$は、係数$0.01+0.06(1-j)$の1次の低域通過2段で$g$を追う。歌口の縁で曲がり、遅い成分$L$を除いた分と乱流が管を鳴らす。

$$
B=J\,\bigl(1-\operatorname{clamp}(J^2(0.7+1.05M),0,0.94)\bigr),\qquad
L\leftarrow L+(0.006+0.01j)(B-L)
$$

$$
s=0.015\,(B-L)+n_t\,(0.95+0.75p)
$$

### 6.2 管と出力

$q=(105+430\,(1-\texttt{flute\_bore\_loss}))(0.86+0.32\,\texttt{flute\_end\_reflection})$とする。

| 部分音 | 周波数 | $Q$ | 強さ |
|---:|---|---|---|
| 1 | $f$ | $q$ | 1 |
| 2 | $2.001f$ | $0.44q$ | $0.05+0.2M$ |
| 3 | $3.003f$ | $0.28q$ | $0.012+0.075M$ |

部分音の重み付きの和を$m$、`flute_body_size`を$z$とする。

$$
y=5m+0.018\,n_t,\qquad
\text{out}=y+0.14\,\texttt{flute\_body\_mix}\;R(y;\ \operatorname{lerp}(560,1160,z),\ 3+5z)
$$

噴流の雑音の中から管が音高を選ぶため、息の音は音程のある音と一体になる。

## 7. リード `reed`

### 7.1 リードの開口と気流

$A$を`reed_aperture`、$K=0.36+1.1\,\texttt{reed\_stiffness}$、$l$を`reed_damping`、$c$を`reed_bore_conicity`、$y_b$を管の直前の出力(±0.36に収める)とする。

息の圧力は、リードが半分閉じるところから閉じきる手前までに収める。このため、どの高さと強さでも鳴る。

$$
p_m=\frac{A}{K}\bigl(0.62+0.3\,p\,(0.3+0.7v)\bigr),\qquad \Delta=p_m-y_b\,(0.62+0.2c)
$$

$$
o=\operatorname{clamp}(A-K\Delta,0,1),\qquad
U=\frac{S\bigl(\Delta(1.8+2\,\texttt{reed\_stiffness})\bigr)\,o}{1+3\,l\,|\Delta|}+0.014\,w\,p\,o\;\texttt{reed\_noise}
$$

気流の遅い成分$L$を除いた分が管を鳴らす。境目は音の高さに比例する。

$$
L\leftarrow L+\frac{f}{f_s}(0.4+(1-l))(U-L),\qquad s=4\,(U-L)(0.075+0.08p)
$$

### 7.2 円錐管と出力

$q=0.25\,(95+340\,(1-\texttt{reed\_bell\_loss}))(0.88+0.18c)$とする。

| 部分音 | 周波数 | $Q$ | 強さ |
|---:|---|---|---|
| 1 | $f$ | $q$ | 1 |
| 2 | $2.002f$ | $0.6q$ | $0.06+0.34c$ |
| 3 | $3.006f$ | $0.44q$ | $0.12+0.1(1-c)$ |
| 4 | $4.012f$ | $0.33q$ | $0.03+0.08c$ |

部分音の重み付きの和を$y$、`reed_body_mix`を$b$とする。

$$
\text{out}=0.115\,\bigl(y+0.14\,b\,R(y;\ \operatorname{lerp}(480,980,c),\ 4+6b)\bigr)
$$

`reed_bore_conicity`を下げると偶数の部分音が弱まり、円筒管に近づく。

## 8. ブラス `brass`

### 8.1 唇

$T$を`brass_lip_tension`、$l$を`brass_lip_damping`、$c$を`brass_bore_flare`、$y_b$を管の直前の出力(±0.42に収める)とする。息の雑音が唇を揺らす。音高は管が決め、唇は管が保てる範囲だけで動く。

$$
f_l=f\,\bigl(1+0.01(T-0.5)-0.008(\texttt{brass\_lip\_mass}-0.5)\bigr)
$$

$$
\lambda=R\bigl(w\,p\,(0.0035+0.03\,\texttt{brass\_air\_noise});\ f_l,\ \operatorname{lerp}(42,12,l)(0.88+0.22T)\bigr)
$$

$$
\Delta=p\,(0.3+0.62v)-y_b\,(0.5+0.18c),\qquad
o=\operatorname{clamp}\bigl(0.34+\lambda(3+2.2T)-\Delta(0.035+0.08l),\,0,\,0.92\bigr)
$$

$$
U=o\,S\bigl(\Delta(1.65+1.45T)\bigr),\qquad L\leftarrow L+(0.01+0.014l)(U-L),\qquad u=U-L
$$

### 8.2 マウスピースと管

$m_p$を`brass_mouthpiece`とする。

$$
\kappa=R(u+0.3\lambda;\ \operatorname{lerp}(380,1050,m_p),\ 4+9m_p)
$$

$$
s=\bigl(\lambda(0.7+0.4p)+0.24u+0.1\kappa\bigr)(0.42+0.38p)
$$

$q=(120+430\,(1-\texttt{brass\_bell\_loss}))(0.92+0.18c)$とし、息が強いほど明るくなる量を$B=\operatorname{clamp}(0.1+0.56p+0.34c,0,1)$とする。

| 部分音 | 周波数 | $Q$ | 強さ |
|---:|---|---|---|
| 1 | $f$ | $q$ | 1 |
| 2 | $2.002f$ | $0.6q$ | $0.08+0.34B$ |
| 3 | $3.006f$ | $0.45q$ | $0.025+0.22B$ |
| 4 | $4.012f$ | $0.34q$ | $0.008+0.11B$ |

### 8.3 出力

部分音の重み付きの和の3倍を$y$、`brass_body_mix`を$b$とする。

$$
\text{out}=y+0.06\kappa+0.12\,b\,R(y;\ \operatorname{lerp}(240,620,c),\ 3.5+5b)
$$

## 9. 声 `vocal`

### 9.1 声門

声門が開いている割合を$O=\operatorname{lerp}(0.28,0.72,\texttt{vocal\_open\_quotient})$とする。

$$
g(\phi)=
\begin{cases}
\sin(\pi r)\,(1-0.25r), & \phi<O,\quad r=\phi/O\\
-0.2\,\sin(\pi r)\,(1-r), & \phi\ge O,\quad r=(\phi-O)/(1-O)
\end{cases}
$$

$$
s=S\bigl(g\,(1+1.7\,\texttt{vocal\_glottal\_tension})\bigr)+0.018\,w\;\texttt{vocal\_breathiness}
$$

### 9.2 母音とフォルマント

母音の位置$V$は、開いた母音(0)から閉じた母音(1)へ動く。

$$
V=\operatorname{clamp}\bigl(\texttt{vocal\_vowel\_morph}+0.3(\tau-0.5)+0.28F,\,0,\,1\bigr)
$$

$f_i=\operatorname{lerp}(\text{開},\text{閉},V)\cdot 2^{\texttt{vocal\_formant\_shift}+0.45F}$とし、$W$を`vocal_formant_bandwidth`とする。

| フォルマント | 開(Hz) | 閉(Hz) | $Q$ | 強さ |
|---:|---:|---:|---|---|
| 1 | 730 | 270 | $\operatorname{lerp}(14,4.5,W)$ | 0.84 |
| 2 | 1090 | 2290 | $\operatorname{lerp}(17,5,W)$ | 0.58 |
| 3 | 2440 | 3010 | $\operatorname{lerp}(21,6,W)$ | $0.12+0.38\,\texttt{vocal\_formant\_3}$ |
| 4 | 3400 | 3700 | $\operatorname{lerp}(25,7,W)$ | $0.06+0.28\,\texttt{vocal\_formant\_4}$ |

フォルマントは音の高さに従わない。`vocal_formant_shift`の単位はオクターブである。

### 9.3 鼻腔、胸、出力

フォルマントの重み付きの和を$y$、`vocal_chest`を$c$とする。

$$
\text{out}=0.08s+y+0.28\,\texttt{vocal\_nasality}\;R(s;\ \operatorname{lerp}(240,315,V),\ 5.5)+0.18\,c\,R(s;\ \operatorname{lerp}(105,235,c),\ 3+7c)
$$

## 10. モデルの後の共通の段

### 10.1 胴のモジュレーション

モジュレーションの行き先に胴を選ぶと、その量$b_m$(絶対値が0.0001を超えるとき)に応じて共鳴を1つ加える。

$$
x\leftarrow x+0.3\,b_m\,R\bigl(x;\ \operatorname{lerp}(145,760,\operatorname{clamp}(0.5+0.5b_m,0,1)),\ 4+9|b_m|\bigr)
$$

### 10.2 定位と音量

物理モデルの音は1点から出る。パンは、パラメータ、音符の表情、発音ごとの散らばり、モジュレーションの和とする。`bowed`では、これに弓の動きに合わせたゆっくりした揺れを加える。

発音の音量は、ベロシティ、音符の音量、音量エンベロープ、`voice_gain`の積とする。フィルタ、コーラス、幅、全体の音量は、波形方式と同じ段を通る。

### 10.3 表情の効き方

| 表情 | `pluck`、`tine` | `bowed`、`flute`、`reed`、`brass` | `vocal` |
|---|---|---|---|
| 音高 | 鳴っている間も従う | 同左 | 声門の周期だけが従う |
| 圧力 | フィルタだけ | 息か弓の圧力とフィルタ | フィルタだけ |
| 音色 | 効かない | 効かない | 母音 |
| 音量、パン | 効く | 効く | 効く |

モジュレーションの割り当てによって加わる効果は、この表に含めない。

## 11. 適合

| 項目 | 条件 |
|---|---|
| 音高 | `pluck`は、82〜2794 Hzと、そこから+10%、-20%動かした音高で、求めた高さから3セント以内 |
| 音高 | ほかのモデルは、110、440、1760 Hzで、求めた高さの成分が、上下6%離れた周波数の成分の3倍を超える |
| 有限の出力 | `pluck`以外のモデルの出力は、試験の設定で絶対値4未満。全モデルで有限 |
| リードの発音 | 58〜1047 Hz、ベロシティ0.1〜1.0、開口0.35、0.48、1.0、44.1 kHzと96 kHzで、保持中の音量が基準の0.35〜2倍。発音後0.1〜0.15秒の音量が、保持中の0.3倍を超える |
| 弦の独立 | `pluck`の音は、同じ弦で前に弾いた音に左右されない |
| 再現性 | reset後に同じ演奏をすると、同じ出力になる |
| 終わり | 全プリセットで、離鍵後に音が消え、休止する |

録音との一致や、実在の楽器と同じ波形の出力は約束しない。
