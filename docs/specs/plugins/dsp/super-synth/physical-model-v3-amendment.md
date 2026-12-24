<!-- agent-doc-type: specification -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Physical Model Revision v3: Key-Owned Modal Grand Piano

- Status: Normative for engine 9; design approved by the owner on 2026-12-22
- Owning Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- Implementation PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Related design: [Physical Model v3 final design](../../../../design/plugins/dsp/super-synth/physical-model-v3-final-design.md)

## Purpose

Define the mechanics, rates, note behavior and physical data of `concert_grand` (engine 9). It is the only implementation of this engine; the earlier waveguide piano (revision 5) has been removed. It claims no acoustic acceptance.

## Scope

Engine 9 only. The engine ID, Plugin ABI, 157 parameters and their ranges, preset identities, 32-voice polyphony and every other engine are unchanged.

## Normative requirements

### Mechanics

- One plugin instance owns 88 keys with 222 strings: one string per key below MIDI 36, two below 48, three from 48. MIDI voices own hammers only. While a key is played, its strings also move sideways; that motion reaches the same bridge.
- Each string is a stiff string with modes `f_n = n*f1*sqrt((1+B*n^2)/(1+B))`, corrected by a measured curve of at most 25 cents for wound strings, fixed at the agraffe and moving with the board at the bridge. Every mode below the cutoff is available.
- The board has 24 modes and couples to all strings through one reciprocal three-zone bridge. Fixed per-partial factors on this coupling and on the string loss, measured from recordings, stand for the board modes that are not modelled. String, board and hammer forces are solved together in each step.
- The discrete system is passive. Longitudinal string motion and the knock of case and key bed only add to the output. Apart from hammer launch energy, no event or parameter change may raise stored energy by more than 2e-5 of the energy injected so far.
- The piano's tuning is equal temperament with a flattened bass and a raised treble: -24 cents at MIDI 21, -21 at 24, -16 at 27, -12 at 30, -9 at 33, -8 at 36, -6 at 39, -4 at 42 0 from 48 to 60, +3 at 72, +5 at 78, +8 at 84, +13 at 90, +21 at 96, +28 at 102, +37 at 105 and +46 at 108, linear between these keys. Each key's coupled fundamental is within 0.1 cent of that pitch at the nominal inharmonicity.
- The strings of one key are mistuned by at most 1.7 cents against each other and struck with unequal shares of the hammer force. Both are fitted to recordings every third key from MIDI 36 to 93; other keys use the nearest fitted key with the same number of strings. The strike-weighted mean mistuning is zero.
- After the board, a stage for the two microphones adds the middle signal between about 200 Hz and 1.2 kHz, delayed by all-pass paths of 0.2 and 0.5 ms, to one side and subtracts it from the other. It widens the image without changing the timbre of the mono sum by more than 1.5 dB.
- Radiation, hammer noise and output gains never feed back into the mechanics.

### Rates and capacity

- `k = max(0, floor(log2(host_rate/44100)))`, core rate `host_rate/2^k`, cutoff `min(20000 Hz, 0.45*core)`. All host rates and x1/x2/x4 oversampling stay accepted. Oversampling does not change the mechanics.
- The core output is interpolated to the internal rate by half-band filters before saturation, decimation, chorus, width and master gain.
- At most 11,000 modes are free, apart from rounding each string up to a group of four. When more are needed, lower the cutoff of unstruck strings first, not below 2 kHz, then the cutoff of struck strings.
- An undamped string has all its modes free. A damped, unstruck string keeps its lowest four.
- Processing allocates no memory. Coefficient rebuilds are spread out, at most one key per two core samples, apart from the key being struck.

## Observable behavior

| Event or control | Behavior |
| :--- | :--- |
| Note-on | Launches a hammer at the current string state. Sounding strings are not reset |
| Same key again | New hammer on the moving string; an old hammer still in contact is removed |
| Note-off, sustain, sostenuto | Raise or lower the key's damper. No state is reset. The damper is a felt of finite width: partials with a node under it are damped less, but none escapes it. It brakes hard for 0.15 s and then lets the remainder fade slowly. A released key keeps its modes until they are inaudible |
| More than 32 notes | A voice and hammer are reused. Strings are never stolen |
| Fractional pitch | The nearest key takes the pitch at note-on. A sounding string is not bent by later pitch events |
| `piano_string_unison`, `piano_inharmonicity` | Sampled per key at note-on. Unstruck strings follow in the background. Inharmonicity multiplies the B law by `value/0.06597007256584347`; zero is an ideal string |
| `piano_hammer_hardness`, `piano_hammer_noise` | Sampled at note-on. Hardness scales felt stiffness by `16^(value-0.3719079878026494)`. Noise is output only |
| `piano_soundboard_size` | Takes effect at the next process block, also while notes sound. Modal energy is kept; the board state is scaled down if bridge energy would rise |
| `piano_string_damping` | Multiplies string loss by `1+4*value`, live |
| `piano_sympathetic` | Adds nonnegative loss to unstruck strings, live. Zero holds them exactly at rest |
| `piano_soundboard_mix`, `piano_stereo_width`, master, width | Scale the shared output |
| Expression, amp envelope, filter, pan, voice gain | Scale only the voice's direct sound, which is its hammer noise. They change neither the mechanics nor the shared board sound |

Almost all engine-9 sound comes from the shared board. Per-note expression, envelope, filter, pan and voice gain therefore have little audible effect on this engine. This is an approved compatibility change.

## Revision 6 data

- `wasm/plugins/dsp/super-synth/grand-revision6.json` owns the physical data in SI units. `wasm/cmake/super_synth_revision6.py` rejects missing, unknown, nonfinite, wrongly sized or misordered fields and generates `wasm/shared/generated/super-synth_grand_revision6.h`.
- Values fitted to Salamander Grand Piano V3 describe the recorded sound, including microphones and room. They are not measurements of the instrument.
- Launch speed is interpolated logarithmically over MIDI velocity. The points for velocities 1 and 127 are engineering extrapolations.
- The fitted output is scaled by 0.38 to keep the earlier product loudness and leave headroom for chords.

## Error and boundary behavior

If the output becomes nonfinite or exceeds 1e6, all mechanical state is cleared, a fault counter is raised and processing continues from silence. A string whose fundamental is at or above the cutoff is silent. Pitches outside MIDI 21–108 use the end key's string at the requested pitch.

## Security and privacy

The runtime adds no allocation, import, file, network or persisted state. Data generation is offline.

## Verification strategy

1. `grand-keybank.test.c` compares the float core with the double-precision reference and checks energy and coupled tuning at both core rates.
2. `grand-keybank-runtime.test.js` checks the built plugin: release levels against recorded values, controls, pedals, rates, voice reuse, live changes, reset and sleep.
3. `test_super_synth_metadata.py` checks the revision 6 schema and generated header.
4. `benchmark-grand-keybank-plugin.cjs` measures whole-plugin CPU. The p90 must stay below the deadline with 88 undamped keys and ten contacts at nominal inharmonicity.
