<!-- agent-doc-type: design -->
<!-- agent-doc-schema: 2 -->

# Issue #7 — Dynamic Bridge Mobility Discriminator v1

- Issue: [#7](https://github.com/puchinya/soraoto_dsl/issues/7)
- PR: [#8](https://github.com/puchinya/soraoto_dsl/pull/8)
- Approval: [Issue #7 owner decision and contract](https://github.com/puchinya/soraoto_dsl/issues/7), marker `ISSUE7_DYNAMIC_BRIDGE_MOBILITY_DISCRIMINATOR_V1_APPROVED`
- Normative boundary: [Physical Bridge Termination Revision v1](../../../../specs/plugins/dsp/super-synth/physical-bridge-termination-v1-amendment.md)
- Input: pinned private R13 archive, SHA-256 `7cd3a5a4e6f53c4f0c8c9eda1eb5cd9b139f50ea7f6787f322a5063851953823`

## Purpose and boundary

This is a zero-render, offline feasibility discriminator for one synthetic relative bridge-mobility branch. It uses the 30 final AP4 physical `B_map` rows and compares baseline/candidate behavior with stationary and source-derived moving-board feedback. It is not a piano admittance fit, production proposal, acoustic acceptance result, or timbre claim. The normative specification and production source remain unchanged.

The analyzer authenticates the R13 archive, its AP4/AP6 results, the pinned R10/R11/R12 dependencies, and the source preset snapshot before recomputing any row. Each row preserves AP4 geometry, rings, impedance, fitted AP4 float32 coefficients, and loss assumptions. Its exact key set is MIDI 21/36/60/84/108 × 352800/384000 Hz × id72 0/0.5/1.

## Junction and synthetic branch

For active lanes, `Zs = sum(Zi)`, `F = 2*sum(Zi*ai) - Zs*v_bridge`, and `u = v_bridge - v_board`. The source baseline uses `Y0 = mu_b/Zs` and `u = Y0*F`. The candidate adds one shared branch:

```text
Yb(s) = k*s / (s^2 + 2*zeta*omega*s + omega^2)
u = Y0*F + w
x' = w
w' = -omega^2*x - 2*zeta*omega*w + k*F
```

The single fixed feasibility point is `omega = 2*pi*1000 rad/s`, `zeta = 0.1`, and `k = 2*zeta*omega*Y0`, so the branch peak admittance equals `Y0`. It is discretized with implicit midpoint at the row's internal sample rate. The report checks the storage-aware midpoint power balance with nonzero state and arbitrary force and checks zero-force decay. `k=0` removes the state and returns exactly zero branch mobility.

The unchanged scattering filters and loop transfer come from the pinned R13 model. At each complex discrete frequency, the junction map uses `lambda = 2*Y/(1+Zs*Y)` with `Y = Y0 + Yb + Yboard`; this retains the single shared junction rather than adding one branch per string or per radiation zone.

## Moving-board recurrence

The moving-board transfer is assembled from the current `concert_grand` preset and the source recurrence in `plugin.c`. Each soundboard mode uses the source TPT state update and its mode-zone input and feedback coefficients. The 88-key/two-mode sympathetic bank uses the source frequency, Q, gain, and zone tables; the held key is undamped and the other keys use their damped settings. This keeps the board's three-zone mode feedback and sympathetic return in the same linear feedback loop.

Source ordering is preserved: per-voice bridge drive is collected first; sympathetic return from the previous internal sample is added; the sympathetic bank and soundboard are stepped; the next sympathetic return is carried to the following sample; contact reads the previous soundboard feedback. The model includes the source bridge-difference term at a declared normalized note velocity of 0.5, master gain 0.65, held envelope 1, and sympathetic control 1. These are diagnostic linearization assumptions because the AP4 rows have no velocity axis. Hammer collision, release damping, envelope transitions, nonzero-signal clamps, radiation output, and other nonlinear paths are outside this small-signal analysis.

For the TPT resonator, the transfer is derived from the exact stored-state update, not substituted with a continuous board oscillator. All carried board/sympathetic paths use one internal-sample delay. The output radiation mix is excluded because it does not feed the bridge junction.

## Root and energy checks

For each of four configurations per row, the analyzer refines H1–H8 phase crossings (only harmonics present in the pinned R13 model), checks active-lane root counts and unique crossings, solves each observed complex pole, computes signed pitch residual, decay and Q, and independently assembles the complex frequency matrix from the pinned geometry snapshot. Baseline stationary roots must reproduce the authenticated AP4 R13 roots within the approved root tolerance. Characteristic residuals and independent matrix deltas are recorded. The soundboard work term at 1 kHz is reported separately from branch energy; branch passivity is not treated as full-instrument passivity.

The report also records the isolated midpoint branch poles. This is separate from full coupled-pole coverage. H1–H8 are not every delay-line mode, soundboard mode, sympathetic mode, or pole through Nyquist. Therefore a full-system stability PASS is unavailable unless complete coupled-pole coverage is established. Missing or ambiguous roots fail closed; roots are not cherry-picked.

## Verification and limits

The approved R13 checker regression covers exact AP4 keys, comparison CSV cardinality, duplicates/missing rows, and rejection of stale archived roots/scores through the normal comparator. The dynamic test file is named per the Issue contract and is also exposed through a discoverable underscore-named unittest loader because the contract's hyphenated `unittest discover -p` pattern discovers zero tests in this Python runtime. Both invocation results are reported separately.

The analyzer accepts only a new output path outside the repository, the pinned package, and dependency inputs. It does not write to R13 or canonical evidence. The terminal interpretation remains `INCONCLUSIVE` unless the bounded evidence supports a physical violation; one synthetic branch cannot establish piano suitability. No render, acoustic call, Stage 3/4, C08 write, promotion, or production change is authorized by this design.
